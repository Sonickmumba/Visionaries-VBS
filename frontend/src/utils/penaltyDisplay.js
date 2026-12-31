// The historical difference remains available for conversion and audit details.
export function penaltyDue(row) {
  if (["PAID", "WAIVED", "REVERSED", "CONVERTED_TO_LOAN"].includes(row.status)) return 0;
  return Math.max(0, Number(row.outstanding_amount ?? (Number(row.amount_assessed) - Number(row.amount_paid))));
}
