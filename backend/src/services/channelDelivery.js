import { query, withTransaction } from "../db/pool.js";
import { env } from "../config/env.js";
import { configured, sendSummary } from "./channelProviders.js";

// Record audiences only. Large group expansion runs outside the inbox transaction.
export async function stageSummaries(client, events) {
  if (!events.length) return;
  await client.query(`
    WITH candidates AS (
      SELECT to_timestamp(floor(extract(epoch FROM n.created_at)/300)*300) AS bucket,
        coalesce(r.user_id::text,n.audience) AS scope,r.user_id,n.id,n.created_at
      FROM notifications n LEFT JOIN notification_recipients r ON r.notification_id=n.id
      WHERE n.id=ANY($1::uuid[]) AND (n.recipient_mode='AUDIENCE' OR r.user_id IS NOT NULL)
        AND EXISTS (SELECT 1 FROM notification_channels)
    )
    INSERT INTO notification_batches(bucket,scope,recipient,notification_id)
    SELECT DISTINCT ON (bucket,scope) bucket,scope,user_id,id FROM candidates
    ORDER BY bucket,scope,created_at DESC,id
    ON CONFLICT(bucket,scope) DO UPDATE SET notification_id=excluded.notification_id
  `, [events.map(event => event.id)]);
}

const eligible = `
  u.is_active AND s.opted_at <= n.created_at
  AND n.archived_at IS NULL AND (n.expires_at IS NULL OR n.expires_at > now())
  AND (s.channel='push' OR (s.channel='email' AND u.email_verified_at IS NOT NULL AND u.email=s.destination)
    OR (s.channel='sms' AND EXISTS (SELECT FROM members m WHERE m.user_id=s.user_id AND m.phone=s.destination)))
  AND a.value->(s.channel || 'Enabled') = 'true'::jsonb
  AND ((n.recipient_mode='AUDIENCE' AND n.audience IN ('ALL',u.role::text))
    OR EXISTS (SELECT FROM notification_recipients r WHERE r.notification_id=n.id AND r.user_id=u.id))`;

export async function expandBatch(client) {
  const { rows:[batch] } = await client.query(`SELECT * FROM notification_batches
    WHERE bucket <= now()-interval '5 minutes' ORDER BY bucket,scope LIMIT 1 FOR UPDATE SKIP LOCKED`);
  if (!batch) return false;
  // A closing may create thousands of personal reminders. Expand these in
  // bulk through the user index instead of polling once per recipient.
  if (batch.recipient) {
    await client.query(`
      WITH due AS (
        SELECT bucket,scope FROM notification_batches WHERE bucket=$1 AND recipient IS NOT NULL
        ORDER BY scope LIMIT 500 FOR UPDATE SKIP LOCKED
      ), removed AS (
        DELETE FROM notification_batches b USING due
        WHERE b.bucket=due.bucket AND b.scope=due.scope RETURNING b.*
      )
      INSERT INTO notification_deliveries(subscription_id,bucket,notification_id)
      SELECT s.id,r.bucket,n.id FROM removed r
      JOIN notification_channels s ON s.user_id=r.recipient
      JOIN notifications n ON n.id=r.notification_id JOIN app_settings a ON a.key='notification_preferences'
      WHERE s.opted_at<=n.created_at AND n.created_at>now()-interval '24 hours'
        AND a.value->(s.channel || 'Enabled')='true'::jsonb
      ORDER BY s.id ON CONFLICT(subscription_id,bucket) DO NOTHING`, [batch.bucket]);
    return true;
  }
  const params = [batch.bucket,batch.notification_id,batch.cursor_id];
  const {rows:[page]} = await client.query(`
    WITH page AS (
      SELECT id,user_id,channel,opted_at FROM notification_channels
      WHERE id > coalesce($3::uuid,'00000000-0000-0000-0000-000000000000'::uuid)
      ORDER BY id LIMIT 500
    ), added AS (
      INSERT INTO notification_deliveries(subscription_id,bucket,notification_id)
      SELECT s.id,$1,n.id FROM page s
      JOIN notifications n ON n.id=$2 JOIN app_settings a ON a.key='notification_preferences'
      WHERE s.opted_at <= n.created_at AND n.created_at > now()-interval '24 hours'
        AND a.value->(s.channel || 'Enabled') = 'true'::jsonb
        AND (n.recipient_mode='USERS' OR n.audience='ALL'
          OR EXISTS (SELECT FROM users u WHERE u.id=s.user_id AND u.role::text=n.audience))
      ORDER BY s.id ON CONFLICT(subscription_id,bucket) DO NOTHING
    )
    SELECT count(*)::int AS size,(SELECT id FROM page ORDER BY id DESC LIMIT 1) AS last FROM page
  `, params);
  if (page.size === 500) {
    await client.query("UPDATE notification_batches SET cursor_id=$3 WHERE bucket=$1 AND scope=$2",
      [batch.bucket,batch.scope,page.last]);
  } else {
    await client.query("DELETE FROM notification_batches WHERE bucket=$1 AND scope=$2",[batch.bucket,batch.scope]);
  }
  return true;
}

// Commit leases before any network I/O. A replaced subscription has a new UUID.
export async function dispatchPage(run = query, send = sendSummary, available = configured()) {
  const { rows } = await run(`
    WITH due AS (
      SELECT id,lease IS NOT NULL AS interrupted FROM notification_deliveries WHERE outcome IS NULL AND ready_at <= now()
      ORDER BY ready_at,id LIMIT 8 FOR UPDATE SKIP LOCKED
    ), claimed AS (
      UPDATE notification_deliveries d SET lease=gen_random_uuid(),ready_at=now()+interval '90 seconds',
        attempts=d.attempts+1 FROM due WHERE d.id=due.id RETURNING d.*,due.interrupted
    )
    SELECT d.*,s.channel,s.destination,s.keys,(${eligible} AND d.bucket>now()-interval '24 hours') AS permitted
    FROM claimed d JOIN notification_channels s ON s.id=d.subscription_id
    JOIN users u ON u.id=s.user_id
    JOIN notifications n ON n.id=d.notification_id LEFT JOIN app_settings a ON a.key='notification_preferences'
  `);
  if (!rows.length) return 0;
  const results = await Promise.all(rows.map(async job => {
    let outcome = "skipped";
    if (job.channel === "sms" && job.interrupted) {
      // The provider may have accepted a billable request before a process crash.
      outcome = "uncertain";
    } else if (job.permitted && available[job.channel]) {
      try {
        await send(job);
        outcome = "accepted";
      } catch (error) {
        const status = error.statusCode;
        if (job.channel === "push" && [404,410].includes(status)) {
          return { id:job.id, lease:job.lease, expired:true };
        }
        if (job.channel === "sms" && !status) outcome = "uncertain";
        else if ((!status || status === 429 || status >= 500) && job.attempts < 6) outcome = null;
        else outcome = "failed";
      }
    }
    return { id:job.id, lease:job.lease, outcome };
  }));
  await run(`WITH results AS (
    SELECT * FROM jsonb_to_recordset($1) AS r(id uuid,lease uuid,outcome text,expired boolean)
  ), expired AS (
    DELETE FROM notification_channels s USING notification_deliveries d, results r
    WHERE r.expired AND d.id=r.id AND d.lease=r.lease AND d.subscription_id=s.id
  )
  UPDATE notification_deliveries d SET outcome=r.outcome,lease=NULL,
    ready_at=now()+make_interval(secs => LEAST(1800,15*power(2,LEAST(7,d.attempts))))
    FROM results r WHERE d.id=r.id AND d.lease=r.lease AND r.expired IS NOT TRUE`,
    [JSON.stringify(results)]);
  return rows.length;
}

export function startDelivery() {
  if (!env.deliveryWorker || env.nodeEnv === "test") return () => {};
  let stopped = false;
  const timers = new Set();
  function loop(task, idle, busy) {
    async function tick() {
      let delay = idle;
      try {
        if (await task()) delay = busy;
      } catch (error) {
        console.warn("Notification delivery worker", error.code || error.name);
      }
      if (stopped) return;
      const timer = setTimeout(() => { timers.delete(timer); void tick(); }, delay).unref();
      timers.add(timer);
    }
    void tick();
  }
  loop(() => withTransaction(expandBatch), 10000, 20);
  loop(() => dispatchPage(), 5000, 1000);
  loop(async () => {
    const {rowCount} = await query(`DELETE FROM notification_deliveries WHERE id IN (
      SELECT id FROM notification_deliveries WHERE bucket<now()-interval '7 days' LIMIT 1000 FOR UPDATE SKIP LOCKED)`);
    return rowCount === 1000;
  }, 3600000, 100);
  return () => { stopped = true; for (const timer of timers) clearTimeout(timer); };
}
