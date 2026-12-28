import { enqueueActivity } from "../../services/notificationOutbox.js";
import { financialWrite } from "../../services/idempotencyService.js";
import express from "express";
import { z } from "zod";
import { query, withTransaction } from "../../db/pool.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { audit } from "../../services/auditService.js";
import {
  buildShareoutPreview,
  calculateGroupSurplusSchedule,
  getShareout,
  getShareoutReadiness,
  postShareout,
} from "../../services/shareoutService.js";
import { forbidden, notFound } from "../../utils/httpError.js";

export const shareoutRouter = express.Router();
shareoutRouter.use(requireAuth);

function isPrivileged(user) {
  return ["ADMIN", "AUDITOR"].includes(user.role);
}

async function ensureMemberCanReadCycle(req, cycleId) {
  if (isPrivileged(req.user)) return null;
  const result = await query(
    `SELECT cm.id AS cycle_member_id
     FROM cycle_members cm
     JOIN members m ON m.id = cm.member_id
     WHERE cm.cycle_id = $1 AND m.user_id = $2
     LIMIT 1`,
    [cycleId, req.user.id]
  );
  if (!result.rows[0]) throw forbidden("You can only access shareout records for your own cycle");
  return result.rows[0].cycle_member_id;
}

async function resolveCycleId(req) {
  if (req.query.cycleId) return req.query.cycleId;
  const cycle = await query(
    `SELECT c.id
     FROM cycles c
     ORDER BY CASE c.status WHEN 'ACTIVE' THEN 1 WHEN 'CLOSED' THEN 2 ELSE 3 END, c.created_at DESC
     LIMIT 1`
  );
  return cycle.rows[0]?.id || null;
}

// Read-only cycle context. These ledger figures are never added to settlement amounts.
shareoutRouter.get("/review", requireRole("ADMIN", "AUDITOR"), async (req, res, next) => {
  try {
    const cycleId = z.string().uuid().parse(req.query.cycleId);
    const [readiness, ledger] = await Promise.all([
      getShareoutReadiness(query, cycleId),
      // Group once per cycle member so credits never offset another member's debt.
      query(`SELECT
        SUM(principal) AS principal,
        SUM(savings_interest) AS savings_interest,
        SUM(loan_interest) AS loan_interest,
        SUM(loan_interest_paid) AS loan_interest_paid,
        SUM(common_interest) AS common_interest,
        SUM(common_interest_paid) AS common_interest_paid,
        SUM(penalties_paid) AS penalties_paid,
        SUM(expenses) AS expenses,
        SUM(posted) AS posted,
        SUM(GREATEST(0, COALESCE(common_interest_paid,0)-COALESCE(common_interest,0))) AS excess_paid,
        COUNT(*) FILTER (WHERE COALESCE(common_interest_paid,0)>COALESCE(common_interest,0)) AS excess_members,
        SUM(GREATEST(0, COALESCE(common_interest,0)-COALESCE(common_interest_paid,0))) AS still_due,
        SUM(penalties_assessed) AS penalties_assessed,
        (SELECT COUNT(*) FROM cycle_members WHERE cycle_id=$1 AND status='ACTIVE') AS active_members,
        COUNT(*) FILTER (WHERE membership_paid>0 AND cycle_member_id IS NOT NULL) AS fee_payers
      FROM (
        SELECT lt.cycle_member_id,
        SUM(amount) FILTER (WHERE transaction_type='MEMBERSHIP_FEE_PAYMENT') AS membership_paid,
        SUM(amount) FILTER (WHERE transaction_type='PENALTY_ASSESSMENT') AS penalties_assessed,
        SUM(amount) FILTER (WHERE transaction_type='SAVINGS_DEPOSIT') AS principal,
        SUM(amount) FILTER (WHERE transaction_type='SAVINGS_INTEREST') AS savings_interest,
        SUM(amount) FILTER (WHERE transaction_type='LOAN_INTEREST_ASSESSMENT') AS loan_interest,
        SUM(amount) FILTER (WHERE transaction_type='LOAN_INTEREST_REPAYMENT') AS loan_interest_paid,
        SUM(amount) FILTER (WHERE transaction_type='COMMON_INTEREST_ASSESSMENT') AS common_interest,
        SUM(amount) FILTER (WHERE transaction_type='COMMON_INTEREST_PAYMENT') AS common_interest_paid,
        SUM(amount) FILTER (WHERE transaction_type='PENALTY_PAYMENT') AS penalties_paid,
        SUM(amount) FILTER (WHERE transaction_type='GROUP_EXPENSE') AS expenses,
        SUM(amount) FILTER (WHERE transaction_type='SHAREOUT_POSTING') AS posted
        FROM ledger_transactions lt
        WHERE lt.cycle_id=$1 AND NOT lt.is_reversal
          AND NOT EXISTS (SELECT 1 FROM ledger_transactions rev WHERE rev.reversed_transaction_id=lt.id)
        GROUP BY lt.cycle_member_id
      ) balances`, [cycleId]),
    ]);
    res.json({data: {readiness, ledger: ledger.rows[0]}});
  } catch (error) {
    next(error);
  }
});

shareoutRouter.get("/surplus", async (req, res, next) => {
  try {
    const cycleId = await resolveCycleId(req);
    if (!cycleId) return res.json({ data: { cycle: null, rows: [], totals: {} } });
    await ensureMemberCanReadCycle(req, cycleId);
    const data = await calculateGroupSurplusSchedule(query, { cycleId, persist: false });
    res.json({ data });
  } catch (error) {
    next(error);
  }
});

shareoutRouter.get("/", async (req, res, next) => {
  try {
    const cycleId = await resolveCycleId(req);
    if (!cycleId) return res.json({ data: null });
    const cycleMemberId = await ensureMemberCanReadCycle(req, cycleId);
    const data = await getShareout(query, {
      cycleId,
      cycleMemberId: isPrivileged(req.user) ? req.query.cycleMemberId || null : cycleMemberId,
    });
    res.json({ data });
  } catch (error) {
    next(error);
  }
});

shareoutRouter.post("/preview", requireRole("ADMIN"), validate(z.object({
  cycleId: z.string().uuid(),
})), async (req, res, next) => {
  try {
    const result = await withTransaction(async (client) => {
      const preview = await buildShareoutPreview(client, {
        cycleId: req.body.cycleId,
        generatedBy: req.user.id,
        persist: true,
      });
      await audit(client, {
        actorUserId: req.user.id,
        action: "CREATE",
        entityTable: "cycle_shareouts",
        entityId: preview.shareout?.id,
        afterData: preview.shareout,
        reason: "Shareout preview generated",
        req,
      });
      return preview;
    });
    res.status(201).json({ data: result });
  } catch (error) {
    next(error);
  }
});

shareoutRouter.post("/post", requireRole("ADMIN"), validate(z.object({
  cycleId: z.string().uuid(),
  notes: z.string().optional().nullable(),
})), async (req, res, next) => {
  try {
    const result = await financialWrite(req, res, async (client) => {
      const posted = await postShareout(client, {
        cycleId: req.body.cycleId,
        postedBy: req.user.id,
        notes: req.body.notes || null,
        req,
        auditFn: audit,
      });
      await enqueueActivity(client, {
        type: "SHAREOUT_POSTED", cycleId: req.body.cycleId, sourceTable: "cycle_shareouts",
        sourceId: posted.shareout.id,
      });
      return posted;
    });
    res.json({ data: result });
  } catch (error) {
    next(error);
  }
});

shareoutRouter.get("/:shareoutId/members/:cycleMemberId", async (req, res, next) => {
  try {
    const shareout = await query("SELECT * FROM cycle_shareouts WHERE id = $1", [req.params.shareoutId]);
    if (!shareout.rows[0]) throw notFound("Shareout not found");
    const allowedCycleMemberId = await ensureMemberCanReadCycle(req, shareout.rows[0].cycle_id);
    if (!isPrivileged(req.user) && allowedCycleMemberId !== req.params.cycleMemberId) {
      throw forbidden("You can only access your own shareout detail");
    }
    const data = await getShareout(query, {
      shareoutId: req.params.shareoutId,
      cycleMemberId: req.params.cycleMemberId,
    });
    res.json({ data: data?.members?.[0] || null });
  } catch (error) {
    next(error);
  }
});
