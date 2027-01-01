import { penaltyColumns } from "./penaltyReport.js";
import { visibleNotification } from "./notificationAccess.js";

// Only these projections can be reached from the inbox. No proofs, notes,
// contacts, bank details or staff identities are part of the response.
const sources = {
  declarations: {
    fields: "s.status, s.savings_amount, s.loan_request_amount, s.loan_top_up_amount, s.principal_repayment_amount, s.loan_interest_repayment_amount, s.common_interest_payment_amount, s.other_obligation_amount",
  },
  loan_requests: { fields: "s.status, s.requested_amount, s.approved_amount" },
  loan_disbursements: { fields: "s.origin_type, s.amount", ledger: ["ledger_transaction_id"] },
  loan_repayments: { fields: "s.principal_amount, s.interest_amount",
    ledger: ["principal_ledger_transaction_id", "interest_ledger_transaction_id"] },
  contribution_payments: { fields: "s.contribution_type, s.amount", ledger: ["ledger_transaction_id"] },
  penalties: { fields: "s.status, s.amount_assessed, s.amount_paid, (SELECT name FROM penalty_types WHERE id=s.penalty_type_id) AS penalty_type" },
  expenses: { group: true, fields: "s.status, s.category_name, s.amount", ledger: ["ledger_transaction_id"] },
  ledger_transactions: { fields: "s.transaction_type, s.amount, s.reversed_transaction_id, (SELECT transaction_type FROM ledger_transactions WHERE id=s.reversed_transaction_id AND cycle_id=s.cycle_id) AS original_type", ledger: ["id"] },
  common_interest_runs: { group: true, fields: "s.status, s.allocation_method, s.common_interest_pool, s.unborrowed_money" },
  monthly_closing_runs: { group: true, fields: "s.status, s.run_number" },
  cycle_shareouts: { group: true, fields: "s.status, s.total_net_shareout, s.total_group_surplus, s.eligible_member_count" },
};

export async function notificationDetail(query, user, id) {
  const params = [user.id, user.role, id];
  const { rows: [event] } = await query(
    `SELECT n.source_table FROM notifications n WHERE n.id=$3 AND ${visibleNotification}`, params);
  const table = event?.source_table;
  if (!Object.hasOwn(sources, table)) return null;
  const { fields, group, ledger = [] } = sources[table];
  const assessment = table === "penalties";
  const transaction = table === "ledger_transactions";
  const contribution = table === "contribution_payments";
  // Recheck visibility and the original context in the lookup itself. Neither
  // the table nor the record ID is taken from the browser.
  const { rows: [record] } = await query(`
    SELECT s.id, c.name AS cycle_name, t.month_number, m.first_name, m.last_name,
      ${fields}
      ${assessment || transaction ? `, ${penaltyColumns(false)}` : ""}
      ${transaction ? ", pt.name AS penalty_type, p.amount_assessed, p.amount_paid, origin.month_number AS assessment_month, p.status AS penalty_status" : ""}
      ${ledger.map(key => `, (SELECT rev.id FROM ledger_transactions rev
        WHERE rev.reversed_transaction_id=s.${key} AND rev.cycle_id=n.cycle_id LIMIT 1)
        AS ${key === "id" ? "reversal_id" : key.replace("ledger_transaction_id","reversal_id")}`).join("")}
    FROM notifications n
    JOIN ${table} s ON s.id=n.source_id AND s.cycle_id=n.cycle_id
    JOIN cycles c ON c.id=n.cycle_id
    LEFT JOIN cycle_months t ON t.id=n.cycle_month_id AND t.cycle_id=n.cycle_id
    LEFT JOIN cycle_members cm ON cm.id=n.cycle_member_id AND cm.cycle_id=c.id
    LEFT JOIN members m ON m.id=cm.member_id
    ${assessment ? "JOIN penalties p ON p.id=s.id" : ""}
    ${transaction ? `LEFT JOIN penalties p ON s.source_table='penalties' AND p.id=s.source_id
      AND p.cycle_id=s.cycle_id AND p.cycle_member_id=s.cycle_member_id
      AND s.transaction_type IN ('PENALTY_PAYMENT','REVERSAL')
      LEFT JOIN penalty_types pt ON pt.id=p.penalty_type_id AND pt.cycle_id=p.cycle_id
      LEFT JOIN cycle_months origin ON origin.id=p.cycle_month_id AND origin.cycle_id=p.cycle_id` : ""}
    ${contribution ? "JOIN ledger_transactions l ON l.id=s.ledger_transaction_id AND l.cycle_id=n.cycle_id AND l.cycle_member_id=s.cycle_member_id" : ""}
    WHERE n.id=$3 AND n.source_table=$4 AND ${visibleNotification}
      AND ${group ? "n.cycle_member_id IS NULL" : "s.cycle_member_id IS NOT DISTINCT FROM n.cycle_member_id"}
      AND ${table === "cycle_shareouts" ? "n.cycle_month_id IS NULL AND s.status='POSTED'" :
        (contribution ? "l" : "s") + ".cycle_month_id=t.id"}
    `, [...params, table]);
  if (!record) return null;
  if (transaction && !record.penalty_status) {
    for (const key of ["waived_amount","converted_amount","outstanding_amount"]) delete record[key];
  }
  if (record.reversed_transaction_id) record.status = "REVERSAL";
  else if (record.reversal_id) record.status = "REVERSED";
  else if (record.principal_reversal_id || record.interest_reversal_id) {
    const outstanding = (Number(record.principal_amount) > 0 && !record.principal_reversal_id)
      || (Number(record.interest_amount) > 0 && !record.interest_reversal_id);
    record.status = outstanding ? "PARTIALLY_REVERSED" : "REVERSED";
  }
  else if (!record.status) record.status = "POSTED";
  return record;
}
