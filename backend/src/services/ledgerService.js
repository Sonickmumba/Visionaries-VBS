import { reversePenaltyPayment } from "./penaltyReversal.js";
import { guardPoolCorrection, guardExpenseChange, lockInterestCycle } from "./interestGuard.js";
import { insertRows } from "../db/batch.js";
import { randomUUID } from "node:crypto";
import { badRequest, conflict } from "../utils/httpError.js";

function cents(value = 0) {
  const number = Number(value);
  if (number === 0) return 0;
  if (!Number.isFinite(number) || Math.abs(number) >= 1e12) throw badRequest("Invalid ledger amount");
  // Match NUMERIC(14,2) per line, including decimal ties, before summing.
  const [whole, fraction = ""] = Math.abs(number) < 0.001 ? ["0"] : String(Math.abs(number)).split(".");
  return Math.sign(number) * (Number(whole) * 100 + Number(fraction.padEnd(2, "0").slice(0, 2))
    + (Number(fraction[2]) >= 5 ? 1 : 0));
}

function validateLedgerEntries({ amount, sourceTable, sourceId, entries }) {
  if (!Array.isArray(entries) || entries.length < 2) {
    throw badRequest("Ledger posting requires at least two entries");
  }
  if (!sourceTable && sourceId) {
    throw badRequest("Ledger source table is required when source ID is provided");
  }

  let debit = 0;
  let credit = 0;
  for (const entry of entries) {
    if (!entry.accountType) throw badRequest("Ledger entry account type is required");
    const entryDebit = Number(entry.debit || 0);
    const entryCredit = Number(entry.credit || 0);
    if (entryDebit < 0 || entryCredit < 0) {
      throw badRequest("Ledger entry debit and credit amounts must be non-negative");
    }
    if (entryDebit > 0 && entryCredit > 0) {
      throw badRequest("Ledger entry cannot contain both debit and credit amounts");
    }
    if (entryDebit === 0 && entryCredit === 0) {
      throw badRequest("Ledger entry must contain a debit or credit amount");
    }
    const debitNgwee = cents(entryDebit);
    const creditNgwee = cents(entryCredit);
    if (!debitNgwee && !creditNgwee) throw badRequest("Ledger amount is below one ngwee");
    debit += debitNgwee;
    credit += creditNgwee;
  }

  if (debit !== credit) {
    throw badRequest("Ledger entries must balance");
  }
  if (cents(amount) !== debit) {
    throw badRequest("Ledger transaction amount must match the balanced debit and credit total");
  }
}

export async function postLedger(client, {
  cycleId,
  cycleMonthId = null,
  cycleMemberId = null,
  transactionType,
  amount,
  description,
  transactionDate = null,
  sourceTable = null,
  sourceId = null,
  postedBy = null,
  entries,
}) {
  validateLedgerEntries({ amount, sourceTable, sourceId, entries });

  const tx = await client.query(
    `INSERT INTO ledger_transactions
      (cycle_id, cycle_month_id, cycle_member_id, transaction_type, amount, description, source_table, source_id, posted_by, transaction_date)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10::date,CURRENT_DATE))
     RETURNING *`,
    [cycleId, cycleMonthId, cycleMemberId, transactionType, amount, description, sourceTable, sourceId, postedBy, transactionDate]
  );
  const ledgerTransaction = tx.rows[0];

  for (const entry of entries) {
    await client.query(
      `INSERT INTO ledger_entries
        (ledger_transaction_id, cycle_id, cycle_member_id, account_type, debit, credit, memo)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        ledgerTransaction.id,
        cycleId,
        entry.cycleMemberId ?? cycleMemberId,
        entry.accountType,
        entry.debit || 0,
        entry.credit || 0,
        entry.memo || null,
      ]
    );
  }

  return ledgerTransaction;
}

export async function reverseLedgerTransaction(client, {
  ledgerTransactionId,
  reason,
  postedBy = null,
  req = null,
  assessmentId = null,
}) {
  if (!reason?.trim()) throw badRequest("Reversal reason is required");

  // Serialize reversals without blocking foreign keys to other instalments.
  const original = (await client.query(
    "SELECT * FROM ledger_transactions WHERE id = $1 FOR NO KEY UPDATE",
    [ledgerTransactionId]
  )).rows[0];
  if (!original) {
    const error = new Error("Ledger transaction not found");
    error.status = 404;
    throw error;
  }
  if (original.is_reversal) {
    throw badRequest("A reversal transaction cannot be reversed from this workflow");
  }
  const existing = await client.query(
    "SELECT id FROM ledger_transactions WHERE reversed_transaction_id = $1 LIMIT 1",
    [ledgerTransactionId]
  );
  if (existing.rows[0]) {
    const error = new Error("This ledger transaction has already been reversed");
    error.status = 409;
    throw error;
  }
  if (assessmentId && (original.transaction_type !== "PENALTY_ASSESSMENT" ||
      (original.source_id && original.source_table === "penalties" && original.source_id !== assessmentId))) {
    throw conflict("The linked ledger transaction does not match this penalty assessment.");
  }
  if (original.transaction_type === "PENALTY_ASSESSMENT" && !assessmentId) {
    throw conflict("Reverse this assessment from Penalties so the register stays in sync.");
  }
  if (original.transaction_type === "CONVERTED_PENALTY_LOAN" ||
      (original.transaction_type === "ADMIN_ADJUSTMENT" && original.source_table === "penalties")) {
    throw conflict("Penalty conversions and waivers require separate review before correction.");
  }
  if (original.transaction_type === "PENALTY_PAYMENT") {
    await guardPoolCorrection(client, original.cycle_id, original.cycle_month_id, "PENALTY");
  }
  if (original.transaction_type === "GROUP_EXPENSE") {
    await guardExpenseChange(client, original.cycle_id, original.cycle_month_id);
  } else if (original.transaction_type === "COMMON_INTEREST_ASSESSMENT") {
    await lockInterestCycle(client, original.cycle_id);
  }

  const entries = await client.query(
    "SELECT * FROM ledger_entries WHERE ledger_transaction_id = $1 ORDER BY created_at",
    [ledgerTransactionId]
  );
  if (!entries.rows.length) throw badRequest("Cannot reverse a transaction without ledger entries");

  const tx = await client.query(
    `INSERT INTO ledger_transactions
      (cycle_id, cycle_month_id, cycle_member_id, transaction_type, amount, description,
       source_table, source_id, reversed_transaction_id, reversal_reason, posted_by, is_reversal)
     VALUES ($1,$2,$3,'REVERSAL',$4,$5,$6,$7,$8,$9,$10,TRUE)
     RETURNING *`,
    [
      original.cycle_id,
      original.cycle_month_id,
      original.cycle_member_id,
      original.amount,
      `Reversal of ${original.transaction_type}: ${reason}`,
      original.source_table,
      original.source_id,
      original.id,
      reason,
      postedBy,
    ]
  );
  const reversal = tx.rows[0];
  if (original.transaction_type === "PENALTY_PAYMENT") {
    await reversePenaltyPayment(client, original, { postedBy, reason, req });
  }

  for (const entry of entries.rows) {
    await client.query(
      `INSERT INTO ledger_entries
        (ledger_transaction_id, cycle_id, cycle_member_id, account_type, debit, credit, memo)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        reversal.id,
        entry.cycle_id,
        entry.cycle_member_id,
        entry.account_type,
        entry.credit || 0,
        entry.debit || 0,
        `Reversal of entry ${entry.id}`,
      ]
    );
  }

  // The existing ledger reversal workflow also owns expense reversals.
  // The expense guard checks the month lock in this same transaction.
  if (original.transaction_type === "GROUP_EXPENSE") {
    const changed = await client.query(
      `UPDATE expenses e SET status='REVERSED', reversal_id=$1
       FROM cycles c WHERE c.id=e.cycle_id AND c.status='ACTIVE'
         AND e.ledger_transaction_id=$2 AND e.status='POSTED' RETURNING e.id`,
      [reversal.id, original.id]
    );
    if (!changed.rows.length) throw conflict("Only a posted expense in an active cycle can be reversed");
  }
  return { original, reversal };
}

// Caller owns the transaction. Assign IDs before inserting so links never
// depend on the order of rows returned by PostgreSQL.
export async function postLedgerBatch(client, postings) {
  const headers = [];
  const lines = [];
  for (const posting of postings) {
    validateLedgerEntries(posting);
    const id = randomUUID();
    const { cycleId, cycleMonthId, cycleMemberId, transactionType, amount, description,
      sourceTable, sourceId, postedBy, entries } = posting;
    headers.push([cycleId, cycleMonthId, cycleMemberId, transactionType, amount, description,
      sourceTable, sourceId, postedBy, id]);
    for (const entry of entries) {
      lines.push([id, cycleId, entry.cycleMemberId ?? cycleMemberId, entry.accountType,
        entry.debit || 0, entry.credit || 0, entry.memo || null]);
    }
  }
  await insertRows(client, `INSERT INTO ledger_transactions
    (cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount,description,source_table,source_id,posted_by,id)`, headers);
  await insertRows(client, `INSERT INTO ledger_entries
    (ledger_transaction_id,cycle_id,cycle_member_id,account_type,debit,credit,memo)`, lines);
  return headers.map(row => row.at(-1));
}
