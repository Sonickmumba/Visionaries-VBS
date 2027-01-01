// The historical difference remains available for conversion and audit details.
export function penaltyDue(row) {
  if (["PAID", "WAIVED", "REVERSED", "CONVERTED_TO_LOAN"].includes(row.status)) return 0;
  if (row.outstanding_amount != null) return Math.max(0, Number(row.outstanding_amount));
  // Each NUMERIC(14,2) value fits safely in integer ngwee.
  const assessed = Math.round(Number(row.amount_assessed || 0) * 100);
  const paid = Math.round(Number(row.amount_paid || 0) * 100);
  return Math.max(0, assessed - paid) / 100;
}

// Only for complete local lists or filtered report rows. Paginated registers
// receive their totals from PostgreSQL before LIMIT and OFFSET.
export function penaltyBreakdown(rows) {
  const sums = { opening:0, assessed:0, paid:0, waived:0, converted:0, outstanding:0 };
  const cents = value => Math.round(Number(value ?? 0) * 100);
  for (const row of rows) {
    if (row.status === "REVERSED") continue;
    const assessed = cents(row.amount_assessed);
    const paid = cents(row.amount_paid);
    sums.opening += cents(row.opening_due);
    sums.assessed += assessed;
    sums.paid += paid;
    sums.outstanding += cents(penaltyDue(row));
    if (row.status === "WAIVED") sums.waived += Math.max(0, assessed - paid);
    if (row.status === "CONVERTED_TO_LOAN") sums.converted += Math.max(0, assessed - paid);
  }
  return Object.fromEntries(Object.entries(sums).map(([key,value]) => [key,value / 100]));
}
