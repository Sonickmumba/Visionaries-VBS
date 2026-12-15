import { query, withTransaction } from "../db/pool.js";
import { conflict } from "../utils/httpError.js";
import { executeClosing, notifyClosing } from "./executeClosing.js";

export async function enqueueClosing(client, req) {
  const { rows: [job] } = await client.query(
    `INSERT INTO closing_jobs(actor_id,cycle_month_id,payload)
     VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id`,
    [req.user.id,req.body.cycleMonthId,req.body]);
  if (!job) throw conflict("A closing is already queued for this month.");
  return { jobId: job.id };
}

export async function readClosingJob(id, actorId) {
  const { rows } = await query("SELECT status,result,error FROM closing_jobs WHERE id=$1 AND actor_id=$2", [id,actorId]);
  return rows[0];
}

// Keep the queue claim and postings in one database transaction. A crashed
// worker releases its lock and rolls back all postings, leaving a retryable job.
export async function processClosingJob() {
  const completed = await withTransaction(async client => {
    const { rows: [job] } = await client.query(`SELECT * FROM closing_jobs WHERE status='QUEUED'
      ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`);
    if (!job) return null;
    await client.query("SAVEPOINT posting");
    try {
      const admin = await client.query(`SELECT id FROM users WHERE id=$1 AND role='ADMIN'
        AND is_active AND email_verified_at IS NOT NULL FOR SHARE`, [job.actor_id]);
      if (!admin.rowCount) throw conflict("Administrator access revoked");
      const req = { body: job.payload, user: { id: job.actor_id }, headers: { "user-agent": "closing-job/" + job.id } };
      const result = await executeClosing(client, req);
      const receipt = { run: result.run, summary: result.summary, snapshotCount: result.snapshots.length,
        commonInterest: { run: result.commonInterest.run } };
      await client.query("UPDATE closing_jobs SET status='COMPLETED',result=$2,finished_at=now() WHERE id=$1",
        [job.id,receipt]);
      return { req, result };
    } catch (error) {
      await client.query("ROLLBACK TO SAVEPOINT posting");
      const message = error.status && error.status < 500 ? error.message : "Closing failed. No changes were posted.";
      await client.query("UPDATE closing_jobs SET status='FAILED',error=$2,finished_at=now() WHERE id=$1", [job.id,message]);
      console.error("Closing job failed", job.id, error.code || error.status);
      return { failed: true };
    }
  });
  if (completed?.result) notifyClosing(completed.req, completed.result);
  return Boolean(completed);
}

let running = false;
export async function drainClosings() {
  if (running) return;
  running = true;
  try {
    while (await processClosingJob()) { /* one transaction at a time per process */ }
  } catch (error) {
    console.error("Closing worker unavailable", error.code);
  } finally { running = false; }
}
