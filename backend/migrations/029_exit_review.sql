-- A review is a hold on new commitments, separate from participation and balances.
ALTER TABLE cycle_members ADD COLUMN exit_pending_from integer
  CHECK (exit_pending_from IS NULL OR (exit_pending_from > 0 AND status = 'ACTIVE'));
CREATE INDEX pending_exits_by_cycle ON cycle_members(cycle_id)
  WHERE exit_pending_from IS NOT NULL;

-- Extend 028's existing row lock so an exit cannot race a new commitment.
CREATE OR REPLACE FUNCTION require_active_participation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  current_status cycle_member_status;
  pending_from integer;
  posting_month integer;
  commitment boolean := false;
BEGIN
  SELECT status,exit_pending_from INTO current_status,pending_from FROM cycle_members
    WHERE id=NEW.cycle_member_id AND cycle_id=NEW.cycle_id FOR SHARE;
  IF NOT FOUND OR NOT participates_in_month(NEW.cycle_member_id,current_status,NEW.cycle_month_id) THEN
    RAISE EXCEPTION 'Active cycle participation required' USING ERRCODE = 'VB003';
  END IF;
  IF NEW.cycle_month_id IS NOT NULL THEN
    SELECT month_number INTO posting_month FROM cycle_months
      WHERE id=NEW.cycle_month_id AND cycle_id=NEW.cycle_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Active cycle participation required' USING ERRCODE = 'VB003';
    END IF;
  ELSIF pending_from IS NOT NULL OR EXISTS (
      SELECT FROM cycle_participation_events WHERE cycle_member_id=NEW.cycle_member_id
        AND (from_month > 1 OR status <> 'ACTIVE')) THEN
    RAISE EXCEPTION 'Participation month required' USING ERRCODE = 'VB004';
  END IF;
  IF posting_month >= pending_from THEN
    CASE TG_TABLE_NAME
      WHEN 'declarations' THEN
        commitment := NEW.savings_amount > 0 OR NEW.loan_request_amount > 0 OR NEW.loan_top_up_amount > 0;
      WHEN 'loan_requests','loan_disbursements' THEN commitment := true;
      WHEN 'ledger_transactions' THEN
        commitment := NEW.transaction_type IN ('SAVINGS_DEPOSIT','LOAN_DISBURSEMENT','LOAN_TOP_UP',
          'CONVERTED_PENALTY_LOAN','SOCIAL_FUND_PAYMENT','MEMBERSHIP_FEE_PAYMENT');
      ELSE commitment := false;
    END CASE;
    IF commitment THEN
      RAISE EXCEPTION 'Exit pending settlement' USING ERRCODE = 'VB005';
    END IF;
  END IF;
  RETURN NEW;
END $$;
