-- Exit takes FOR UPDATE on this same enrollment, then reads impact in a
-- separate statement. A waiting writer rechecks the latest committed status.
-- Lock only the participant. Login and global membership are independent.
CREATE FUNCTION require_active_participation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM cycle_members
    WHERE id = NEW.cycle_member_id AND cycle_id = NEW.cycle_id AND status = 'ACTIVE'
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active cycle participation required' USING ERRCODE = 'VB003';
  END IF;
  RETURN NEW;
END $$;

-- A repayment-only declaration can still settle existing obligations.
CREATE TRIGGER guard_participation BEFORE INSERT OR UPDATE ON declarations
  FOR EACH ROW WHEN (NEW.status <> 'CANCELLED' AND (
    NEW.savings_amount > 0 OR NEW.loan_request_amount > 0 OR NEW.loan_top_up_amount > 0
    OR (NEW.principal_repayment_amount = 0 AND NEW.loan_interest_repayment_amount = 0
        AND NEW.common_interest_payment_amount = 0 AND NEW.other_obligation_amount = 0)))
  EXECUTE FUNCTION require_active_participation();

CREATE TRIGGER guard_participation BEFORE INSERT OR UPDATE ON loan_requests
  FOR EACH ROW WHEN (NEW.status IN ('PENDING','APPROVED'))
  EXECUTE FUNCTION require_active_participation();

CREATE TRIGGER guard_participation BEFORE INSERT ON loan_disbursements
  FOR EACH ROW WHEN (NEW.origin_type IN ('ORIGINAL_LOAN','TOP_UP'))
  EXECUTE FUNCTION require_active_participation();

-- Includes direct deposits and disbursements without a request. Interest,
-- repayments, reversals and other settlement entries remain unaffected.
CREATE TRIGGER guard_participation BEFORE INSERT ON ledger_transactions
  FOR EACH ROW WHEN (NOT NEW.is_reversal AND NEW.transaction_type IN
    ('SAVINGS_DEPOSIT','LOAN_DISBURSEMENT','LOAN_TOP_UP'))
  EXECUTE FUNCTION require_active_participation();
