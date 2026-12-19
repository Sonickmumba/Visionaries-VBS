import { pool } from "../src/db/pool.js";

try {
  const { rows: [summary] } = await pool.query(`WITH recent AS (
    SELECT action, after_data FROM audit_logs WHERE created_at >= now() - interval '15 minutes'
  ) SELECT
    EXISTS (SELECT FROM auth_email_jobs WHERE outcome='failed' AND finished_at>=now()-interval '1 hour') AS auth_email_failed,
    EXISTS (SELECT FROM auth_email_jobs WHERE outcome IS NULL AND created_at<now()-interval '2 minutes') AS auth_email_overdue,
    EXISTS (SELECT FROM notification_deliveries WHERE outcome IN ('failed','uncertain')
      AND bucket>=now()-interval '1 hour') AS channel_failure,
    EXISTS (SELECT FROM notification_batches WHERE bucket<now()-interval '15 minutes') AS summary_overdue,
    EXISTS (SELECT FROM notification_deliveries WHERE outcome IS NULL
      AND ready_at<now()-interval '10 minutes') AS delivery_overdue,
    EXISTS (SELECT FROM notification_outbox WHERE failed_at IS NOT NULL) AS notification_failed,
    EXISTS (SELECT FROM notification_outbox WHERE failed_at IS NULL
      AND available_at < now()-interval '5 minutes') AS notification_overdue,
    (SELECT count(*)::int FROM ledger_discrepancies) AS ledger_errors,
    (SELECT count(*)::int FROM recent WHERE action='SECURITY_CSRF_REJECTED') AS csrf,
    (SELECT count(*)::int FROM recent WHERE action='SECURITY_RATE_LIMITED') AS throttled,
    (SELECT count(*)::int FROM recent WHERE action IN ('OVERRIDE','REVERSE','REOPEN')) AS sensitive_changes,
    (SELECT count(*)::int FROM (SELECT 1 FROM recent WHERE action='LOGIN' AND after_data->>'success'='false'
      GROUP BY after_data->>'email' HAVING count(*) >= 10) repeated) AS repeated_failures`);
  const alert = Object.values(summary).some(n => n > 0);
  console[alert ? "error" : "log"](JSON.stringify({ alert, ...summary }));
  if (alert) process.exitCode = 1;
} catch (error) {
  console.error("Monitoring failed", error.code);
  process.exitCode = 2;
} finally { await pool.end(); }
