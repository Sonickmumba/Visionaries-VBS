import { combinedDisplayAmount } from "../../utils/money.js";

export const reportGroups = {
  "Financial performance": ["cycle-summary", "monthly-pool", "savings", "group-surplus", "expenses"],
  "Member reports": ["member-statements", "loans", "declarations", "penalties", "converted-penalties"],
  Reconciliation: ["cycle-closing", "common-interest", "savings-schedule", "loan-schedule"],
  "End of cycle": ["shareout", "allocations"],
};

function schedule(label, fields, extra = {}, supportsMonth = true) {
  return { label, fields, extra, supportsMonth, mode: "center", columns: Object.keys(fields) };
}

export const schedules = {
  "savings-schedule": schedule("Savings schedule", {
    Member: "member_code", "Savings B/F": "savings_brought_forward", "Monthly Savings": "savings_deposit",
    "Total Savings": "total_savings", Interest: "savings_interest", "Accumulated Savings": "accumulated_savings_carried_forward",
  }, { "Exact interest": "exact_savings_interest", "Exact accumulated": "exact_accumulated_savings" }),
  "loan-schedule": schedule("Loan schedule", {
    Member: "member_code", "Loan B/F": "loan_brought_forward", "Interest Assessed": "loan_interest_assessed",
    "Interest Repayment": "interest_repaid", "Principal Repayment": "principal_repaid",
    "Common Interest": "common_interest_paid", Penalty: "penalties_paid", "Actual Amount Paid": "actual_paid",
    "Outstanding Balance": "outstanding", "New Loan": "issued", "Closing Balance": "loan_carried_forward",
  }, { "Exact interest": "exact_loan_interest", "Exact balance": "exact_loan_balance",
    "Penalties assessed": "penalties_assessed", "Common interest charged": "common_interest_charge",
    "Converted penalties included": "converted_penalty_loan_amount" }),
  expenses: schedule("Group expenses", { Date: "expense_date", Category: "category_name", Amount: "amount", Status: "status" }),
  allocations: schedule("Posted allocations", { Member: "member_code", "Accumulated Savings": "accumulated_savings",
    "Surplus Share": "group_surplus_share", Deductions: "total_deductions", "Net Shareout": "net_shareout" }, {}, false),
};

export function scheduleFooter(rows, definition) {
  if (!definition.fields || !rows.length) return [];
  return [...definition.columns, ...Object.keys(definition.extra)].map((column, index) => {
    if (!index) return "Total";
    if (["Category", "Status"].includes(column)) return "";
    const key = definition.fields[column] || definition.extra[column];
    return rows.reduce((sum, row) => combinedDisplayAmount(sum, row[key]), "0") ?? "—";
  });
}
