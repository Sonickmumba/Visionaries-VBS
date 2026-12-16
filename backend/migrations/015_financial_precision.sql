-- NULL identifies legacy snapshots. No estimated fractions or historical rewrites.
ALTER TABLE member_monthly_snapshots
  ADD COLUMN exact_savings_interest numeric(38,18),
  ADD COLUMN exact_accumulated_savings numeric(38,18),
  ADD COLUMN exact_loan_interest numeric(38,18),
  ADD COLUMN exact_loan_balance numeric(38,18),
  ADD COLUMN savings_posting_id uuid REFERENCES ledger_transactions(id),
  ADD COLUMN loan_posting_id uuid REFERENCES ledger_transactions(id);

-- A zero-ngwee accrual has no posting. A reversed posting loses its fraction
-- along with the original entry. Reclosing replaces the same member/month.
CREATE VIEW monthly_interest_residuals AS
SELECT s.cycle_id, s.cycle_month_id, s.cycle_member_id,
  CASE WHEN sr.id IS NULL THEN s.exact_savings_interest - s.savings_interest ELSE 0 END AS savings_residual,
  CASE WHEN lr.id IS NULL THEN s.exact_loan_interest - s.loan_interest_assessed ELSE 0 END AS loan_residual
FROM member_monthly_snapshots s
LEFT JOIN ledger_transactions sr ON sr.reversed_transaction_id = s.savings_posting_id
LEFT JOIN ledger_transactions lr ON lr.reversed_transaction_id = s.loan_posting_id
WHERE s.exact_savings_interest IS NOT NULL;

ALTER TABLE cycle_month_summaries
  ADD COLUMN exact_savings_interest numeric(38,18),
  ADD COLUMN exact_accumulated_savings numeric(38,18),
  ADD COLUMN exact_loan_interest numeric(38,18),
  ADD COLUMN exact_loan_balance numeric(38,18);

ALTER TABLE group_surplus_months
  ADD COLUMN exact_opening_balance numeric(38,18),
  ADD COLUMN exact_interest_earned numeric(38,18),
  ADD COLUMN exact_closing_balance numeric(38,18);

ALTER TABLE common_interest_allocations
  ADD COLUMN exact_assigned_base numeric(38,18),
  ADD COLUMN exact_charge numeric(38,18);
