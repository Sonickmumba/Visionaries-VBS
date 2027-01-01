import { penaltyBreakdown } from "../../utils/penaltyDisplay.js";
import { useNotificationReady } from "../../contexts/NotificationDestination.jsx";
import { PoolFunds } from "../../components/PoolFunds.jsx";
import { schedules, scheduleFooter, reportGroups } from "./reportSchedules.js";
import { MoneyDisplay } from "../../components/ui/FinancialReview.jsx";
import { combinedDisplayAmount, exactMoney, hasAmount, isMoneyText, money } from "../../utils/money.js";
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
  SearchableSelect,
  Input,
  Skeleton,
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
  ...schedules,
  "cycle-summary": {
    label: "Cycle Summary",
    mode: "center",
    columns: ["Month", "Status", "Savings", "Loans", "Common Interest", "Penalties Assessed"],
  },
  "member-statements": {
    label: "Member Statements",
    mode: "center",
    columns: ["Member", "Savings", "Savings Interest", "Borrowed", "Loan Interest", "Common Interest", "Penalties Due", "Action"],
    supportsMember: true,
  },
  "monthly-pool": {
    label: "Monthly Pool",
    mode: "center",
    columns: ["Month", "Status", "Source", "Gross Contributions", "Less Expenses", "Net Pool Funds", "Loans to Date", "Unborrowed", "CI Pool", "Loans Issued (Month)", "Penalties Assessed"],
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
    columns: ["Month", "Member", "Type", "Opening due", "Assessed", "Paid", "Waived", "Converted", "Outstanding", "Status"],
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
    columns: ["Month", "Month Status", "Closing", "Savings", "Savings Interest", "Loans", "Common Interest", "Penalties Assessed"],
    supportsMonth: true,
  },
  "group-surplus": {
    label: "Group Surplus",
    mode: "endpoint",
    endpoint: "/reports/group-surplus",
    columns: ["Month", "Opening", "Social Fund", "Membership", "Penalties Assessed", "Penalties Collected", "Waived", "Included in Surplus", "Less Expenses", "Interest", "Closing"],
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
  "loan-schedule": ["Saved month-end balances", "Common interest and penalties show payments. New loans include top-ups and converted penalties. Expenses are separate."],
  "savings-schedule": ["Saved month-end balances", "Review posted amounts here. Details and exports include stored exact amounts where available."],
  "cycle-summary": ["Cycle health", "Month-by-month savings, loans, charges, and status for transparent leadership review."],
  "member-statements": ["Member transparency", "Open each member's full financial position without giving approval permissions."],
  "monthly-pool": ["Pool movement", "Gross contributions less posted expenses give net pool funds. Subtract loans to date to find unborrowed money, with a minimum of zero. Common interest and penalties are monthly. A dash indicates unavailable figures."],
  savings: ["Savings progress", "Compare principal savings, interest earned, and remaining cycle cap per member."],
  loans: ["Borrowing compliance", "Review cumulative borrowing, repayments, loan interest, and minimum-borrowing shortfalls."],
  "common-interest": ["Interest sharing", "Explain common-interest allocation from compliance status and assigned base."],
  declarations: ["Declaration visibility", "See submitted activity, timing, savings, loan requests, and repayments."],
  penalties: ["Penalty follow-up", "Month identifies the assessment. For a selected period, opening due is carried in and paid shows receipts in that period."],
  "converted-penalties": ["Conversion audit", "Trace unpaid penalties that became loan balances and retained their origin."],
  "cycle-closing": ["Closing readiness", "Review finalized monthly outputs before cycle reporting and shareout."],
  "group-surplus": ["Surplus growth", "Valid assessments earn interest from the assessment month. Waived balances and reversals are excluded. Collections are shown separately. Posted cycles retain their saved basis."],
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
  // Respect an explicit zero. Never label an absent or partial column as a total.
  function summary(groups, fields) {
    for (const group of groups) {
      const keys = group.filter(key => Object.hasOwn(totals, key));
      if (keys.length) return keys.every(key => hasAmount(totals[key]))
        ? keys.reduce((sum, key) => sum + Number(totals[key]), 0) : null;
    }
    const keys = fields.filter(key => rows.some(row => Object.hasOwn(row, key)));
    if (!keys.length || !rows.every(row => keys.every(key => hasAmount(row[key])))) return null;
    return rows.reduce((sum, row) => sum + keys.reduce((v, key) => v + Number(row[key]), 0), 0);
  }
  return {
    savings: summary([["savings_principal"], ["principalDeposited"], ["savings"]],
      ["principal_deposited", "savings_principal", "total_savings_deposits", "savings_deposit", "savings_amount"]),
    loans: summary([["loans_issued"], ["cumulativeBorrowed"], ["loansIssued"]],
      ["cumulative_borrowed", "total_loans_issued", "issued", "borrowed"]),
    charges: summary([["common_interest", "penalties"], ["commonInterest", "assessed"], ["deductions"]],
      [rows.some(row => Object.hasOwn(row, "total_common_interest_charged")) ? "total_common_interest_charged" : "common_interest_pool", "final_charge", "amount_assessed", "total_penalties_assessed", "total_deductions"]),
  };
}

export function formatReportValue(key, value, formatAmount = money) {
  if (value === null || value === undefined || value === "") return "—";
  if (/_id$|_status$|_type$|_code$/.test(key)) return String(value);
  if (/amount|expenses|net_pool_funds|cap_remaining|balance|deduction|surplus|shareout|collected|total|interest|saving|loan|penalt|charge|borrow|paid|base|shortfall|principal|contribution|unborrowed/i.test(key)) return formatAmount(value);
  if (/date|_at/i.test(key)) return dateOnly(value);
  return titleCase(value);
}

export function buildReportRows(rows, report, onSelect, formatAmount = money) {
  if (schedules[report]) return rows.map(row => schedules[report].columns.map(column => {
    const value = reportValue(row, report, column);
    if (column === "Date") return dateOnly(value);
    return ["Member", "Category", "Status"].includes(column) ? value : formatAmount(value);
  }));
  if (report === "member-statements") {
    return rows.map((row) => [
      <><strong>{memberName(row)}</strong><br /><span className="muted">{row.member_code}</span></>,
      formatAmount(row.savings_principal),
      formatAmount(row.savings_interest),
      formatAmount(row.borrowed),
      formatAmount(row.loan_interest_assessed),
      formatAmount(row.common_interest),
      formatAmount(reportValue(row, report, "Penalties Due")),
      <Button type="button" variant="secondary" size="sm" onClick={() => onSelect(row)}>View Details</Button>,
    ]);
  }
  if (report === "monthly-pool") {
    return rows.map((row) => [
      `Month ${row.month_number}`,
      <Badge text={titleCase(row.status)} />,
      titleCase(row.source || "Unavailable"),
      formatAmount(row.total_pool_contributions),
      formatAmount(row.net_posted_expenses),
      formatAmount(row.net_pool_funds),
      formatAmount(row.cumulative_loans_issued),
      formatAmount(row.unborrowed_money),
      formatAmount(row.common_interest_pool),
      formatAmount(row.total_loans_issued),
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
      formatAmount(reportValue(row, report, "Repayments")),
    ]);
  }
  if (report === "penalties") {
    return rows.map((row) => [
      `Month ${row.month_number}`,
      <><strong>{memberName(row)}</strong><br /><span className="muted">{row.member_code}</span></>,
      row.penalty_type,
      formatAmount(row.opening_due ?? 0),
      formatAmount(row.amount_assessed),
      formatAmount(row.amount_paid),
      formatAmount(row.waived_amount),
      formatAmount(row.converted_amount),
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
      formatAmount(row.penalties_assessed ?? row.penalties_collected),
      formatAmount(row.penalties_paid),
      formatAmount(row.penalties_waived),
      formatAmount(row.penalty_basis),
      formatAmount(row.net_posted_expenses),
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

function reportValue(row, report, column) {
  if (column === "Member") return [memberName(row), row.member_code].filter(Boolean).join(" · ");
  if (report === "member-statements" && column === "Penalties Due") {
    return row.penalties_outstanding ?? combinedDisplayAmount(row.penalties, row.penalties_paid, true);
  }
  if (report === "declarations" && column === "Repayments") {
    const { principal_repayment_amount: principal, loan_interest_repayment_amount: interest } = row;
    return combinedDisplayAmount(principal, interest);
  }
  return row[columnKeyForReport(column, report)];
}

// Export raw fields directly. JSX, shortened references and rounded displays stay in the UI.
export function rawReportRows(rows, report) {
  const columns = exportColumns(report);
  return rows.map(row => columns.map(column => reportValue(row, report, column) ?? ""));
}

function exportColumns(report) {
  return [...REPORT_DEFINITIONS[report].columns.filter(name => name !== "Action"), ...Object.keys(schedules[report]?.extra || {})];
}

function downloadCsv(filename, headers, rows) {
  const csv = buildCsv([headers, ...rows]);
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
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
          @page{size:landscape;margin:8mm}
          table{width:100%;border-collapse:collapse;font-size:10px;table-layout:fixed;overflow-wrap:anywhere}
          tr{break-inside:avoid} th,td{border:1px solid #E6E8EB;padding:3px;text-align:left} th{background:#E6E8EB}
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
        <p className="m-0 text-sm font-extrabold text-cream/85">{data?.cycle?.name || "Visionaries Village Banking"}{definition.supportsMonth && data?.cycleMonth ? ` · Month ${data.cycleMonth.month_number}` : " · cycle-wide view"}</p>
        {note ? <p className="reports-hero-note mt-2 text-[13px] font-extrabold text-cream/85">{note}</p> : null}
      </div>
      <div className="reports-hero-stat grid min-w-40 content-center gap-1 rounded-mobile border border-cream/20 bg-white/10 p-3 backdrop-blur">
        <span className="text-xs font-black uppercase text-cream">Rows</span>
        <strong className="break-words text-[24px] font-extrabold text-cream">{rows.length}</strong>
        <small className="text-xs font-extrabold text-cream/85">{totals.savings == null ? "Matching records" : money(totals.savings) + " savings"}</small>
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

function ReportCards({ rows, report, definition, onSelect, cells }) {
  if (!rows.length) return null;
  const columns = definition.columns.filter((column) => column !== "Action");
  return (
    <div className="reports-mobile-cards grid gap-3" aria-label="Mobile report rows">
      {rows.map((row, index) => {
        const title = row.first_name || row.last_name ? memberName(row) : row.month_number ? `Month ${row.month_number}` : definition.label;
        const subtitle = row.member_code || row.status || row.month_status || row.penalty_type || row.compliance_status || dataLabel(row);
        const values = columns.map((column, i) => ({ column, value: cells[index][i] }))
          .filter(item => item.column !== "Member");
        const primary = report === "monthly-pool"
          ? values.find(item => item.column === "Net Pool Funds")
          : values.find(item => isMoneyText(item.value));
        return (
          <article key={`${report}-${row.id || row.cycle_member_id || "row"}-${row.cycle_month_id || index}`} className="reports-card grid gap-3 rounded-mobile border border-mist bg-cream p-3 shadow-soft">
            <div className="reports-card-head grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
              <div className="reports-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(row)}</div>
              <div>
                <strong className="block break-words text-sm font-extrabold text-charcoal">{title}</strong>
                <span className="block break-words text-xs font-extrabold text-charcoal/70">{titleCase(subtitle)}</span>
              </div>
              <Badge text={definition.label} tone="blue" />
            </div>
            {primary && <strong>{primary.column} · {primary.value}</strong>}
            <details><summary>Compare amounts</summary><div className="reports-card-values grid grid-cols-2 gap-2.5">
              {values.map(({ column, value }) => (
                <div key={column} className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">{column}</span><strong className="break-words text-base font-extrabold text-charcoal">{value}</strong></div>
              ))}
            </div>
            </details>
            <Button type="button" variant="secondary" size="sm" onClick={() => onSelect(row)}>View Details</Button>
          </article>
        );
      })}
    </div>
  );
}

function ReportDetail({ selectedRow, definition, definitionKey, onClose }) {
  if (!selectedRow) return null;
  return (
    <section className="reports-detail grid gap-3.5">
      <div className="reports-detail-hero mb-0 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3">
        <div className="reports-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(selectedRow)}</div>
        <div>
          <span className="text-xs font-black uppercase text-emerald">Report Detail</span>
          <h2 className="my-0.5 text-xl font-extrabold text-charcoal">{definitionKey === "monthly-pool" ? "Month " + selectedRow.month_number : memberName(selectedRow)}</h2>
          <p className="m-0 text-sm font-extrabold text-charcoal/75">{definition.label}</p>
        </div>
        <Badge text={definition.label} tone="blue" />
      </div>
      <div className="detail-grid reports-detail-grid grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {exportColumns(definitionKey).map(column =>
          <DetailValue key={column} label={column} value={formatReportValue(columnKeyForReport(column, definitionKey), reportValue(selectedRow, definitionKey, column), exactMoney)} />)}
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

const keyMap = {
    "cycle-summary": {
      Month: "month_number",
      Status: "status",
      Savings: "total_savings_deposits",
      Loans: "total_loans_issued",
      "Common Interest": "common_interest_pool",
      "Penalties Assessed": "total_penalties_assessed",
    },
    "member-statements": {
      Member: "member_code",
      Savings: "savings_principal",
      "Savings Interest": "savings_interest",
      Borrowed: "borrowed",
      "Loan Interest": "loan_interest_assessed",
      "Common Interest": "common_interest",
      "Penalties Due": "penalties_outstanding",
    },
    "monthly-pool": {
      Month: "month_number",
      Status: "status",
      Source: "source",
      "Gross Contributions": "total_pool_contributions",
      "Less Expenses": "net_posted_expenses",
      "Net Pool Funds": "net_pool_funds",
      "Loans to Date": "cumulative_loans_issued",
      "Loans Issued (Month)": "total_loans_issued",
      Unborrowed: "unborrowed_money",
      "CI Pool": "common_interest_pool",
      "Penalties Assessed": "total_penalties_assessed",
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
      "Opening due": "opening_due",
      Assessed: "amount_assessed",
      Paid: "amount_paid",
      Waived: "waived_amount",
      Converted: "converted_amount",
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
      "Penalties Assessed": "total_penalties_assessed",
    },
    "group-surplus": {
      Month: "month_number",
      Opening: "opening_balance",
      "Social Fund": "social_fund_collected",
      Membership: "membership_collected",
      "Penalties Assessed": "penalties_assessed",
      "Penalties Collected": "penalties_paid",
      Waived: "penalties_waived",
      "Included in Surplus": "penalty_basis",
      "Less Expenses": "net_posted_expenses",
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
function columnKeyForReport(column, report) {
  return schedules[report]?.fields[column] || schedules[report]?.extra[column] || keyMap[report]?.[column] || column.toLowerCase().replaceAll(" ", "_");
}

const compareText = new Intl.Collator("en", {numeric:true, sensitivity:"base"});

// Older notifications explicitly store null when a member has no code.
// Leave the authorised report unfiltered if there is no usable search term.
function reportSearch(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function matchReportRows(rows, report, query, sort) {
  const term = reportSearch(query).toLowerCase();
  const matches = term ? rows.filter(row => [row.first_name, row.last_name, row.member_code,
    row.category_name, row.source, row.closing_status, row.status, row.month_status, row.compliance_status, row.penalty_type, row.month_number && "Month " + row.month_number]
    .join(" ").toLowerCase().includes(term)) : rows;
  if (!sort) return matches;
  const [direction, column] = sort.split(":");
  const sign = direction === "asc" ? 1 : -1;
  return matches.map(row => ({ row, value:reportValue(row, report, column) })).sort((a,b) => {
    if (["Member", "Category", "Date", "Source"].includes(column)) return sign * compareText.compare(a.value,b.value);
    if (!hasAmount(a.value) || !hasAmount(b.value)) return Number(hasAmount(b.value)) - Number(hasAmount(a.value));
    return sign * (Number(a.value) - Number(b.value));
  }).map(item => item.row);
}

function ReportSchedule({ rows: matches, report, onSelect, selected, query, setQuery, sort, setSort, footer }) {
  const definition = REPORT_DEFINITIONS[report];
  const [page, setPage] = useState(1);
  const [compact, setCompact] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(max-width: 767px)")?.matches);
  const [compare, setCompare] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 767px)");
    const change = event => setCompact(event.matches);
    media?.addEventListener("change", change);
    return () => media?.removeEventListener("change", change);
  }, []);

  const start = (page - 1) * 50;
  const visible = matches.slice(start, start + 50);
  const cells = buildReportRows(visible, report, onSelect);
  const hasAction = definition.columns.includes("Action");
  const tableColumns = hasAction ? definition.columns : [...definition.columns, "Action"];
  const options = definition.columns.filter(column =>
    !["Action", "Status", "Month Status", "Submitted", "Within Window", "Ledger", "Compliance", "Type"].includes(column)
    && columnKeyForReport(column, report) !== "closing_status")
    .flatMap(column => ["asc", "desc"].map(order => ({
      label: column + (order === "asc" ? " ↑" : " ↓"), value: order + ":" + column,
    })));
  return <>
    <div className="schedule-tools">
      <Input type="search" label="Search report" placeholder="Name, code, month or status" value={query}
        onChange={value => { setPage(1); setQuery(value); }} />
      <Select label="Sort report" placeholder="Original order" options={options} value={sort}
        onChange={value => { setPage(1); setSort(value); }} />
      {compact && <Button type="button" variant="secondary" onClick={() => setCompare(!compare)}>
        {compare ? "Show cards" : "Compare in table"}
      </Button>}
    </div>
    <p role="status">{matches.length ? (start + 1) + "–" + (start + visible.length) : "0"} of {matches.length} matching records · Totals and exports cover all {matches.length} report rows.</p>
    {matches.length > 50 && <Pagination page={page} totalPages={Math.ceil(matches.length / 50)} onPageChange={setPage} />}
    {!matches.length ? <EmptyState title="No matching records" message="Try another name, month or status." />
      : compact && !compare ? <ReportCards rows={visible} cells={cells} report={report} definition={definition} onSelect={onSelect} />
      : <DataTable compare striped caption={definition.label} columns={tableColumns}
          selectedIndex={visible.indexOf(selected)} rows={hasAction ? cells : cells.map((cellsForRow, index) => [
            ...cellsForRow, <Button type="button" variant="secondary" size="sm" onClick={() => onSelect(visible[index])}>View Details</Button>,
          ])} />}
    {footer.length > 0 && <section className="mt-4 rounded-app bg-cream p-3">
      <h3>Totals for all matching records</h3>
      <div className="grid gap-3 md:grid-cols-3">{exportColumns(report).map((label, index) =>
        index && footer[index] ? <DetailValue key={label} label={label} value={footer[index]} /> : null)}</div>
    </section>}
  </>;
}

export function ReportsPage({
  setPage,
  reportsApi = api,
  initialData = null,
  initialCycles = undefined,
  initialCycleDetail = null,
  title = "Reports Center",
  heroEyebrow = "Reports Center",
  readOnlyNote = "",
  requestedReport = "",
  initialMemberCode = "",
  notificationMemberId,
  notificationCycleId,
}) {
  const workspace = usePeriod(initialCycles, initialCycleDetail, initialData);
  const { cycleId, cycleMonthId, report: remembered, cycle, month } = workspace;
  const [report, setReport] = useState(remembered?.current || initialData?.report || (REPORT_DEFINITIONS[requestedReport] ? requestedReport : "cycle-summary"));
  const [selectedMember, setSelectedMember] = useState("");
  const [data, setData] = useState(initialData);
  const [selectedRow, setSelectedRow] = useState(null);
  const [loading, setLoading] = useState(initialData === null);
  const [error, setError] = useState("");
  useNotificationReady(!loading && !error && Boolean(data));

  const [query, setQuery] = useState("");
  // Scope a notification to its original enrolment. Never substitute a similarly named member.
  const [memberFocus, setMemberFocus] = useState(() => {
    const id = reportSearch(notificationMemberId);
    return id && REPORT_DEFINITIONS[report]?.columns.includes("Member")
      ? { id, cycle: notificationCycleId || cycleId, report } : null;
  });
  const focusedId = memberFocus?.cycle === cycleId && memberFocus?.report === report ? memberFocus.id : "";
  const focusMember = React.useRef(memberFocus ? "" : reportSearch(initialMemberCode));
  const hasSearch = Boolean(focusedId || reportSearch(query));
  useEffect(() => {
    if (memberFocus && !focusedId) setMemberFocus(null);
  }, [memberFocus, focusedId]);
  const [sort, setSort] = useState("");
  const requestNumber = React.useRef(0);
  async function loadReport(nextReport = report) {
    const request = ++requestNumber.current;
    setSelectedRow(null);
    setQuery(REPORT_DEFINITIONS[nextReport]?.columns.includes("Member") ? focusMember.current : "");
    setSort("");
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
      focusMember.current = "";
      const payload = response.data || {};
      setData(payload);
      setSelectedRow(null);
    } catch (err) {
      if (request !== requestNumber.current) return;
      setData(null);
      setError("Financial information could not be loaded.");
    } finally {
      if (request === requestNumber.current) setLoading(false);
    }
  }

  function changeReport(value) {
    focusMember.current = "";
    if (remembered) remembered.current = value;
    setReport(value);
    setSelectedMember("");
    setSelectedRow(null);

  }

  function exportRows() {
    const values = rawReportRows(rows, report);
    if (footer.length) values.push(footer);
    return values;
  }

  function exportCsv() {
    downloadCsv(`village-bank-${report}.csv`, exportColumns(report), exportRows());
  }

  function downloadPdf() {
    openPrintableReport({
      title: definition.label,
      subtitle: `${data?.cycle?.name || "Visionaries Village Banking"}${definition.supportsMonth && data?.cycleMonth ? ` - Month ${data.cycleMonth.month_number}` : ""}`,
      metrics: [
        { label: "Rows", value: rows.length },
        { label: "Savings", value: money(totals.savings) },
        { label: "Loans", value: money(totals.loans) },
        { label: "Charges", value: money(totals.charges) },
      ].filter(metric => metric.value !== "—"),
      columns: exportColumns(report),
      rows: exportRows(),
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
    setSelectedMember("");
    setSelectedRow(null);

  }, [requestedReport]);

  const source = useMemo(() => {
    if (loading) return null;
    if (!focusedId) return data?.rows;
    if (data?.cycle?.id && data.cycle.id !== cycleId) return [];
    return data?.rows?.filter(row => row.cycle_member_id === focusedId);
  }, [loading, data, focusedId, cycleId]);
  const members = data?.members || [];
  const definition = REPORT_DEFINITIONS[report];
  const rows = useMemo(() => matchReportRows(source || [], report, query, sort), [source, report, query, sort]);
  const footer = useMemo(() => scheduleFooter(rows, definition), [rows, definition]);
  const penaltyStats = useMemo(() => report === "penalties" ? penaltyBreakdown(rows) : null, [report, rows]);
  const totals = useMemo(() => reportTotals({ rows, totals: hasSearch ? {} : data?.totals || {} }), [rows, hasSearch, data]);
  const latestPool = report === "monthly-pool" && !loading && !error
    ? rows.reduce((latest, row) => row.source !== "UPCOMING" && (!latest || row.month_number > latest.month_number)
        ? row : latest, null)
    : null;
  const amountState = loading ? "loading" : error ? "failed" : undefined;

  return (
    <Page
      title={title}
      className="reports-page grid gap-0"
      actions={(
        <>
          <Button type="button" icon={RefreshCw} onClick={() => loadReport()} loading={loading}>Run Report</Button>
          <Button type="button" variant="secondary" icon={Printer} disabled={loading || !rows.length} onClick={downloadPdf}>Download PDF</Button>
          <Button type="button" variant="secondary" icon={Download} disabled={loading || !rows.length} onClick={exportCsv}>Export CSV</Button>
        </>
      )}
    >
      {error ? <Alert tone="danger" title="Report failed">{error}</Alert> : null}

      {loading ? <Skeleton label="Loading report summary" lines={3} /> : <ReportsHero definition={definition} data={data} totals={totals} rows={rows} eyebrow={heroEyebrow} note={readOnlyNote} />}
      <ReportsGuide report={report} definition={definition} />

      <div className="admin-mobile-action-row reports-mobile-actions-row mobile-only flex gap-2" aria-label="Reports quick actions">
        <Button type="button" icon={RefreshCw} onClick={() => loadReport()} loading={loading}>Run Report</Button>
        <Button type="button" variant="secondary" icon={Printer} disabled={loading || !rows.length} onClick={downloadPdf}>PDF</Button>
        <Button type="button" variant="secondary" icon={Download} disabled={loading || !rows.length} onClick={exportCsv}>CSV</Button>
      </div>

      <div className="reports-workspace">
        <aside className="reports-workspace-nav" aria-label="Report center navigation">
          <span className="workspace-nav-label">Report center</span>
          {Object.entries(reportGroups).map(([group, ids]) => <section key={group} className="mb-3">
            <h3 className="my-2 text-sm font-bold text-forest">{group}</h3>
            <div className="flex flex-wrap gap-2 lg:flex-col">
              {ids.map(id => <Button key={id} aria-pressed={id === report} variant={id === report ? "primary" : "secondary"}
                onClick={() => changeReport(id)}>{id === "shareout" && readOnlyNote ? "My shareout" : REPORT_DEFINITIONS[id].label}</Button>)}
              {group === "Reconciliation" && setPage && <Button variant="secondary" onClick={() => setPage("ledger")}>Ledger</Button>}
            </div>
          </section>)}
        </aside>

        <div className="reports-workspace-main">
      <PeriodSummary cycle={cycle} month={definition.supportsMonth ? month || data?.cycleMonth : null} scope={definition.supportsMonth ? "Report context month" : "Full cycle"} />
      <section className="panel reports-filters mb-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
        <div className="form-grid three grid gap-3 md:grid-cols-3">
          <PeriodFields period={workspace} report={definition} />
          {definition.supportsMember && (report !== "shareout" || members.length > 0) && <SearchableSelect
            label="Member"
            value={selectedMember}
            onChange={setSelectedMember}
            placeholder={definition.supportsMember ? "All members" : "Not required"}
            disabled={!definition.supportsMember}
            options={members.map((member) => ({ value: member.cycle_member_id, label: `${member.first_name} ${member.last_name}` }))}
          />}
        </div>
          </section>

          {focusedId && !loading && !error && (
            <div className="panel mb-4 flex flex-wrap items-center justify-between gap-3">
              <span role="status">{source?.length
                ? "Notification member · " + memberName(source[0])
                : "No matching records for this notification member in the selected period."}</span>
              <Button type="button" variant="secondary" onClick={() => {
                setMemberFocus(null);
                setQuery("");
                setSelectedRow(null);
              }}>View full report</Button>
            </div>
          )}
          {report === "cycle-summary" && <p className="muted">{hasSearch
            ? "Filtered totals use monthly summaries. Common interest shows the pool."
            : "Cycle totals use active ledger entries. Monthly rows show closing summaries and common interest pools."}</p>}
          {latestPool && <>
            <h3>Pool through month {latestPool.month_number} · {titleCase(latestPool.source)}</h3>
            <PoolFunds position={{ pool_contributions:latestPool.total_pool_contributions,
              net_pool_funds:latestPool.net_pool_funds, net_posted_expenses:latestPool.net_posted_expenses }} />
          </>}
          <div className="metrics reports-metrics grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Card title="Report Rows" value={loading || error ? "—" : rows.length} note={hasSearch ? "Matching records" : definition.label} icon={FileBarChart} />
            {totals.savings != null && <Card title="Savings" value={<MoneyDisplay value={totals.savings} state={amountState} />} note="Principal or monthly total" icon={PiggyBank} />}
            {totals.loans != null && <Card title="Loans" value={<MoneyDisplay value={totals.loans} state={amountState} />} note="Issued or borrowed" tone="blue" icon={Banknote} />}
            {penaltyStats && Object.entries(penaltyStats).map(([key,value]) => (
              <Card key={key} title={key === "paid" ? "Collected" : titleCase(key)} value={<MoneyDisplay value={value} state={amountState} />} note={hasSearch ? "Matching records" : "Excludes reversals"} icon={Scale} />
            ))}
            {!penaltyStats && totals.charges != null && <Card title="Charges" value={<MoneyDisplay value={totals.charges} state={amountState} />} note="Reported charges or deductions" tone="amber" icon={Scale} />}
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
                <ReportDetail definitionKey={report} selectedRow={selectedRow} definition={definition} onClose={() => setSelectedRow(null)} />
              </div>
            ) : null}
          </Modal>

          <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
            <div className="panel-head mb-3 flex items-center justify-between gap-3">
              <h2 className="m-0 text-lg font-extrabold text-charcoal">{definition.label}</h2>
              <Badge text={data?.cycle?.name || "Cycle context"} tone="blue" />
            </div>
            {loading ? <Skeleton lines={8} /> : source?.length ? (
              <ReportSchedule query={query} setQuery={setQuery} sort={sort} setSort={setSort} footer={footer} key={report} rows={rows} report={report} onSelect={setSelectedRow} selected={selectedRow} />
            ) : (
              <EmptyState title="No report rows" message="Run another report, change filters, or post financial transactions first." />
            )}
          </section>
        </div>
      </div>
    </Page>
  );
}
