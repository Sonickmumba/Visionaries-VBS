const rules = {
  AUTO_MISSED_REPAYMENT: {
    description: "Missed loan repayment",
    // Use the payable opening amount. A sub-cent residual alone isn't collectible.
    applies: calculation => calculation.loanBroughtForward > 0 &&
      !(calculation.principalRepaid > 0 || calculation.interestRepaid > 0),
  },
  FAILURE_TO_DECLARE: {
    description: "Failure to declare penalty",
    applies: calculation => calculation.declarationStatus === "MISSED",
  },
};

// Preview and posting share one plan. The caller supplies participating members
// and the closing calculation from effective ledger activity, including reversals.
export async function closingPenaltyPlan(query, cycleId, monthId, posting = false) {
  const { rows: types } = await query(
    `SELECT id, code, amount FROM penalty_types
     WHERE cycle_id=$1 AND code=ANY($2::text[]) AND is_active AND amount>0
     ORDER BY code ${posting ? "FOR SHARE" : ""}`, [cycleId, Object.keys(rules)]
  );
  if (!types.length) return () => [];
  // Include waived and reversed assessments so closing respects earlier decisions.
  const { rows } = await query(
    `SELECT cycle_member_id, penalty_type_id FROM penalties
     WHERE cycle_month_id=$1 AND penalty_type_id=ANY($2::uuid[])`,
    [monthId, types.map(type => type.id)]
  );
  const assessed = new Set(rows.map(row => row.cycle_member_id + ":" + row.penalty_type_id));
  const configured = types.map(type => ({ ...type, description: rules[type.code].description }));
  return (memberId, calculation) => configured.filter(type =>
    rules[type.code].applies(calculation) && !assessed.has(memberId + ":" + type.id)
  );
}
