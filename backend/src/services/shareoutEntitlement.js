import { decimal } from "./precision.js";

// Participation is independent of login access. The final cycle roster is
// projected by M2, including members who left and subsequently rejoined.
export function classifyEntitlements(roster, includeDetails = false) {
  const members = [];
  const summary = { eligible:0, pending:0, excluded:0, unresolved:0, inactiveMemberships:0 };
  if (includeDetails) summary.rows = [];
  for (const row of roster) {
    const eligible = row.cycle_member_status === "ACTIVE" && row.membership_active === true;
    const pending = row.exit_pending_from != null;
    const balances = {};
    if (eligible) {
      members.push(row);
      summary.eligible++;
      if (pending) summary.pending++;
    } else {
      summary.excluded++;
      if (row.membership_active === false) summary.inactiveMemberships++;
      // Check each position separately. An offsetting debt does not settle
      // savings, and a negative loan balance must not disappear via GREATEST.
      const savings = decimal(row.accumulated_savings);
      const ledgerSavings = decimal(row.savings_principal).plus(row.savings_interest ?? 0);
      const loan = decimal(row.signed_loan ?? row.outstanding_loan_balance);
      const ledgerLoan = decimal(row.ledger_loan ?? loan);
      const positions = { savings, loan, penalties:row.unpaid_penalties,
        common:row.common_balance ?? row.unpaid_common_interest,
        membership:row.membership_fee, social:row.social_fund };
      if (!ledgerSavings.eq(savings)) positions.ledgerSavings = ledgerSavings;
      if (!ledgerLoan.eq(loan)) positions.ledgerLoan = ledgerLoan;
      for (const [key,value] of Object.entries(positions)) {
        const amount = decimal(value);
        if (!amount.isZero()) balances[key] = amount.toFixed();
      }
      if (Object.keys(balances).length) summary.unresolved++;
    }
    if (includeDetails) {
      const {cycle_member_id,first_name,last_name,member_code,cycle_member_status,membership_active,exit_pending_from} = row;
      const decision = eligible ? (pending ? "PENDING" : "ELIGIBLE")
        : (Object.keys(balances).length ? "REVIEW" : "EXCLUDED");
      summary.rows.push({cycle_member_id,first_name,last_name,member_code,cycle_member_status,
        membership_active,exit_pending_from,decision,balances});
    }
  }
  return {members,summary};
}
