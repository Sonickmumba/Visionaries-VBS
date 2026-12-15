ALTER TYPE audit_action ADD VALUE IF NOT EXISTS 'SECURITY_CSRF_REJECTED';
ALTER TYPE audit_action ADD VALUE IF NOT EXISTS 'SECURITY_RATE_LIMITED';
CREATE INDEX IF NOT EXISTS audit_events_by_time ON audit_logs(created_at DESC, action);

CREATE OR REPLACE FUNCTION reject_audit_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Audit history is append-only' USING ERRCODE='42501';
END $$;
CREATE OR REPLACE TRIGGER audit_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_change();

CREATE TABLE IF NOT EXISTS financial_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  maker uuid NOT NULL REFERENCES users(id),
  checker uuid REFERENCES users(id),
  path text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  decided_at timestamptz,
  CHECK (maker <> checker),
  CHECK ((status = 'PENDING') = (checker IS NULL))
);
CREATE INDEX IF NOT EXISTS reviews_pending ON financial_reviews(created_at) WHERE status='PENDING';

CREATE OR REPLACE FUNCTION revoke_changed_access() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM user_sessions WHERE sess #>> '{passport,user}' = NEW.id::text
    OR sess #>> '{pendingAdminMfa,userId}' = NEW.id::text;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER revoke_user_access AFTER UPDATE ON users FOR EACH ROW
  WHEN (OLD.role IS DISTINCT FROM NEW.role OR OLD.is_active IS DISTINCT FROM NEW.is_active
    OR OLD.password_hash IS DISTINCT FROM NEW.password_hash OR OLD.email IS DISTINCT FROM NEW.email)
  EXECUTE FUNCTION revoke_changed_access();

CREATE OR REPLACE VIEW ledger_discrepancies AS
SELECT t.id, t.cycle_id, t.amount, count(e.id) AS lines,
       coalesce(sum(e.debit),0) AS debits, coalesce(sum(e.credit),0) AS credits
FROM ledger_transactions t LEFT JOIN ledger_entries e ON e.ledger_transaction_id=t.id
GROUP BY t.id
HAVING count(e.id)<2 OR sum(e.debit)<>t.amount OR sum(e.credit)<>t.amount
  OR bool_or(e.cycle_id<>t.cycle_id);
CREATE INDEX IF NOT EXISTS ledger_lines_by_transaction ON ledger_entries(ledger_transaction_id);
