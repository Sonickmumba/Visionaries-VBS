import { money } from "../../utils/money.js";
import { PeriodFields, usePeriod, PeriodSummary, periodCaption } from "../../contexts/FinancialPeriod.jsx";
import React, { useEffect, useMemo, useState } from "react";
import { Banknote, Download, FileBarChart, PiggyBank, Printer, RefreshCw, Scale } from "lucide-react";
import { api } from "../../api/client.js";
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  Pagination,
  EmptyState,
  Modal,
  Select,
  Skeleton,
  Tabs,
} from "../../components/ui/index.jsx";
import { Page } from "../../layouts/AppLayouts.jsx";
import { buildCsv, escapeHtml } from "../../utils/exportSafety.js";
import "../../styles/reports.css";

const dateOnly = (value) => value ? String(value).slice(0, 10) : "-";

function titleCase(value) {
  return String(value || "-").replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (char) => char.toUpperCase());
}

function memberName(row) {
  return `${row?.first_name || ""} ${row?.last_name || ""}`.trim() || "Group";
}

function initials(row) {
  return memberName(row)
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "R";
}

export const REPORT_DEFINITIONS = {
  "cycle-summary": {
    label: "Cycle Summary",
    mode: "center",
    columns: ["Month", "Status", "Savings", "Loans", "Common Interest", "Penalties"],
  },
  "member-statements": {
    label: "Member Statements",
    mode: "center",
    columns: ["Member", "Savings", "Savings Interest", "Borrowed", "Loan Interest", "Common Interest", "Penalties", "Action"],
    supportsMember: true,
  },
  "monthly-pool": {
    label: "Monthly Pool",
    mode: "center",
    columns: ["Month", "Status", "Contributions", "Loans Issued", "Unborrowed", "CI Pool", "Penalties"],
  },
  savings: {
    label: "Savings",
    mode: "center",
    columns: ["Member", "Principal", "Interest", "Cap Remaining", "Action"],
  },
  loans: {
    label: "Loans",
    mode: "center",
    columns: ["Member", "Borrowed", "Principal Repaid", "Interest", "Interest Repaid", "Shortfall", "Action"],
  },
  "common-interest": {
    label: "Common Interest",
    mode: "center",
    columns: ["Month", "Member", "Compliance", "Borrowed", "Shortfall", "Assigned Base", "Charge"],
    supportsMonth: true,
  },
  declarations: {
    label: "Declarations",
    mode: "center",
    columns: ["Member", "Status", "Within Window", "Submitted", "Savings", "Loan Request", "Repayments"],
    supportsMonth: true,
  },
  penalties: {
    label: "Penalties",
    mode: "center",
    columns: ["Month", "Member", "Type", "Assessed", "Paid", "Outstanding", "Status"],
    supportsMonth: true,
  },
  "converted-penalties": {
    label: "Converted Penalties",
    mode: "endpoint",
    endpoint: "/reports/converted-penalties",
    columns: ["Month", "Member", "Type", "Assessed", "Loan Amount", "Ledger", "Status"],
    supportsMonth: true,
  },
  "cycle-closing": {
    label: "Cycle Closing",
    mode: "endpoint",
    endpoint: "/reports/cycle-closing",
    columns: ["Month", "Month Status", "Closing", "Savings", "Savings Interest", "Loans", "Common Interest", "Penalties"],
    supportsMonth: true,
  },
  "group-surplus": {
    label: "Group Surplus",
    mode: "endpoint",
    endpoint: "/reports/group-surplus",
    columns: ["Month", "Opening", "Social Fund", "Membership", "Penalties", "Interest", "Closing"],
  },
  shareout: {
    label: "Shareout",
    mode: "endpoint",
    endpoint: "/reports/shareout",
    columns: ["Member", "Accumulated Savings", "Surplus Share", "Deductions", "Net Shareout", "Status"],
    supportsMember: true,
  },
};

const REPORT_GUIDE = {
  "cycle-summary": ["Cycle health", "Month-by-month savings, loans, charges, and status for transparent leadership review."],
  "member-statements": ["Member transparency", "Open each member's full financial position without giving approval permissions."],
  "monthly-pool": ["Pool movement", "Track contributions, issued loans, unborrowed money, and common-interest pool by month."],
  savings: ["Savings progress", "Compare principal savings, interest earned, and remaining cycle cap per member."],
  loans: ["Borrowing compliance", "Review cumulative borrowing, repayments, loan interest, and minimum-borrowing shortfalls."],
  "common-interest": ["Interest sharing", "Explain common-interest allocation from compliance status and assigned base."],
  declarations: ["Declaration visibility", "See submitted activity, timing, savings, loan requests, and repayments."],
  penalties: ["Penalty follow-up", "Monitor assessed, paid, outstanding, waived, or converted penalty balances."],
  "converted-penalties": ["Conversion audit", "Trace unpaid penalties that became loan balances and retained their origin."],
  "cycle-closing": ["Closing readiness", "Review finalized monthly outputs before cycle reporting and shareout."],
  "group-surplus": ["Surplus growth", "Track social fund, membership, penalties, and interest accumulation for equal sharing."],
  shareout: ["Member payout", "Preview accumulated savings, surplus share, deductions, and net shareout."],
};

export function reportsQuery({ report, cycleId = "", cycleMonthId = "", cycleMemberId = "", format = "" }) {
  const definition = REPORT_DEFINITIONS[report] || REPORT_DEFINITIONS["cycle-summary"];
  const params = new URLSearchParams();
  if (definition.mode === "center") params.set("report", report);
  if (cycleId) params.set("cycleId", cycleId);
  if (cycleMonthId && definition.supportsMonth) params.set("cycleMonthId", cycleMonthId);
  if (cycleMemberId && definition.supportsMember) params.set("cycleMemberId", cycleMemberId);
  if (format) params.set("format", format);
  const path = definition.mode === "center" ? "/reports/center" : definition.endpoint;
  return `${path}?${params.toString()}`;
}

export function reportTotals({ rows = [], totals = {} }) {
  const sum = (keys) => rows.reduce((total, row) => total + keys.reduce((inner, key) => inner + Number(row[key] || 0), 0), 0);
  return {
    savings: Number(totals.savings_principal || totals.principalDeposited || totals.savings || 0) || sum(["principal_deposited", "savings_principal", "total_savings_deposits"]),
    loans: Number(totals.loans_issued || totals.cumulativeBorrowed || totals.loansIssued || totals.groupSurplusShare || totals.closingBalance || 0) || sum(["cumulative_borrowed", "total_loans_issued", "group_surplus_share", "closing_balance"]),
    charges: Number(totals.common_interest || 0) + Number(totals.penalties || 0)
      || Number(totals.commonInterest || 0) + Number(totals.assessed || 0)
      || Number(totals.deductions || 0)
      || sum(["common_interest_pool", "calculated_charge", "final_charge", "amount_assessed", "total_common_interest_charged", "total_penalties_assessed", "total_deductions"]),
  };
}

export function formatReportValue(key, value) {
  if (value === null || value === undefined || value === "") return "-";
  if (/amount|total|interest|saving|loan|penalt|charge|borrow|paid|base|shortfall|principal|contribution|unborrowed/i.test(key)) return money(value);
  if (/date|_at/i.test(key)) return dateOnly(value);
  return titleCase(value);
}

export function buildReportRows(rows, report, onSelect, formatAmount = money) {
  if (report === "member-statements") {
    return rows.map((row) => [
      <><strong>{memberName(row)}</strong><br /><span className="muted">{row.member_code}</span></>,
      formatAmount(row.savings_principal),
      formatAmount(row.savings_interest),
      formatAmount(row.borrowed),
      formatAmount(row.loan_interest_assessed),
      formatAmount(row.common_interest),
      formatAmount(Number(row.penalties || 0) - Number(row.penalties_paid || 0)),
      <Button type="button" variant="secondary" size="sm" onClick={() => onSelect(row)}>View Details</Button>,
    ]);
  }
  if (report === "monthly-pool") {
    return rows.map((row) => [
      `Month ${row.month_number}`,
      <Badge text={titleCase(row.status)} />,
      formatAmount(row.total_pool_contributions),
      formatAmount(row.total_loans_issued),
      formatAmount(row.unborrowed_money),
      formatAmount(row.common_interest_pool),
      formatAmount(row.total_penalties_assessed),
    ]);
  }
  if (report === "savings") {
    return rows.map((row) => [
      <><strong>{memberName(row)}</strong><br /><span className="muted">{row.member_code}</span></>,
      formatAmount(row.principal_deposited),
      formatAmount(row.interest_earned),
      formatAmount(row.cap_remaining),
      <Button type="button" variant="secondary" size="sm" onClick={() => onSelect(row)}>View Details</Button>,
    ]);
  }
  if (report === "loans") {
    return rows.map((row) => [
      <><strong>{memberName(row)}</strong><br /><span className="muted">{row.member_code}</span></>,
      formatAmount(row.cumulative_borrowed),
      formatAmount(row.principal_repaid),
      formatAmount(row.interest_assessed),
      formatAmount(row.interest_repaid),
      formatAmount(row.borrowing_shortfall),
      <Button type="button" variant="secondary" size="sm" onClick={() => onSelect(row)}>View Details</Button>,
    ]);
  }
  if (report === "common-interest") {
    return rows.map((row) => [
      `Month ${row.month_number}`,
      <><strong>{memberName(row)}</strong><br /><span className="muted">{row.member_code}</span></>,
      <Badge text={titleCase(row.compliance_status)} />,
      formatAmount(row.cumulative_borrowed_amount),
      formatAmount(row.borrowing_shortfall),
      formatAmount(row.assigned_base),
      formatAmount(row.final_charge),
    ]);
  }
  if (report === "declarations") {
    return rows.map((row) => [
      <><strong>{memberName(row)}</strong><br /><span className="muted">{row.member_code}</span></>,
      <Badge text={row.status ? titleCase(row.status) : "Missed"} />,
      row.is_within_window === null || row.is_within_window === undefined ? "-" : row.is_within_window ? "Yes" : "No",
      row.submitted_at ? new Date(row.submitted_at).toLocaleString() : "-",
      formatAmount(row.savings_amount),
      formatAmount(row.loan_request_amount),
      formatAmount(Number(row.principal_repayment_amount || 0) + Number(row.loan_interest_repayment_amount || 0)),
    ]);
  }
  if (report === "penalties") {
    return rows.map((row) => [
      `Month ${row.month_number}`,
      <><strong>{memberName(row)}</strong><br /><span className="muted">{row.member_code}</span></>,
      row.penalty_type,
      formatAmount(row.amount_assessed),
      formatAmount(row.amount_paid),
      formatAmount(row.outstanding_amount),
      <Badge text={titleCase(row.status)} />,
    ]);
  }
  if (report === "converted-penalties") {
    return rows.map((row) => [
      `Month ${row.month_number}`,
      <><strong>{memberName(row)}</strong><br /><span className="muted">{row.member_code}</span></>,
      row.penalty_type,
      formatAmount(row.amount_assessed),
      formatAmount(row.converted_loan_amount),
      row.converted_loan_ledger_transaction_id ? String(row.converted_loan_ledger_transaction_id).slice(0, 8) : "-",
      <Badge text={titleCase(row.status)} />,
    ]);
  }
  if (report === "cycle-closing") {
    return rows.map((row) => [
      `Month ${row.month_number}`,
      <Badge text={titleCase(row.month_status)} />,
      <Badge text={titleCase(row.closing_status || "Not run")} />,
      formatAmount(row.total_savings_deposits),
      formatAmount(row.total_savings_interest),
      formatAmount(row.total_loans_issued),
      formatAmount(row.total_common_interest_charged),
      formatAmount(row.total_penalties_assessed),
    ]);
  }
  if (report === "group-surplus") {
    return rows.map((row) => [
      `Month ${row.month_number}`,
      formatAmount(row.opening_balance),
      formatAmount(row.social_fund_collected),
      formatAmount(row.membership_collected),
      formatAmount(row.penalties_collected),
      formatAmount(row.interest_earned),
      formatAmount(row.closing_balance),
    ]);
  }
  if (report === "shareout") {
    return rows.map((row) => [
      <><strong>{memberName(row)}</strong><br /><span className="muted">{row.member_code}</span></>,
      formatAmount(row.accumulated_savings),
      formatAmount(row.group_surplus_share),
      formatAmount(row.total_deductions),
      formatAmount(row.net_shareout),
      <Badge text={titleCase(row.status)} tone={row.status === "POSTED" ? "green" : "blue"} />,
    ]);
  }
  return rows.map((row) => [
    `Month ${row.month_number}`,
    <Badge text={titleCase(row.status)} />,
    formatAmount(row.total_savings_deposits),
    formatAmount(row.total_loans_issued),
    formatAmount(row.common_interest_pool),
    formatAmount(row.total_penalties_assessed),
  ]);
}

// Preserve the previous export convention independently of dashboard formatting.
const exportNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const exportAmount = value => "K" + exportNumber.format(Number(value || 0));

export function rawReportRows(rows, report) {
  return buildReportRows(rows, report, () => {}, exportAmount).map((row) => row.filter((_, index) => REPORT_DEFINITIONS[report].columns[index] !== "Action").map((cell) => {
    if (typeof cell === "string" || typeof cell === "number") return cell;
    if (React.isValidElement(cell)) return "";
    return String(cell ?? "");
  }));
}

function downloadCsv(filename, headers, rows) {
  const csv = buildCsv([headers, ...rows]);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function openPrintableReport({ title, subtitle, metrics, columns, rows }) {
  const printable = window.open("", "_blank", "width=1100,height=800");
  if (!printable) return;
  const safeTitle = escapeHtml(title);
  const safeSubtitle = escapeHtml(subtitle);
  printable.document.write(`
    <html>
      <head>
        <title>${safeTitle}</title>
        <style>
          body{font-family:Inter,Arial,sans-serif;margin:32px;color:#1F2933}
          h1{margin:0 0 4px} p{margin:0 0 22px;color:#1F2933}
          .metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:20px}
          .metric{border:1px solid #E6E8EB;border-radius:8px;padding:10px}
          .metric span{display:block;color:#1F2933;font-size:12px}.metric strong{font-size:18px}
          table{width:100%;border-collapse:collapse;font-size:12px} th,td{border:1px solid #E6E8EB;padding:8px;text-align:left} th{background:#E6E8EB}
        </style>
      </head>
      <body>
        <h1>${safeTitle}</h1>
        <p>${safeSubtitle}</p>
        <section class="metrics">${metrics.map((metric) => `<div class="metric"><span>${escapeHtml(metric.label)}</span><strong>${escapeHtml(metric.value)}</strong></div>`).join("")}</section>
        <table><thead><tr>${columns.map((column) => `<th>${escapeHtml(column)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>
        <script>window.print()</script>
      </body>
    </html>
  `);
  printable.document.close();
}

function DetailValue({ label, value }) {
  return (
    <div className="grid gap-1 rounded-app border border-mist bg-cream p-3">
      <strong className="text-xs font-black uppercase text-charcoal/70">{label}</strong>
      <span className="break-words text-sm font-extrabold text-charcoal">{value}</span>
    </div>
  );
}

function ReportsHero({ definition, data, totals, rows, eyebrow = "Reports Center", note = "" }) {
  return (
    <section className="reports-hero mb-4 grid gap-4 rounded-mobile bg-gradient-to-br from-forest via-emerald to-forest p-5 text-cream shadow-lift md:grid-cols-[minmax(0,1fr)_auto]" aria-label="Reports center overview">
      <div>
        <span className="text-xs font-black uppercase text-cream">{eyebrow}</span>
        <h2 className="my-1 text-[25px] font-extrabold leading-tight text-cream">{definition.label}</h2>
        <p className="m-0 text-sm font-extrabold text-cream/85">{data?.cycle?.name || "Visionaries Village Banking"}{data?.cycleMonth ? ` · Month ${data.cycleMonth.month_number}` : " · cycle-wide view"}</p>
        {note ? <p className="reports-hero-note mt-2 text-[13px] font-extrabold text-cream/85">{note}</p> : null}
      </div>
      <div className="reports-hero-stat grid min-w-40 content-center gap-1 rounded-mobile border border-cream/20 bg-white/10 p-3 backdrop-blur">
        <span className="text-xs font-black uppercase text-cream">Rows</span>
        <strong className="break-words text-[24px] font-extrabold text-cream">{rows.length}</strong>
        <small className="text-xs font-extrabold text-cream/85">{money(totals.savings)} savings</small>
      </div>
    </section>
  );
}

function ReportsGuide({ report, definition }) {
  const [title, detail] = REPORT_GUIDE[report] || ["Report guidance", "Use filters and exports to review financial activity with full transparency."];
  const chips = [
    definition.supportsMonth ? "Month filter" : "Cycle-wide",
    definition.supportsMember ? "Member filter" : "All members",
    "PDF + CSV",
  ];

  return (
    <section className="reports-guide mb-4 grid items-center gap-3 rounded-mobile border border-mist border-l-[5px] border-l-gold bg-cream p-3.5 shadow-soft md:grid-cols-[minmax(0,1fr)_auto]" aria-label="Report guidance">
      <div>
        <span className="text-xs font-black uppercase text-emerald">{title}</span>
        <strong className="mt-1 block text-lg font-extrabold text-charcoal">{definition.label}</strong>
        <p className="m-0 mt-1 text-sm font-bold leading-snug text-charcoal/80">{detail}</p>
      </div>
      <div className="reports-guide-chips flex flex-wrap justify-end gap-2">
        {chips.map((chip) => <Badge key={chip} text={chip} tone="blue" />)}
      </div>
    </section>
  );
}

function ReportCards({ rows, report, definition, onSelect }) {
  if (!rows.length) return null;
  const columns = definition.columns.filter((column) => column !== "Action");
  return (
    <div className="reports-mobile-cards grid gap-3" aria-label="Mobile report rows">
      {rows.map((row, index) => {
        const title = row.first_name || row.last_name ? memberName(row) : row.month_number ? `Month ${row.month_number}` : definition.label;
        const subtitle = row.member_code || row.status || row.month_status || row.penalty_type || row.compliance_status || dataLabel(row);
        const values = columns.slice(1, 5).map((column) => {
          const key = columnKeyForReport(column, report);
          return { column, value: formatReportValue(key, row[key]) };
        });
        return (
          <article key={row.id || row.cycle_member_id || row.cycle_month_id || `${report}-${index}`} className="reports-card grid gap-3 rounded-mobile border border-mist bg-cream p-3 shadow-soft">
            <div className="reports-card-head grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
              <div className="reports-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(row)}</div>
              <div>
                <strong className="block break-words text-sm font-extrabold text-charcoal">{title}</strong>
                <span className="block break-words text-xs font-extrabold text-charcoal/70">{titleCase(subtitle)}</span>
              </div>
              <Badge text={definition.label} tone="blue" />
            </div>
            <div className="reports-card-values grid grid-cols-2 gap-2.5">
              {values.map(({ column, value }) => (
                <div key={column} className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">{column}</span><strong className="break-words text-base font-extrabold text-charcoal">{value}</strong></div>
              ))}
            </div>
            {definition.columns.includes("Action") ? (
              <Button type="button" variant="secondary" size="sm" onClick={() => onSelect(row)}>View Details</Button>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}

function ReportDetail({ selectedRow, definition, onClose }) {
  if (!selectedRow) return null;
  return (
    <section className="reports-detail grid gap-3.5">
      <div className="reports-detail-hero mb-0 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3">
        <div className="reports-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(selectedRow)}</div>
        <div>
          <span className="text-xs font-black uppercase text-emerald">Report Detail</span>
          <h2 className="my-0.5 text-xl font-extrabold text-charcoal">{memberName(selectedRow)}</h2>
          <p className="m-0 text-sm font-extrabold text-charcoal/75">{definition.label}</p>
        </div>
        <Badge text={definition.label} tone="blue" />
      </div>
      <div className="detail-grid reports-detail-grid grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {Object.entries(selectedRow)
          .filter(([key]) => !["id", "cycle_id", "cycle_month_id", "cycle_member_id", "member_id"].includes(key))
          .slice(0, 16)
          .map(([key, value]) => <DetailValue key={key} label={titleCase(key)} value={formatReportValue(key, value)} />)}
      </div>
      <div className="button-row flex flex-wrap items-center gap-2.5">
        <Button type="button" variant="secondary" onClick={onClose}>Close Detail</Button>
      </div>
    </section>
  );
}

function dataLabel(row) {
  return row.closing_status || row.transaction_type || row.penalty_type || "Report row";
}

function columnKeyForReport(column, report) {
  const keyMap = {
    "cycle-summary": {
      Month: "month_number",
      Status: "status",
      Savings: "total_savings_deposits",
      Loans: "total_loans_issued",
      "Common Interest": "common_interest_pool",
      Penalties: "total_penalties_assessed",
    },
    "member-statements": {
      Member: "member_code",
      Savings: "savings_principal",
      "Savings Interest": "savings_interest",
      Borrowed: "borrowed",
      "Loan Interest": "loan_interest_assessed",
      "Common Interest": "common_interest",
      Penalties: "penalties",
    },
    "monthly-pool": {
      Month: "month_number",
      Status: "status",
      Contributions: "total_pool_contributions",
      "Loans Issued": "total_loans_issued",
      Unborrowed: "unborrowed_money",
      "CI Pool": "common_interest_pool",
      Penalties: "total_penalties_assessed",
    },
    savings: {
      Member: "member_code",
      Principal: "principal_deposited",
      Interest: "interest_earned",
      "Cap Remaining": "cap_remaining",
    },
    loans: {
      Member: "member_code",
      Borrowed: "cumulative_borrowed",
      "Principal Repaid": "principal_repaid",
      Interest: "interest_assessed",
      "Interest Repaid": "interest_repaid",
      Shortfall: "borrowing_shortfall",
    },
    "common-interest": {
      Month: "month_number",
      Member: "member_code",
      Compliance: "compliance_status",
      Borrowed: "cumulative_borrowed_amount",
      Shortfall: "borrowing_shortfall",
      "Assigned Base": "assigned_base",
      Charge: "final_charge",
    },
    declarations: {
      Member: "member_code",
      Status: "status",
      "Within Window": "is_within_window",
      Submitted: "submitted_at",
      Savings: "savings_amount",
      "Loan Request": "loan_request_amount",
      Repayments: "principal_repayment_amount",
    },
    penalties: {
      Month: "month_number",
      Member: "member_code",
      Type: "penalty_type",
      Assessed: "amount_assessed",
      Paid: "amount_paid",
      Outstanding: "outstanding_amount",
      Status: "status",
    },
    "converted-penalties": {
      Month: "month_number",
      Member: "member_code",
      Type: "penalty_type",
      Assessed: "amount_assessed",
      "Loan Amount": "converted_loan_amount",
      Ledger: "converted_loan_ledger_transaction_id",
      Status: "status",
    },
    "cycle-closing": {
      Month: "month_number",
      "Month Status": "month_status",
      Closing: "closing_status",
      Savings: "total_savings_deposits",
      "Savings Interest": "total_savings_interest",
      Loans: "total_loans_issued",
      "Common Interest": "total_common_interest_charged",
      Penalties: "total_penalties_assessed",
    },
    "group-surplus": {
      Month: "month_number",
      Opening: "opening_balance",
      "Social Fund": "social_fund_collected",
      Membership: "membership_collected",
      Penalties: "penalties_collected",
      Interest: "interest_earned",
      Closing: "closing_balance",
    },
    shareout: {
      Member: "member_code",
      "Accumulated Savings": "accumulated_savings",
      "Surplus Share": "group_surplus_share",
      Deductions: "total_deductions",
      "Net Shareout": "net_shareout",
      Status: "status",
    },
  };
  return keyMap[report]?.[column] || column.toLowerCase().replaceAll(" ", "_");
}

export function ReportsPage({
  reportsApi = api,
  initialData = null,
  initialCycles = undefined,
  initialCycleDetail = null,
  title = "Reports Center",
  heroEyebrow = "Reports Center",
  readOnlyNote = "",
  requestedReport = "",
}) {
  const workspace = usePeriod(initialCycles, initialCycleDetail, initialData);
  const { cycleId, cycleMonthId, report: remembered, cycle, month } = workspace;
  const [report, setReport] = useState(remembered?.current || initialData?.report || (REPORT_DEFINITIONS[requestedReport] ? requestedReport : "cycle-summary"));
  const [selectedMember, setSelectedMember] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState(initialData);
  const [selectedRow, setSelectedRow] = useState(null);
  const [loading, setLoading] = useState(initialData === null);
  const [error, setError] = useState("");

  const requestNumber = React.useRef(0);
  async function loadReport(nextReport = report) {
    const request = ++requestNumber.current;
    setLoading(true);
    setError("");
    try {
      const response = await reportsApi(reportsQuery({
        report: nextReport,
        cycleId,
        cycleMonthId,
        cycleMemberId: selectedMember,
      }));
      if (request !== requestNumber.current) return;
      const payload = response.data || {};
      setPage(1);
      setData(payload);
      setSelectedRow(null);
    } catch (err) {
      if (request !== requestNumber.current) return;
      setData(null);
      setError(err.message || "Report could not run.");
    } finally {
      if (request === requestNumber.current) setLoading(false);
    }
  }

  function changeReport(value) {
    if (remembered) remembered.current = value;
    setReport(value);
    if (!REPORT_DEFINITIONS[value].supportsMember) setSelectedMember("");
    setSelectedRow(null);

  }

  function exportCsv() {
    const definition = REPORT_DEFINITIONS[report];
    const headers = definition.columns.filter((column) => column !== "Action");
    downloadCsv(`village-bank-${report}.csv`, headers, rawReportRows(data?.rows || [], report));
  }

  function downloadPdf() {
    const definition = REPORT_DEFINITIONS[report];
    const rows = data?.rows || [];
    const totals = reportTotals({ rows, totals: data?.totals || {} });
    openPrintableReport({
      title: definition.label,
      subtitle: `${data?.cycle?.name || "Visionaries Village Banking"}${data?.cycleMonth ? ` - Month ${data.cycleMonth.month_number}` : ""}`,
      metrics: [
        { label: "Rows", value: rows.length },
        { label: "Savings", value: money(totals.savings) },
        { label: "Loans", value: money(totals.loans) },
        { label: "Charges", value: money(totals.charges) },
      ],
      columns: definition.columns.filter((column) => column !== "Action"),
      rows: rawReportRows(rows, report),
    });
  }

  useEffect(() => {
    if (initialData === null) loadReport();
  }, [report, cycleId, cycleMonthId, selectedMember]);

  const previousRequest = React.useRef(requestedReport);
  useEffect(() => {
    if (previousRequest.current === requestedReport) return;
    previousRequest.current = requestedReport;
    if (!requestedReport || !REPORT_DEFINITIONS[requestedReport] || requestedReport === report) return;
    if (remembered) remembered.current = requestedReport;
    setReport(requestedReport);
    if (!REPORT_DEFINITIONS[requestedReport].supportsMember) setSelectedMember("");
    setSelectedRow(null);

  }, [requestedReport]);

  const rows = data?.rows || [];
  const members = data?.members || [];
  const definition = REPORT_DEFINITIONS[report];
  const totals = reportTotals({ rows, totals: data?.totals || {} });
  const pageRows = rows.slice((page-1)*50, page*50);
  const reportRows = buildReportRows(pageRows, report, setSelectedRow);

  return (
    <Page
      title={title}
      className="reports-page grid gap-0"
      actions={(
        <>
          <Button type="button" icon={RefreshCw} onClick={() => loadReport()} loading={loading}>Run Report</Button>
          <Button type="button" variant="secondary" icon={Printer} onClick={downloadPdf}>Download PDF</Button>
          <Button type="button" variant="secondary" icon={Download} onClick={exportCsv}>Export CSV</Button>
        </>
      )}
    >
      {error ? <Alert tone="danger" title="Report failed">{error}</Alert> : null}

      <ReportsHero definition={definition} data={data} totals={totals} rows={rows} eyebrow={heroEyebrow} note={readOnlyNote} />
      <ReportsGuide report={report} definition={definition} />

      <div className="admin-mobile-action-row reports-mobile-actions-row mobile-only flex gap-2" aria-label="Reports quick actions">
        <Button type="button" icon={RefreshCw} onClick={() => loadReport()} loading={loading}>Run Report</Button>
        <Button type="button" variant="secondary" icon={Printer} onClick={downloadPdf}>PDF</Button>
        <Button type="button" variant="secondary" icon={Download} onClick={exportCsv}>CSV</Button>
      </div>

      <div className="reports-workspace">
        <aside className="reports-workspace-nav" aria-label="Report center navigation">
          <span className="workspace-nav-label">Report center</span>
          <Tabs
            active={report}
            onChange={changeReport}
            label="Report tabs"
            tabs={Object.entries(REPORT_DEFINITIONS).map(([id, item]) => ({ id, label: item.label }))}
          />
        </aside>

        <div className="reports-workspace-main">
      <PeriodSummary cycle={cycle} month={definition.supportsMonth ? month || data?.cycleMonth : null} scope={definition.supportsMonth ? "Report context month" : "Full cycle"} />
      <section className="panel reports-filters mb-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
        <div className="form-grid three grid gap-3 md:grid-cols-3">
          <PeriodFields period={workspace} report={definition} />
          <Select
            label="Member"
            value={selectedMember}
            onChange={setSelectedMember}
            placeholder={definition.supportsMember ? "All members" : "Not required"}
            disabled={!definition.supportsMember}
            options={members.map((member) => ({ value: member.cycle_member_id, label: `${member.first_name} ${member.last_name}` }))}
          />
        </div>
          </section>

          <div className="metrics reports-metrics grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Card title="Report Rows" value={rows.length} note={definition.label} icon={FileBarChart} />
            <Card title="Savings" value={money(totals.savings)} note="Principal or monthly total" icon={PiggyBank} />
            <Card title="Loans" value={money(totals.loans)} note="Issued or borrowed" tone="blue" icon={Banknote} />
            <Card title="Charges" value={money(totals.charges)} note="Common interest + penalties" tone="amber" icon={Scale} />
          </div>

          <Modal
            open={Boolean(selectedRow)}
            title="Report Details"
            periodLabel={periodCaption(cycle, definition.supportsMonth ? month || data?.cycleMonth : null, definition.supportsMonth ? "Report context month" : "Full cycle")}
            size="lg"
            onClose={() => setSelectedRow(null)}
          >
            {selectedRow ? (
              <div className="reports-detail-modal pr-0.5">
                <ReportDetail selectedRow={selectedRow} definition={definition} onClose={() => setSelectedRow(null)} />
              </div>
            ) : null}
          </Modal>

          <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
            <div className="panel-head mb-3 flex items-center justify-between gap-3">
              <h2 className="m-0 text-lg font-extrabold text-charcoal">{definition.label}</h2>
              <Badge text={data?.cycle?.name || "Cycle context"} tone="blue" />
            </div>
            {loading ? <Skeleton lines={8} /> : rows.length ? (
              <>
                {rows.length > 50 && <Pagination page={page} totalPages={Math.ceil(rows.length / 50)} onPageChange={setPage} />}
                <ReportCards rows={pageRows} report={report} definition={definition} onSelect={setSelectedRow} />
                <div className="reports-desktop-table">
                  <DataTable columns={definition.columns} rows={reportRows} empty="No report rows found." />
                </div>
              </>
            ) : (
              <EmptyState title="No report rows" message="Run another report, change filters, or post financial transactions first." />
            )}
          </section>
        </div>
      </div>
    </Page>
  );
}
