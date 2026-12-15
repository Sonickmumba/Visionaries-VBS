-- Fail on historic duplicates rather than modifying financial history.
CREATE UNIQUE INDEX IF NOT EXISTS one_disbursement_per_request
  ON loan_disbursements(loan_request_id) WHERE loan_request_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS one_reversal_per_transaction
  ON ledger_transactions(reversed_transaction_id) WHERE reversed_transaction_id IS NOT NULL;

-- Share locks allow independent postings in parallel. Closing takes FOR UPDATE
-- before reading any balances. Explicit ledger reversals remain permitted.
CREATE OR REPLACE FUNCTION protect_month_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE locked boolean;
BEGIN
  IF NEW.cycle_month_id IS NULL THEN RETURN NEW; END IF;
  SELECT status = 'LOCKED' INTO locked FROM cycle_months
    WHERE id = NEW.cycle_month_id FOR SHARE;
  IF locked THEN
    IF TG_TABLE_NAME = 'ledger_transactions' THEN
      IF NEW.is_reversal THEN RETURN NEW; END IF;
    END IF;
    RAISE EXCEPTION 'Month is locked' USING ERRCODE = 'VB001';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER guard_month BEFORE INSERT ON ledger_transactions
  FOR EACH ROW EXECUTE FUNCTION protect_month_write();
CREATE OR REPLACE TRIGGER guard_month BEFORE INSERT OR UPDATE ON declarations
  FOR EACH ROW EXECUTE FUNCTION protect_month_write();
CREATE OR REPLACE TRIGGER guard_month BEFORE INSERT ON loan_requests
  FOR EACH ROW EXECUTE FUNCTION protect_month_write();
CREATE OR REPLACE TRIGGER guard_month BEFORE INSERT OR UPDATE ON penalties
  FOR EACH ROW EXECUTE FUNCTION protect_month_write();

-- Same combined balance as the loan statement. Serialize only the affected
-- member. The second repayment line sees the first in the same transaction.
CREATE OR REPLACE FUNCTION protect_loan_balance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE outstanding numeric;
BEGIN
  PERFORM 1 FROM cycle_members WHERE id = NEW.cycle_member_id FOR NO KEY UPDATE;
  IF NEW.transaction_type IN ('PRINCIPAL_REPAYMENT','LOAN_INTEREST_REPAYMENT') THEN
    SELECT COALESCE(sum(CASE WHEN t.transaction_type IN ('PRINCIPAL_REPAYMENT','LOAN_INTEREST_REPAYMENT')
      THEN -t.amount ELSE t.amount END),0) INTO outstanding
    FROM ledger_transactions t
    WHERE t.cycle_member_id = NEW.cycle_member_id AND NOT t.is_reversal
      AND t.transaction_type IN ('LOAN_DISBURSEMENT','LOAN_TOP_UP','CONVERTED_PENALTY_LOAN',
        'LOAN_INTEREST_ASSESSMENT','PRINCIPAL_REPAYMENT','LOAN_INTEREST_REPAYMENT')
      AND NOT EXISTS (SELECT FROM ledger_transactions r WHERE r.reversed_transaction_id = t.id);
    IF NEW.amount > outstanding THEN
      RAISE EXCEPTION 'Repayment exceeds outstanding balance' USING ERRCODE = 'VB002';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER guard_repayment BEFORE INSERT ON ledger_transactions
  FOR EACH ROW WHEN (NEW.transaction_type IN ('PRINCIPAL_REPAYMENT','LOAN_INTEREST_REPAYMENT','REVERSAL'))
  EXECUTE FUNCTION protect_loan_balance();
