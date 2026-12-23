import express from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { query, withTransaction } from "../../db/pool.js";
import { env } from "../../config/env.js";
import { audit } from "../../services/auditService.js";
import { runIdempotent } from "../../services/idempotencyService.js";
import { conflict } from "../../utils/httpError.js";

// Attach after role and body validation. Only the original business route can
// execute a review, so approval cannot bypass its current financial checks.
export async function requireReview(req, res, next) {
  if (!env.dualApproval) {
    if (req.headers["x-review-id"]) return next(conflict("Review mode is disabled"));
    return next();
  }
  try {
    if (req.params.id) z.string().uuid().parse(req.params.id);
    const path = req.baseUrl.slice(4).toLowerCase() + req.route.path.replace(":id", req.params.id).replace(/^\/$/, "");
    const review = req.get("X-Review-Id");
    if (review) {
      req.review = { id: z.string().uuid().parse(review), path };
      return next();
    }
    const result = await withTransaction(client => runIdempotent(client, req, "REQUEST " + path, async () => {
      const { rows: [item] } = await client.query(
        "INSERT INTO financial_reviews(maker,path,payload) VALUES ($1,$2,$3) RETURNING *",
        [req.user.id, path, req.body]);
      await audit(client, { actorUserId: req.user.id, action: "CREATE", entityTable: "financial_reviews",
        entityId: item.id, afterData: item, req });
      return { status: 202, body: { reviewId: item.id, message: "Awaiting a second administrator in Settings → Approvals. No funds have moved." } };
    }));
    res.status(202).json(result.body);
  } catch (error) { next(error); }
}

export const reviewsRouter = express.Router();
reviewsRouter.use(requireAuth, requireRole("ADMIN"));
reviewsRouter.get("/queues", async (_req, res, next) => {
  try {
    const { rows } = await query(`WITH active AS (
        SELECT id, name FROM cycles WHERE status='ACTIVE' ORDER BY created_at DESC LIMIT 1
      ), period AS (
        SELECT id, month_number FROM cycle_months WHERE cycle_id=(SELECT id FROM active)
        ORDER BY CASE status WHEN 'DECLARATION_PERIOD' THEN 1 WHEN 'OPEN' THEN 2 ELSE 3 END,
          month_number LIMIT 1
      )
      SELECT (SELECT id FROM active) AS cycle_id, (SELECT name FROM active) AS cycle_name,
        (SELECT id FROM period) AS month_id, (SELECT month_number FROM period) AS month_number,
        (SELECT count(*) FROM declarations WHERE cycle_month_id=(SELECT id FROM period)
          AND status IN ('SUBMITTED','LATE')) AS declarations,
        (SELECT count(*) FROM loan_requests WHERE cycle_id=(SELECT id FROM active) AND status='PENDING') AS loans,
        (SELECT count(*) FROM expenses WHERE cycle_month_id=(SELECT id FROM period) AND status='PENDING') AS expenses,
        (SELECT count(*) FROM users WHERE membership_state='PENDING' AND email_verified_at IS NOT NULL) AS applications,
        (SELECT count(*) FROM financial_reviews WHERE status='PENDING' AND expires_at>now()) AS reviews`);
    res.json({ data: rows[0] });
  } catch (error) { next(error); }
});

reviewsRouter.get("/", async (req, res, next) => {
  try {
    const page = z.coerce.number().int().min(1).max(100000).default(1).parse(req.query.page);
    const { rows } = await query(`SELECT r.*, u.email, r.maker <> $1 AS can_review,
        coalesce(m.first_name || ' ' || m.last_name, m.member_code) AS member,
        coalesce(t.amount,p.amount_assessed - p.amount_paid) AS recorded_amount, t.transaction_type
      FROM financial_reviews r JOIN users u ON u.id=r.maker
      LEFT JOIN ledger_transactions t ON t.id=CASE WHEN r.path LIKE '/ledger/%' THEN split_part(r.path,'/',3)::uuid END
      LEFT JOIN penalties p ON p.id=CASE WHEN r.path LIKE '/penalties/%' THEN split_part(r.path,'/',3)::uuid END
      LEFT JOIN cycle_members cm ON cm.id=coalesce(t.cycle_member_id,p.cycle_member_id,(r.payload->>'cycleMemberId')::uuid)
      LEFT JOIN members m ON m.id=cm.member_id
      WHERE r.status='PENDING' AND r.expires_at>now() ORDER BY r.created_at,r.id LIMIT 101 OFFSET $2`, [req.user.id,(page-1)*100]);
    res.json({ data: rows.slice(0,100), hasMore: rows.length>100, enabled: env.dualApproval });
  } catch (error) { next(error); }
});
reviewsRouter.post("/:id/reject", async (req, res, next) => {
  try {
    const id = z.string().uuid().parse(req.params.id);
    await withTransaction(async client => {
      const result = await client.query(`UPDATE financial_reviews SET status='REJECTED',checker=$1,decided_at=now()
        WHERE id=$2 AND maker<>$1 AND status='PENDING' AND expires_at>now()`, [req.user.id,id]);
      if (!result.rowCount) throw conflict("Review unavailable or you submitted it");
      await audit(client, { actorUserId: req.user.id, action: "REJECT", entityTable: "financial_reviews", entityId: id, req });
    });
    res.json({ rejected: true });
  } catch (error) { next(error); }
});
