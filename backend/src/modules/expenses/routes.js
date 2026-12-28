import { poolThroughMonth } from "../../services/commonInterestService.js";
import { enqueueActivity } from "../../services/notificationOutbox.js";
import express from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { query } from "../../db/pool.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { audit } from "../../services/auditService.js";
import { financialWrite } from "../../services/idempotencyService.js";
import { guardExpenseChange } from "../../services/interestGuard.js";
import { postLedger } from "../../services/ledgerService.js";
import { badRequest, conflict, forbidden, notFound } from "../../utils/httpError.js";

export const expensesRouter = express.Router();
expensesRouter.use(requireAuth, requireRole("ADMIN", "AUDITOR"));
const admin = requireRole("ADMIN");
const uuid = z.string().uuid();
const name = z.string().trim().min(1).max(80);
const fields = z.object({
  cycleId: uuid, cycleMonthId: uuid, categoryId: uuid,
  expenseDate: z.iso.date(),
  amount: z.union([z.string(), z.number()]).transform(String)
    .pipe(z.string().regex(/^\d{1,12}(\.\d{1,2})?$/).refine(value => Number(value) > 0)),
  description: z.string().trim().min(1).max(300),
  reference: z.string().trim().min(1).max(100),
  paymentMethod: z.enum(["BANK", "MOBILE_MONEY", "CASH"]),
  notes: z.string().trim().max(1000).optional(),
  draft: z.boolean().default(false),
}).strict();

function write(schema, work) {
  return [admin, validate(schema), async (req, res, next) => {
    try {
      if (req.params.id) uuid.parse(req.params.id);
      const data = await financialWrite(req, res, client => work(client, req));
      res.json({ data });
    } catch (error) {
      if (error.constraint === "expense_reference") return next(conflict("Reference already submitted in this cycle"));
      if (error.constraint === "expense_category_name") return next(conflict("Category already exists"));
      next(error);
    }
  }];
}

async function record(client, req, action, after, before = null, table = "expenses") {
  await audit(client, { req, actorUserId: req.user.id, entityTable: table, entityId: after.id,
    action, beforeData: before, afterData: after, reason: req.body.reason ?? null });
  if (table === "expenses" && after.status !== "DRAFT") {
    await enqueueActivity(client, {
      type: "EXPENSE_" + after.status, audience: after.status === "POSTED" ? "ALL" : "ADMIN",
      cycleId: after.cycle_id, cycleMonthId: after.cycle_month_id, sourceTable: table, sourceId: after.id,
      metadata: { category: after.category_name, amount: after.amount },
    });
  }
  return after;
}

expensesRouter.get("/categories", async (_req, res, next) => {
  try {
    const { rows } = await query("SELECT id,name,active FROM expense_categories ORDER BY name");
    res.json({ data: rows, dualApproval: env.dualApproval });
  } catch (error) { next(error); }
});

expensesRouter.post("/categories", ...write(z.object({ name }), async (client, req) => {
  const { rows } = await client.query("INSERT INTO expense_categories(name) VALUES ($1) RETURNING *", [req.body.name]);
  return record(client, req, "CREATE", rows[0], null, "expense_categories");
}));

expensesRouter.patch("/categories/:id", ...write(z.object({ name, active: z.boolean() }), async (client, req) => {
  const { rows: [before] } = await client.query("SELECT * FROM expense_categories WHERE id=$1 FOR UPDATE", [req.params.id]);
  if (!before) throw notFound("Category not found");
  const { rows } = await client.query("UPDATE expense_categories SET name=$2,active=$3 WHERE id=$1 RETURNING *",
    [before.id, req.body.name, req.body.active]);
  return record(client, req, "UPDATE", rows[0], before, "expense_categories");
}));

// Keep totals independent of the register cursor and status filter.
expensesRouter.get("/summary", async (req, res, next) => {
  try {
    const month = uuid.parse(req.query.cycleMonthId);
    const [{ rows }, pool] = await Promise.all([
      query(`SELECT
        CASE WHEN status='PENDING' THEN 'Pending'
          WHEN lower(category_name)='bank charges' THEN 'Bank charges'
          WHEN lower(category_name)='transaction fees' THEN 'Transaction fees'
          ELSE 'Other posted costs' END AS category,
        sum(amount) AS cycle_total,
        coalesce(sum(amount) FILTER (WHERE cycle_month_id=$1),0) AS month_total
      FROM expenses
      WHERE cycle_id=(SELECT cycle_id FROM cycle_months WHERE id=$1)
        AND status IN ('POSTED','PENDING')
      GROUP BY 1`, [month]),
      poolThroughMonth({ query }, null, month),
    ]);
    res.json({ data: rows, availableBeforeFloor: pool.availableBeforeFloor });
  } catch (error) { next(error); }
});

expensesRouter.get("/", async (req, res, next) => {
  try {
    const { cycleMonthId, status, cursor, limit } = z.object({
      cycleMonthId: uuid, status: z.enum(["DRAFT","PENDING","POSTED","REJECTED","REVERSED"]).optional(),
      cursor: uuid.optional(), limit: z.coerce.number().int().min(1).max(100).default(30),
    }).parse(req.query);
    const params = [cycleMonthId, limit + 1];
    let where = "e.cycle_month_id=$1";
    if (status) where += " AND e.status=$" + params.push(status);
    if (cursor) where += ` AND (e.created_at,e.id) < (SELECT created_at,id FROM expenses
      WHERE cycle_month_id=$1 AND id=$${params.push(cursor)})`;
    const { rows } = await query(`SELECT e.*, e.expense_date::text AS expense_date, u.email AS submitted_by,
        r.reversal_reason
      FROM expenses e JOIN users u ON u.id=e.created_by
      LEFT JOIN ledger_transactions r ON r.id=e.reversal_id
      WHERE ${where} ORDER BY e.created_at DESC,e.id DESC LIMIT $2`, params);
    res.json({ data: rows.slice(0,limit), next: rows.length > limit ? rows[limit-1].id : null });
  } catch (error) { next(error); }
});

async function checkPeriod(client, cycle, month, date) {
  const { rows: [period] } = await client.query(
    `SELECT m.status, c.status AS cycle_status, $3::date BETWEEN m.period_start AND m.period_end AS valid
     FROM cycle_months m JOIN cycles c ON c.id=m.cycle_id
     WHERE c.id=$1 AND m.id=$2 FOR SHARE OF m,c`, [cycle,month,date]);
  if (!period?.valid) throw badRequest("Choose a date in the selected cycle month");
  if (period.status === "LOCKED" || period.cycle_status !== "ACTIVE") throw conflict("Choose an unlocked month in an active cycle");
}

async function save(client, req) {
  const b = req.body;
  await checkPeriod(client, b.cycleId, b.cycleMonthId, b.expenseDate);
  const { rows: [category] } = await client.query("SELECT name FROM expense_categories WHERE id=$1 AND active FOR SHARE", [b.categoryId]);
  if (!category) throw conflict("Choose an active category");
  const params = [b.cycleId,b.cycleMonthId,b.categoryId,category.name,b.expenseDate,b.amount,b.description,
    b.paymentMethod,b.reference,b.notes || null,b.draft ? "DRAFT" : "PENDING",req.user.id];
  if (!req.params.id) {
    const { rows } = await client.query(`INSERT INTO expenses(cycle_id,cycle_month_id,category_id,category_name,
      expense_date,amount,description,payment_method,reference,notes,status,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`, params);
    return record(client, req, "CREATE", rows[0]);
  }
  const { rows: [before] } = await client.query("SELECT * FROM expenses WHERE id=$1 FOR UPDATE", [req.params.id]);
  if (!before || before.created_by !== req.user.id || before.status !== "DRAFT" || before.cycle_month_id !== b.cycleMonthId)
    throw conflict("Only your own draft in this month can be changed");
  const { rows } = await client.query(`UPDATE expenses SET category_id=$3,category_name=$4,expense_date=$5,
    amount=$6,description=$7,payment_method=$8,reference=$9,notes=$10,status=$11
    WHERE cycle_id=$1 AND cycle_month_id=$2 AND created_by=$12 AND id=$13 RETURNING *`, [...params,before.id]);
  return record(client, req, "UPDATE", rows[0], before);
}

expensesRouter.post("/", ...write(fields, save));
expensesRouter.patch("/:id", ...write(fields, save));

async function decide(client, req) {
  const { rows: [item] } = await client.query(
    "SELECT e.*,expense_date::text AS expense_date FROM expenses e WHERE id=$1 FOR UPDATE", [req.params.id]);
  if (!item) throw notFound("Expense not found");
  if (item.status !== "PENDING") throw conflict("This expense is no longer pending");
  if (env.dualApproval && item.created_by === req.user.id) throw forbidden("A different administrator must review this expense");
  if (req.body.decision === "APPROVE") await guardExpenseChange(client, item.cycle_id, item.cycle_month_id);
  await checkPeriod(client, item.cycle_id, item.cycle_month_id, item.expense_date);
  const reject = req.body.decision === "REJECT";
  let posting;
  if (!reject) {
    const { rows } = await client.query(`SELECT 1 FROM expense_categories c, users u
      WHERE c.id=$1 AND c.active AND u.id=$2 AND u.is_active AND u.role='ADMIN'
      AND (NOT $3::boolean OR u.email_verified_at IS NOT NULL) FOR SHARE`,
      [item.category_id,item.created_by,env.dualApproval]);
    if (!rows.length) throw conflict("Check the category and submitting administrator before approval");
    posting = await postLedger(client, {
      cycleId: item.cycle_id, cycleMonthId: item.cycle_month_id, transactionType: "GROUP_EXPENSE",
      transactionDate: item.expense_date, amount: item.amount, sourceTable: "expenses", sourceId: item.id,
      description: item.category_name + " · " + item.reference + " · " + item.description, postedBy: req.user.id,
      entries: [{ accountType: "GROUP_EXPENSE", debit: item.amount }, { accountType: "CASH_POOL", credit: item.amount }],
    });
  }
  const { rows } = await client.query(`UPDATE expenses SET status=$2,decided_by=$3,decided_at=now(),
      rejection_reason=$4,ledger_transaction_id=$5 WHERE id=$1 RETURNING *`,
    [item.id,reject ? "REJECTED" : "POSTED",req.user.id,req.body.reason ?? null,posting?.id ?? null]);
  return record(client, req, reject ? "REJECT" : "APPROVE", rows[0], item);
}

expensesRouter.post("/:id/decision", ...write(z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("APPROVE") }).strict(),
  z.object({ decision: z.literal("REJECT"), reason: z.string().trim().min(3).max(500) }).strict(),
]), decide));
