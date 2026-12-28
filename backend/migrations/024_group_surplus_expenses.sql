ALTER TABLE group_surplus_months
  ADD COLUMN IF NOT EXISTS net_posted_expenses numeric(14,2) NOT NULL DEFAULT 0;

-- Reconstruct monthly expense totals from active, unreversed ledger postings.
WITH expense_totals AS (
  SELECT lt.cycle_month_id,
         COALESCE(SUM(lt.amount),0) AS net_posted_expenses
  FROM ledger_transactions lt
  WHERE lt.transaction_type='GROUP_EXPENSE'
    AND lt.is_reversal=FALSE
    AND NOT EXISTS (
      SELECT 1 FROM ledger_transactions rev
      WHERE rev.reversed_transaction_id=lt.id
    )
  GROUP BY lt.cycle_month_id
)
UPDATE group_surplus_months gsm
SET net_posted_expenses=COALESCE(et.net_posted_expenses,0),
    updated_at=now()
FROM expense_totals et
WHERE gsm.cycle_month_id=et.cycle_month_id;

-- Zero out months without active, unreversed expense postings.
UPDATE group_surplus_months gsm
SET net_posted_expenses=0,
    updated_at=now()
WHERE NOT EXISTS (
  SELECT 1 FROM ledger_transactions lt
  WHERE lt.cycle_month_id=gsm.cycle_month_id
    AND lt.transaction_type='GROUP_EXPENSE'
    AND lt.is_reversal=FALSE
    AND NOT EXISTS (
      SELECT 1 FROM ledger_transactions rev
      WHERE rev.reversed_transaction_id=lt.id
    )
);

CREATE INDEX IF NOT EXISTS idx_group_surplus_months_cycle_expenses
  ON group_surplus_months(cycle_id, cycle_month_id, net_posted_expenses);
