import { penaltySummary, penaltyColumns } from "../../services/penaltyReport.js";
import { guardPoolCorrection } from "../../services/interestGuard.js";
import { penaltyAmount, penaltyPayment, applyPenaltyPayment, remainingPenalty } from "../../services/penaltyAmounts.js";
import { requireReview } from "../reviews/routes.js";
import express from "express";
import { z } from "zod";
import { query, withTransaction } from "../../db/pool.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { requireConsistentCycleReferences, requireCycleMemberAccessFromParam, requireUnlockedMonthForPenaltyParam, requireUnlockedMonthFromBody } from "../../middleware/domainGuards.js";
import { validate } from "../../middleware/validate.js";
import { audit } from "../../services/auditService.js";
import { runIdempotent } from "../../services/idempotencyService.js";
import { postLedger, reverseLedgerTransaction } from "../../services/ledgerService.js";
import { enqueueActivity } from "../../services/notificationOutbox.js";
import { badRequest, conflict, notFound } from "../../utils/httpError.js";
import { getPagination, paginationMeta } from "../../utils/pagination.js";

// Preserve PostgreSQL microseconds. JS Date serialization loses precision.
// Legacy clients can still submit independent instalments without a version.
const versionColumn = "extract(epoch FROM p.updated_at)::text AS record_version";
const expectedVersion = z.string().max(40).regex(/^\d+(?:\.\d+)?$/).optional();

function checkReviewedVersion(penalty, body) {
  if (body.expectedVersion !== undefined && body.expectedVersion !== penalty.record_version) {
    throw conflict("This penalty changed after review. Refresh the register and review it again.",
      { code: "PENALTY_CHANGED" });
  }
}

export const penaltiesRouter = express.Router();
penaltiesRouter.use(requireAuth);

penaltiesRouter.get("/", requireRole("ADMIN", "AUDITOR"), async (req, res, next) => {
  try {
    const params = [];
    const where = [];
    if (req.query.cycleId) {
      params.push(req.query.cycleId);
      where.push(`p.cycle_id = $${params.length}`);
    }
    if (req.query.cycleMonthId) {
      params.push(req.query.cycleMonthId);
      where.push(`p.cycle_month_id = $${params.length}`);
    }
    if (req.query.status) {
      params.push(req.query.status);
      where.push(`p.status = $${params.length}`);
    }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const pagination = getPagination(req.query, { defaultLimit: 50, maxLimit: 500 });
    const total = await query(
      `SELECT COUNT(*)::int AS total, ${penaltySummary}
       FROM penalties p
       ${whereSql}`,
      params
    );
    const listParams = [...params, pagination.limit, pagination.offset];
    // Filter and page before loading names, periods and payment options.
    const order = "ORDER BY (p.status IN ('ASSESSED','PARTIALLY_PAID')) DESC, p.assessed_at DESC, p.id DESC";
    const { rows } = await query(
      `SELECT p.*, ${versionColumn}, ${penaltyColumns(false)}, origin.month_number, origin.status AS month_status,
         c.name AS cycle_name, pt.is_convertible_to_loan,
         (SELECT json_build_object('id',m.id,'number',m.month_number)
          FROM cycle_months m
          WHERE m.cycle_id=p.cycle_id AND c.status='ACTIVE' AND m.status<>'LOCKED'
          ORDER BY m.month_number LIMIT 1) AS payment_month, pt.name AS penalty_name, m.first_name, m.last_name
       FROM (SELECT p.* FROM penalties p ${whereSql} ${order}
             LIMIT $${listParams.length - 1} OFFSET $${listParams.length}) p
       JOIN cycles c ON c.id=p.cycle_id
       JOIN cycle_months origin ON origin.id=p.cycle_month_id
       JOIN penalty_types pt ON pt.id = p.penalty_type_id
       JOIN cycle_members cm ON cm.id = p.cycle_member_id
       JOIN members m ON m.id = cm.member_id
       ${order}`,
      listParams
    );
    res.json({ data: rows, summary: total.rows[0], pagination: paginationMeta({ ...pagination, total: total.rows[0].total }) });
  } catch (error) {
    next(error);
  }
});

penaltiesRouter.get("/member/:cycleMemberId", requireCycleMemberAccessFromParam(), async (req, res, next) => {
  try {
    const pagination = getPagination(req.query, { defaultLimit: 50, maxLimit: 500 });
    const total = await query(
      `SELECT COUNT(*)::int AS total, ${penaltySummary}
       FROM penalties p
       WHERE p.cycle_member_id = $1`,
      [req.params.cycleMemberId]
    );
    const { rows } = await query(
      `SELECT p.*, pt.name AS penalty_name, pt.code AS penalty_code,
        cmn.month_number,
        ${penaltyColumns(false)}
       FROM penalties p
       JOIN penalty_types pt ON pt.id = p.penalty_type_id
       JOIN cycle_months cmn ON cmn.id = p.cycle_month_id
       WHERE p.cycle_member_id = $1
       ORDER BY (p.status IN ('ASSESSED','PARTIALLY_PAID')) DESC, p.assessed_at DESC, p.id DESC
       LIMIT $2 OFFSET $3`,
      [req.params.cycleMemberId, pagination.limit, pagination.offset]
    );
    res.json({ data: rows, summary: total.rows[0], pagination: paginationMeta({ ...pagination, total: total.rows[0].total }) });
  } catch (error) {
    next(error);
  }
});

penaltiesRouter.get("/:id/history", validate(z.object({ id:z.string().uuid() }), "params"), async (req,res,next) => {
  try {
    const pagination = getPagination(req.query, { defaultLimit:20, maxLimit:50 });
    const { rows } = await query(
      `SELECT t.id, t.transaction_type, t.amount, t.posted_at, m.month_number,
              t.reversed_transaction_id, rev.id AS reversal_id
       FROM penalties p JOIN cycle_members cm ON cm.id=p.cycle_member_id
       JOIN members owner ON owner.id=cm.member_id
       JOIN ledger_transactions t ON t.source_id=p.id AND t.source_table='penalties'
         AND t.cycle_member_id=p.cycle_member_id AND t.cycle_id=p.cycle_id
       JOIN cycle_months m ON m.id=t.cycle_month_id AND m.cycle_id=p.cycle_id
       LEFT JOIN ledger_transactions rev ON rev.reversed_transaction_id=t.id
       WHERE p.id=$1 AND ($2::text IN ('ADMIN','AUDITOR') OR owner.user_id=$3)
         AND t.transaction_type IN ('PENALTY_PAYMENT','REVERSAL')
         AND (t.transaction_type='PENALTY_PAYMENT' OR EXISTS (
           SELECT FROM ledger_transactions src WHERE src.id=t.reversed_transaction_id
             AND src.transaction_type='PENALTY_PAYMENT' AND src.source_id=p.id))
       ORDER BY t.posted_at DESC,t.id DESC LIMIT $4 OFFSET $5`,
      [req.params.id,req.user.role,req.user.id,pagination.limit+1,pagination.offset]
    );
    res.json({data:rows.slice(0,pagination.limit),hasMore:rows.length>pagination.limit});
  } catch (error) { next(error); }
});

penaltiesRouter.post("/", requireRole("ADMIN"), validate(z.object({
  cycleId: z.string().uuid(),
  cycleMonthId: z.string().uuid(),
  cycleMemberId: z.string().uuid(),
  penaltyTypeId: z.string().uuid(),
  amount: penaltyAmount.optional().nullable(),
  notes: z.string().optional().nullable(),
})), requireConsistentCycleReferences(), requireUnlockedMonthFromBody(), async (req, res, next) => {
  try {
    const result = await withTransaction(async (client) => {
      const idem = await runIdempotent(client, req, "POST /api/penalties", async () => {
        const penaltyType = (await client.query(
          `SELECT pt.* FROM cycle_months m JOIN penalty_types pt ON pt.cycle_id=m.cycle_id
           WHERE pt.id=$1 AND pt.cycle_id=$2 AND pt.is_active AND m.id=$3 FOR SHARE OF m,pt`,
          [req.body.penaltyTypeId, req.body.cycleId, req.body.cycleMonthId]
        )).rows[0];
        if (!penaltyType) throw notFound("Penalty type not found");
        const amount = req.body.amount ?? Number(penaltyType.amount);
        if (amount <= 0) throw badRequest("Penalty amount must be greater than zero");

        const existing = await client.query(
          `SELECT id FROM penalties
           WHERE cycle_month_id = $1
             AND cycle_member_id = $2
             AND penalty_type_id = $3
             AND status <> 'REVERSED'
           LIMIT 1`,
          [req.body.cycleMonthId, req.body.cycleMemberId, req.body.penaltyTypeId]
        );
        if (existing.rows[0]) {
          const error = new Error("This penalty has already been assessed for the member and month");
          error.status = 409;
          throw error;
        }

        const ledger = await postLedger(client, {
          cycleId: req.body.cycleId,
          cycleMonthId: req.body.cycleMonthId,
          cycleMemberId: req.body.cycleMemberId,
          transactionType: "PENALTY_ASSESSMENT",
          amount,
          description: "Penalty assessment",
          sourceTable: "penalties",
          postedBy: req.user.id,
          entries: [
            { accountType: "PENALTY", debit: amount },
            { accountType: "ADJUSTMENT", credit: amount },
          ],
        });
        const { rows } = await client.query(
          `INSERT INTO penalties
            (cycle_id, cycle_month_id, cycle_member_id, penalty_type_id, amount_assessed, assessed_by, assessment_ledger_transaction_id, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
          [req.body.cycleId, req.body.cycleMonthId, req.body.cycleMemberId, req.body.penaltyTypeId, amount, req.user.id, ledger.id, req.body.notes || null]
        );
        await client.query(
          "UPDATE ledger_transactions SET source_id = $2 WHERE id = $1",
          [ledger.id, rows[0].id]
        );
        await audit(client, {
          actorUserId: req.user.id,
          action: "POST",
          entityTable: "penalties",
          entityId: rows[0].id,
          afterData: rows[0],
          reason: req.body.notes || "Penalty assessed",
          req,
        });
        const activity = rows[0];
        await enqueueActivity(client, {
          type: "PENALTY_ASSESSED",
          title: "Penalty assessed",
          message: "An administrator assessed a member penalty.",
          severity: "WARNING",
          cycleId: activity.cycle_id,
          cycleMonthId: activity.cycle_month_id,
          cycleMemberId: activity.cycle_member_id,
          sourceTable: "penalties",
          sourceId: activity.id,
          actionUrl: "reports:penalties",
          metadata: {
            amount: activity.amount_assessed,
            penaltyTypeId: activity.penalty_type_id,
            status: activity.status,
          },
        });
        return { status: 201, body: { data: rows[0] } };
      });
      return idem;
    });
    if (result.replayed) res.set("Idempotency-Replayed", "true");
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

penaltiesRouter.post("/:id/pay", requireRole("ADMIN"), validate(z.object({
  expectedVersion,
  amount: penaltyPayment,
  paymentMonthId: z.string().uuid().optional(),
})), async (req, res, next) => {
  try {
    const result = await withTransaction(async (client) => {
      const idem = await runIdempotent(client, req, `POST /api/penalties/${req.params.id}/pay`, async () => {
        const { rows: [origin] } = await client.query(
          "SELECT cycle_id,cycle_month_id FROM penalties WHERE id=$1", [req.params.id]
        );
        if (!origin) throw notFound("Penalty not found");
        // Legacy clients may settle in the original period only. Never silently
        // move a stale request into the next month after a close.
        const target = req.body.paymentMonthId || origin.cycle_month_id;
        await guardPoolCorrection(client, origin.cycle_id, target, "RECEIPT");
        const { rows: [penalty] } = await client.query(
          `SELECT p.*, ${versionColumn}, origin.month_number AS assessment_month FROM cycle_months m JOIN cycles c ON c.id=m.cycle_id
           JOIN penalties p ON p.cycle_id=c.id JOIN cycle_months origin ON origin.id=p.cycle_month_id
           WHERE m.id=$1 AND p.id=$2 AND c.status='ACTIVE' AND origin.cycle_id=c.id
             AND origin.month_number<=m.month_number AND (origin.id=m.id OR origin.status='LOCKED')
             AND m.id=(SELECT id FROM cycle_months WHERE cycle_id=c.id AND status<>'LOCKED'
               ORDER BY month_number LIMIT 1)
           FOR SHARE OF m,c,origin FOR UPDATE OF p`, [target,req.params.id]
        );
        if (!penalty) throw conflict("Select the current open month of this penalty's cycle. Refresh before retrying.");
        checkReviewedVersion(penalty, req.body);
        if (["PAID", "CONVERTED_TO_LOAN", "WAIVED", "REVERSED"].includes(penalty.status)) {
          throw conflict("This penalty can no longer receive payments");
        }
        const { paid, status } = applyPenaltyPayment(penalty, req.body.amount);
        const ledger = await postLedger(client, {
          cycleId: penalty.cycle_id,
          cycleMonthId: target,
          cycleMemberId: penalty.cycle_member_id,
          transactionType: "PENALTY_PAYMENT",
          amount: req.body.amount,
          description: "Penalty payment",
          sourceTable: "penalties",
          sourceId: penalty.id,
          postedBy: req.user.id,
          entries: [
            { accountType: "CASH_POOL", debit: req.body.amount },
            { accountType: "PENALTY", credit: req.body.amount },
          ],
        });
        const { rows } = await client.query(
          `UPDATE penalties SET amount_paid = $2, status = $3, payment_ledger_transaction_id = $4, updated_at = now()
           WHERE id = $1 RETURNING *`,
          [req.params.id, paid, status, ledger.id]
        );
        await audit(client, {
          actorUserId: req.user.id,
          action: "POST",
          entityTable: "penalties",
          entityId: rows[0].id,
          beforeData: penalty,
          afterData: { ...rows[0], payment_month_id: target },
          reason: "Penalty payment posted",
          req,
        });
        const activity = rows[0];
        await enqueueActivity(client, {
          type: "PENALTY_PAYMENT_POSTED",
          title: "Penalty payment posted",
          message: "A penalty payment was posted.",
          cycleId: activity.cycle_id,
          cycleMonthId: target,
          cycleMemberId: activity.cycle_member_id,
          sourceTable: "ledger_transactions",
          sourceId: ledger.id,
          actionUrl: "reports:penalties",
          metadata: {
            amountPaid: activity.amount_paid,
            assessmentMonth: penalty.assessment_month,
            outstanding: remainingPenalty(activity).toFixed(2),
            amount: req.body.amount,
            status: activity.status,
          },
        });
        return { status: 200, body: { data: rows[0] } };
      });
      return idem;
    });
    if (result.replayed) res.set("Idempotency-Replayed", "true");
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

penaltiesRouter.post("/:id/convert-to-loan", requireRole("ADMIN"), validate(z.object({
  expectedVersion,
  reason: z.string().min(1),
})), requireUnlockedMonthForPenaltyParam(), async (req, res, next) => {
  try {
    const result = await withTransaction(async (client) => {
      const idem = await runIdempotent(client, req, `POST /api/penalties/${req.params.id}/convert-to-loan`, async () => {
        const penalty = (await client.query(
          `SELECT p.*, ${versionColumn}, pt.is_convertible_to_loan
           FROM penalties p
           JOIN penalty_types pt ON pt.id = p.penalty_type_id
           WHERE p.id = $1
           FOR UPDATE OF p`,
          [req.params.id]
        )).rows[0];
        if (!penalty) throw notFound("Penalty not found");
        checkReviewedVersion(penalty, req.body);
        if (!penalty.is_convertible_to_loan) throw conflict("This penalty type cannot be converted to a loan");
        if (["PAID", "CONVERTED_TO_LOAN", "WAIVED", "REVERSED"].includes(penalty.status)) {
          throw conflict("This penalty cannot be converted to a loan");
        }
        const outstanding = remainingPenalty(penalty).toNumber();
        if (outstanding <= 0) throw conflict("There is no outstanding penalty balance to convert");
        const ledger = await postLedger(client, {
          cycleId: penalty.cycle_id,
          cycleMonthId: penalty.cycle_month_id,
          cycleMemberId: penalty.cycle_member_id,
          transactionType: "CONVERTED_PENALTY_LOAN",
          amount: outstanding,
          description: `Converted penalty loan: ${req.body.reason}`,
          sourceTable: "penalties",
          sourceId: penalty.id,
          postedBy: req.user.id,
          entries: [
            { accountType: "LOAN_PRINCIPAL", debit: outstanding },
            { accountType: "PENALTY", credit: outstanding },
          ],
        });
        const disbursement = await client.query(
          `INSERT INTO loan_disbursements
            (cycle_id, cycle_month_id, cycle_member_id, source_penalty_id, origin_type, amount, disbursed_by, ledger_transaction_id, notes)
           VALUES ($1,$2,$3,$4,'CONVERTED_PENALTY',$5,$6,$7,$8) RETURNING *`,
          [penalty.cycle_id, penalty.cycle_month_id, penalty.cycle_member_id, penalty.id, outstanding, req.user.id, ledger.id, req.body.reason]
        );
        const { rows } = await client.query(
          `UPDATE penalties SET status = 'CONVERTED_TO_LOAN', converted_loan_disbursement_id = $2, updated_at = now()
           WHERE id = $1 RETURNING *`,
          [penalty.id, disbursement.rows[0].id]
        );
        await audit(client, {
          actorUserId: req.user.id,
          action: "POST",
          entityTable: "loan_disbursements",
          entityId: disbursement.rows[0].id,
          afterData: disbursement.rows[0],
          reason: req.body.reason,
          req,
        });
        await audit(client, {
          actorUserId: req.user.id,
          action: "UPDATE",
          entityTable: "penalties",
          entityId: rows[0].id,
          beforeData: penalty,
          afterData: rows[0],
          reason: req.body.reason,
          req,
        });
        const activity = rows[0];
        await enqueueActivity(client, {
          type: "PENALTY_CONVERTED_TO_LOAN",
          title: "Penalty converted to loan",
          message: "An unpaid penalty was converted into a loan balance.",
          severity: "WARNING",
          cycleId: activity.cycle_id,
          cycleMonthId: activity.cycle_month_id,
          cycleMemberId: activity.cycle_member_id,
          sourceTable: "penalties",
          sourceId: activity.id,
          actionUrl: "reports:converted-penalties",
          metadata: {
            amount: outstanding,
            amountAssessed: activity.amount_assessed,
            amountPaid: activity.amount_paid,
            convertedLoanDisbursementId: activity.converted_loan_disbursement_id,
          },
        });
        return { status: 200, body: { data: rows[0] } };
      });
      return idem;
    });
    if (result.replayed) res.set("Idempotency-Replayed", "true");
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

penaltiesRouter.post("/:id/waive", requireRole("ADMIN"), validate(z.object({ expectedVersion, reason: z.string().min(1) })), requireUnlockedMonthForPenaltyParam(), requireReview, async (req, res, next) => {
  try {
    const result = await withTransaction(async (client) => {
      const idem = await runIdempotent(client, req, `POST /api/penalties/${req.params.id}/waive`, async () => {
        const penalty = (await client.query(`SELECT p.*, ${versionColumn} FROM penalties p WHERE p.id = $1 FOR UPDATE`, [req.params.id])).rows[0];
        if (!penalty) throw notFound("Penalty not found");
        checkReviewedVersion(penalty, req.body);
        if (["PAID", "CONVERTED_TO_LOAN", "WAIVED", "REVERSED"].includes(penalty.status)) {
          throw conflict("This penalty cannot be waived");
        }
        const outstanding = remainingPenalty(penalty).toNumber();
        let waiverLedger = null;
        if (outstanding > 0) {
          waiverLedger = await postLedger(client, {
            cycleId: penalty.cycle_id,
            cycleMonthId: penalty.cycle_month_id,
            cycleMemberId: penalty.cycle_member_id,
            transactionType: "ADMIN_ADJUSTMENT",
            amount: outstanding,
            description: `Penalty waived: ${req.body.reason}`,
            sourceTable: "penalties",
            sourceId: penalty.id,
            postedBy: req.user.id,
            entries: [
              { accountType: "ADJUSTMENT", debit: outstanding },
              { accountType: "PENALTY", credit: outstanding },
            ],
          });
        }
        const { rows } = await client.query(
          "UPDATE penalties SET status = 'WAIVED', notes = $2, updated_at = now() WHERE id = $1 RETURNING *",
          [req.params.id, req.body.reason]
        );
        await audit(client, {
          actorUserId: req.user.id,
          action: "UPDATE",
          entityTable: "penalties",
          entityId: rows[0].id,
          beforeData: penalty,
          afterData: { ...rows[0], waiverLedgerTransactionId: waiverLedger?.id || null },
          reason: req.body.reason,
          req,
        });
        await enqueueActivity(client, {
          type: "PENALTY_WAIVED", cycleId: penalty.cycle_id, cycleMonthId: penalty.cycle_month_id,
          cycleMemberId: penalty.cycle_member_id, sourceTable: "penalties", sourceId: penalty.id,
          metadata: { amount: outstanding },
        });
        return { status: 200, body: { data: rows[0] } };
      });
      return idem;
    });
    if (result.replayed) res.set("Idempotency-Replayed", "true");
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

penaltiesRouter.post("/:id/reverse", requireRole("ADMIN"), validate(z.object({ expectedVersion, reason: z.string().min(1) })), requireUnlockedMonthForPenaltyParam(), requireReview, async (req, res, next) => {
  try {
    const result = await withTransaction(async (client) => {
      const idem = await runIdempotent(client, req, `POST /api/penalties/${req.params.id}/reverse`, async () => {
        const penalty = (await client.query(`SELECT p.*, ${versionColumn} FROM penalties p WHERE p.id = $1 FOR UPDATE`, [req.params.id])).rows[0];
        if (!penalty) throw notFound("Penalty not found");
        checkReviewedVersion(penalty, req.body);
        if (penalty.status !== "ASSESSED" || Number(penalty.amount_paid) > 0 || penalty.converted_loan_disbursement_id) {
          throw conflict("Only unpaid assessed penalties with no conversion can be reversed");
        }
        if (!penalty.assessment_ledger_transaction_id) throw conflict("Penalty has no assessment ledger transaction to reverse");

        const reversal = await reverseLedgerTransaction(client, {
          ledgerTransactionId: penalty.assessment_ledger_transaction_id,
          assessmentId: penalty.id,
          reason: req.body.reason,
          postedBy: req.user.id,
        });
        const { rows } = await client.query(
          "UPDATE penalties SET status = 'REVERSED', notes = $2, updated_at = now() WHERE id = $1 RETURNING *",
          [penalty.id, req.body.reason]
        );
        await audit(client, {
          actorUserId: req.user.id,
          action: "REVERSE",
          entityTable: "penalties",
          entityId: rows[0].id,
          beforeData: penalty,
          afterData: { ...rows[0], reversalLedgerTransactionId: reversal.reversal.id },
          reason: req.body.reason,
          req,
        });
        await enqueueActivity(client, {
          type: "PENALTY_REVERSED", cycleId: penalty.cycle_id, cycleMonthId: penalty.cycle_month_id,
          cycleMemberId: penalty.cycle_member_id, sourceTable: "penalties", sourceId: penalty.id,
          metadata: { amount: penalty.amount_assessed },
        });
        return { status: 200, body: { data: rows[0] } };
      });
      return idem;
    });
    if (result.replayed) res.set("Idempotency-Replayed", "true");
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});
