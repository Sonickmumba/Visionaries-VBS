import { stageSummaries } from "./channelDelivery.js";
import { withTransaction } from "../db/pool.js";
import { announceNotification, storeActivities } from "./notificationService.js";

const batchSize = 32;
const maxAttempts = 10;

// Called within the existing idempotent write. A distinct installment or draft
// revision may legitimately have the same source row and activity type.
export async function enqueueActivity(client, payload) {
  await client.query("INSERT INTO notification_outbox(payload) VALUES ($1)", [payload]);
}

export async function processOutboxBatch(client) {
  const { rows } = await client.query(
    `SELECT id, payload, attempts FROM notification_outbox
     WHERE failed_at IS NULL AND available_at <= now()
     ORDER BY available_at,id LIMIT $1 FOR UPDATE SKIP LOCKED`, [batchSize]
  );
  if (!rows.length) return { events: [], more: false };
  const query = client.query.bind(client);

  // Two set-based queries in the healthy path. Split failed batches to
  // isolate invalid rows while allowing unrelated deliveries to commit.
  async function deliver(batch) {
    await query("SAVEPOINT delivery");
    try {
      const events = await storeActivities(query, batch);
      await stageSummaries(client, events);
      await query("DELETE FROM notification_outbox WHERE id=ANY($1::uuid[])", [batch.map(row => row.id)]);
      await query("RELEASE SAVEPOINT delivery");
      return events;
    } catch (error) {
      await query("ROLLBACK TO SAVEPOINT delivery");
      await query("RELEASE SAVEPOINT delivery");
      if (batch.length > 1) {
        const mid = Math.floor(batch.length / 2);
        const left = await deliver(batch.slice(0, mid));
        return left.concat(await deliver(batch.slice(mid)));
      }
      const [row] = batch;
      const code = error.code || "DELIVERY_ERROR";
      await query(
        `UPDATE notification_outbox SET attempts=attempts+1,last_error=$2,
           available_at=now()+make_interval(secs => $3),
           failed_at=CASE WHEN attempts+1 >= $4 THEN now() END WHERE id=$1`,
        [row.id, code, Math.min(300, 2 ** row.attempts), maxAttempts]
      );
      console.warn("Notification delivery failed", row.id, row.attempts + 1, code);
      return [];
    }
  }
  return { events: await deliver(rows), more: rows.length === batchSize };
}

let timer;
let enabled = false;
let running;
function run() {
  running = drain();
}
async function drain() {
  let delay = 1000;
  try {
    const { events, more } = await withTransaction(processOutboxBatch);
    if (more) delay = 0;
    // The inbox is authoritative. Live refreshes cannot undo a committed delivery.
    await Promise.all(events.map(announceNotification));
  } catch (error) {
    console.warn("Notification outbox worker failed", error.code || error.name);
    delay = 5000;
  } finally {
    if (enabled) timer = setTimeout(run, delay).unref();
  }
}

export function startOutbox() {
  if (enabled) return;
  enabled = true;
  run();
}

export function stopOutbox() {
  enabled = false;
  clearTimeout(timer);
  return running;
}
