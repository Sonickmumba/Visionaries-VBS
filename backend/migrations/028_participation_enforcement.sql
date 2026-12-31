-- Serialize assessments with exits on the same enrolment. Leave payments,
-- reversals, waivers and previously posted balances available for settlement.
CREATE TRIGGER guard_participation BEFORE INSERT ON penalties
  FOR EACH ROW EXECUTE FUNCTION require_active_participation();

CREATE TRIGGER guard_participation BEFORE INSERT ON common_interest_allocations
  FOR EACH ROW EXECUTE FUNCTION require_active_participation();

CREATE TRIGGER guard_conversion BEFORE INSERT ON loan_disbursements
  FOR EACH ROW WHEN (NEW.origin_type IN ('CONVERTED_PENALTY','ADMIN_CONVERSION'))
  EXECUTE FUNCTION require_active_participation();

CREATE TRIGGER guard_new_obligations BEFORE INSERT ON ledger_transactions
  FOR EACH ROW WHEN (NOT NEW.is_reversal AND NEW.transaction_type IN
    ('CONVERTED_PENALTY_LOAN','PENALTY_ASSESSMENT','COMMON_INTEREST_ASSESSMENT',
     'SOCIAL_FUND_PAYMENT','MEMBERSHIP_FEE_PAYMENT'))
  EXECUTE FUNCTION require_active_participation();

-- A missing month must not bypass a gap between exit and rejoining.
-- Preserve undated one-time payments for unchanged enrolments.
CREATE OR REPLACE FUNCTION require_active_participation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_status cycle_member_status;
BEGIN
  SELECT status INTO current_status FROM cycle_members
    WHERE id=NEW.cycle_member_id AND cycle_id=NEW.cycle_id FOR SHARE;
  IF NOT FOUND OR (NEW.cycle_month_id IS NOT NULL AND NOT EXISTS (
      SELECT FROM cycle_months WHERE id=NEW.cycle_month_id AND cycle_id=NEW.cycle_id))
    OR NOT participates_in_month(NEW.cycle_member_id,current_status,NEW.cycle_month_id) THEN
    RAISE EXCEPTION 'Active cycle participation required' USING ERRCODE = 'VB003';
  END IF;
  IF NEW.cycle_month_id IS NULL AND EXISTS (
      SELECT FROM cycle_participation_events WHERE cycle_member_id=NEW.cycle_member_id
        AND (from_month > 1 OR status <> 'ACTIVE')) THEN
    RAISE EXCEPTION 'Participation month required' USING ERRCODE = 'VB004';
  END IF;
  RETURN NEW;
END $$;
