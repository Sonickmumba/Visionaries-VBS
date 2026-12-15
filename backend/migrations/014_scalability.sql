CREATE TABLE IF NOT EXISTS closing_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES users(id),
  cycle_month_id uuid NOT NULL REFERENCES cycle_months(id),
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'QUEUED' CHECK(status IN ('QUEUED','COMPLETED','FAILED')),
  result jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS one_queued_close ON closing_jobs(cycle_month_id) WHERE status='QUEUED';
CREATE INDEX IF NOT EXISTS closing_jobs_by_time ON closing_jobs(created_at) WHERE status='QUEUED';
CREATE INDEX IF NOT EXISTS declarations_history ON declarations(submitted_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS declarations_month_history ON declarations(cycle_month_id,submitted_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS loan_requests_history ON loan_requests(requested_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS penalty_month_type ON penalties(cycle_month_id,penalty_type_id,cycle_member_id) WHERE status <> 'WAIVED';
CREATE INDEX IF NOT EXISTS ledger_active_by_cycle_member ON ledger_transactions(cycle_id,cycle_member_id,cycle_month_id)
  INCLUDE(transaction_type,amount,id) WHERE is_reversal=FALSE;
