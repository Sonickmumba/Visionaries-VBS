-- Receipts and their reversal rows already carry the originating penalty ID.
CREATE INDEX penalty_receipt_history ON ledger_transactions(source_id, posted_at DESC, id DESC)
  WHERE source_table='penalties' AND transaction_type IN ('PENALTY_PAYMENT','REVERSAL');

-- The assessment remains immutable. Only its running settlement fields may
-- change after locking, backed by a matching later receipt or correction.
CREATE FUNCTION protect_penalty_settlement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  origin cycle_months%ROWTYPE;
  effective numeric;
  delta numeric := NEW.amount_paid - OLD.amount_paid;
BEGIN
  SELECT * INTO STRICT origin FROM cycle_months WHERE id=OLD.cycle_month_id FOR SHARE;
  IF NEW.cycle_month_id IS DISTINCT FROM OLD.cycle_month_id THEN
    RAISE EXCEPTION 'Cannot move a penalty' USING ERRCODE='VB001';
  END IF;
  IF origin.status <> 'LOCKED' THEN RETURN NEW; END IF;
  IF OLD.status NOT IN ('ASSESSED','PARTIALLY_PAID','PAID') OR delta=0
     OR OLD.converted_loan_disbursement_id IS NOT NULL
     OR NEW.amount_paid NOT BETWEEN 0 AND OLD.amount_assessed
     OR NEW.status::text <> (CASE WHEN NEW.amount_paid=0 THEN 'ASSESSED'
         WHEN NEW.amount_paid=OLD.amount_assessed THEN 'PAID' ELSE 'PARTIALLY_PAID' END)
     OR (to_jsonb(NEW)-ARRAY['status','amount_paid','payment_ledger_transaction_id','updated_at'])
        IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','amount_paid','payment_ledger_transaction_id','updated_at'])
  THEN RAISE EXCEPTION 'Locked assessment' USING ERRCODE='VB001'; END IF;

  IF NOT EXISTS (
    SELECT FROM ledger_transactions t JOIN cycle_months m ON m.id=t.cycle_month_id
    JOIN cycles c ON c.id=m.cycle_id
    WHERE t.source_table='penalties' AND t.source_id=OLD.id AND t.cycle_id=OLD.cycle_id
      AND t.cycle_member_id=OLD.cycle_member_id AND c.id=OLD.cycle_id AND c.status='ACTIVE'
      AND m.month_number>origin.month_number AND m.status<>'LOCKED'
      AND t.transaction_type IN ('PENALTY_PAYMENT','REVERSAL') AND t.amount=abs(delta)
      AND ((delta>0 AND t.transaction_type='PENALTY_PAYMENT' AND t.id=NEW.payment_ledger_transaction_id)
        OR (delta<0 AND t.transaction_type='REVERSAL' AND t.is_reversal AND EXISTS (
          SELECT FROM ledger_transactions src WHERE src.id=t.reversed_transaction_id
            AND src.transaction_type='PENALTY_PAYMENT' AND src.source_id=OLD.id
            AND src.cycle_month_id=m.id AND src.amount=t.amount)))
    FOR SHARE OF m
  ) THEN RAISE EXCEPTION 'Unverified settlement' USING ERRCODE='VB001'; END IF;

  SELECT coalesce(sum(t.amount),0) INTO effective FROM ledger_transactions t
    WHERE t.source_table='penalties' AND t.source_id=OLD.id AND t.transaction_type='PENALTY_PAYMENT'
      AND t.cycle_member_id=OLD.cycle_member_id AND t.cycle_id=OLD.cycle_id AND NOT t.is_reversal
      AND NOT EXISTS (SELECT FROM ledger_transactions r WHERE r.reversed_transaction_id=t.id);
  IF effective<>NEW.amount_paid OR (effective=0)<>(NEW.payment_ledger_transaction_id IS NULL)
     OR (effective>0 AND NOT EXISTS (
       SELECT FROM ledger_transactions t WHERE t.id=NEW.payment_ledger_transaction_id
       AND t.source_id=OLD.id AND t.source_table='penalties' AND t.transaction_type='PENALTY_PAYMENT'
       AND NOT EXISTS (SELECT FROM ledger_transactions r WHERE r.reversed_transaction_id=t.id)
     ))
  THEN RAISE EXCEPTION 'Unbalanced settlement' USING ERRCODE='VB001'; END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER guard_month BEFORE INSERT ON penalties
  FOR EACH ROW EXECUTE FUNCTION protect_month_write();
CREATE TRIGGER guard_penalty_settlement BEFORE UPDATE ON penalties
  FOR EACH ROW EXECUTE FUNCTION protect_penalty_settlement();
