import { audit } from "./auditService.js";
import { withTransaction } from "../db/pool.js";
import { createHash } from "node:crypto";
import { badRequest, conflict } from "../utils/httpError.js";

export function idempotencyKeyFromRequest(req) {
  return req.headers?.["idempotency-key"] || req.headers?.["x-idempotency-key"] || null;
}

export function requestHash(body = {}) {
  return createHash("sha256").update(JSON.stringify(sortObject(body))).digest("hex");
}

function sortObject(value) {
  if (Array.isArray(value)) return value.map(sortObject);
  if (value && typeof value === "object") {
    return Object.keys(value).sort().reduce((acc, key) => {
      acc[key] = sortObject(value[key]);
      return acc;
    }, {});
  }
  return value;
}

export async function runIdempotent(client, req, route, work) {
  const key = idempotencyKeyFromRequest(req);
  if (!key?.trim() || key.length > 128) throw badRequest("Idempotency-Key is required (maximum 128 characters)");

  const actorUserId = req.user?.id || null;
  const hash = requestHash(req.body || {});
  if (req.review) route += " review " + req.review.id;
  // Separate statements ensure a waiting retry sees the committed response at READ COMMITTED.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    JSON.stringify([actorUserId, route, key]),
  ]);
  const existing = await client.query(
    `SELECT response_status, response_body, request_hash
     FROM idempotency_keys
     WHERE actor_user_id = $1 AND route = $2 AND key = $3
     LIMIT 1`,
    [actorUserId, route, key]
  );
  if (existing.rows[0]) {
    if (existing.rows[0].request_hash !== hash) {
      throw conflict("Idempotency key has already been used with a different request body");
    }
    return {
      status: existing.rows[0].response_status,
      body: existing.rows[0].response_body,
      replayed: true,
    };
  }

  if (req.review) {
    const approved = await client.query(
      `UPDATE financial_reviews r SET status='APPROVED', checker=$1, decided_at=now()
       FROM users u WHERE r.id=$2 AND r.path=$3 AND r.payload=$4::jsonb
       AND r.status='PENDING' AND r.expires_at>now() AND r.maker<>$1
       AND u.id=r.maker AND u.role='ADMIN' AND u.is_active AND u.email_verified_at IS NOT NULL`,
      [actorUserId, req.review.id, req.review.path, req.body]);
    if (!approved.rowCount) throw conflict("Review unavailable, changed, expired or submitted by you");
    await audit(client, { actorUserId, action: "APPROVE", entityTable: "financial_reviews",
      entityId: req.review.id, afterData: { path: req.review.path, key }, req });
  }
  const result = await work();
  const status = result.status || 201;
  const body = result.body || result;
  await client.query(
    `INSERT INTO idempotency_keys (key, actor_user_id, route, request_hash, response_status, response_body)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [key, actorUserId, route, hash, status, JSON.stringify(body)]
  );
  return { status, body, replayed: false };
}

export async function financialWrite(req, res, work) {
  const route = `${req.method} ${req.baseUrl}${req.path.replace(/\/$/, "")}`.toLowerCase();
  const result = await withTransaction(client => runIdempotent(client, req, route, async () => ({
    status: 200, body: { value: await work(client) },
  })));
  if (result.replayed) res.set("Idempotency-Replayed", "true");
  return result.body.value;
}
