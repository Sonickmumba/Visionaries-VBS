import { csvEscape } from "../../utils/csv.js";
import express from "express";
import { query } from "../../db/pool.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";

export const auditRouter = express.Router();
auditRouter.use(requireAuth, requireRole("ADMIN", "AUDITOR"));

function sendCsv(res, { filename, rows }) {
  const columns = Object.keys(rows[0] || {});
  const csv = [
    columns.join(","),
    ...rows.map((row) => columns.map((column) => csvEscape(row[column])).join(",")),
  ].join("\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}.csv"`);
  return res.send(csv);
}

function pagination(queryParams) {
  const page = Math.max(1, Number.parseInt(queryParams.page || "1", 10) || 1);
  const limit = Math.min(250, Math.max(1, Number.parseInt(queryParams.limit || "250", 10) || 250));
  return { page, limit, offset: (page - 1) * limit };
}

auditRouter.get("/", async (req, res, next) => {
  try {
    const { page, limit, offset } = pagination(req.query);
    const section = String(req.query.section || "logs").toLowerCase();
    const params = [];
    const where = [];
    const financial = "al.entity_table ~* '(ledger|savings|loan|penalt|repayment|declaration|interest|expense|closing|shareout|allocation|contribution|payment|disbursement)'";
    if (req.query.category === "financial") where.push(financial);
    if (req.query.category === "administrative") where.push("NOT " + financial);
    if (req.query.action) {
      params.push(req.query.action);
      where.push(`al.action = $${params.length}`);
    }
    if (req.query.entityTable) {
      params.push(req.query.entityTable);
      where.push(`al.entity_table = $${params.length}`);
    }
    if (req.query.entityId) {
      params.push(req.query.entityId);
      where.push(`al.entity_id = $${params.length}`);
    }
    if (req.query.actorUserId) {
      params.push(req.query.actorUserId);
      where.push(`al.actor_user_id = $${params.length}`);
    }
    if (req.query.actorEmail) {
      params.push(`%${String(req.query.actorEmail).toLowerCase()}%`);
      where.push(`LOWER(u.email) LIKE $${params.length}`);
    }
    if (req.query.reason) {
      params.push(`%${String(req.query.reason).toLowerCase()}%`);
      where.push(`LOWER(COALESCE(al.reason,'')) LIKE $${params.length}`);
    }
    if (req.query.search) {
      params.push(`%${String(req.query.search).toLowerCase()}%`);
      where.push(`(
        LOWER(COALESCE(al.reason,'')) LIKE $${params.length}
        OR al.entity_id::text LIKE $${params.length}
        OR al.after_data->>'ledger_transaction_id' LIKE $${params.length}
        OR al.before_data->>'ledger_transaction_id' LIKE $${params.length}
        OR al.after_data->>'id' LIKE $${params.length}
        OR LOWER(COALESCE(al.entity_table,'')) LIKE $${params.length}
        OR LOWER(COALESCE(u.email,'')) LIKE $${params.length}
      )`);
    }
    if (req.query.dateFrom) {
      params.push(req.query.dateFrom);
      where.push(`al.created_at::date >= $${params.length}`);
    }
    if (req.query.dateTo) {
      params.push(req.query.dateTo);
      where.push(`al.created_at::date <= $${params.length}`);
    }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const countResult = await query(
      `SELECT COUNT(*)::int AS count, COUNT(*) FILTER (WHERE al.action='LOGIN')::int AS logins
       FROM audit_logs al LEFT JOIN users u ON u.id = al.actor_user_id
       ${whereSql}`,
      params
    );
    const logParams = [...params, limit, offset];
    const { rows } = await query(
      `SELECT al.*, u.email AS actor_email, u.role AS actor_role,
         m.first_name, m.last_name, m.member_code
       FROM audit_logs al LEFT JOIN users u ON u.id = al.actor_user_id
       LEFT JOIN ledger_transactions lt ON al.entity_table='ledger_transactions' AND lt.id=al.entity_id
       LEFT JOIN cycle_members cm ON cm.id=COALESCE(lt.cycle_member_id,
         CASE WHEN al.entity_table='cycle_members' THEN al.entity_id END,
         CASE WHEN COALESCE(al.after_data,al.before_data)->>'cycle_member_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
           THEN (COALESCE(al.after_data,al.before_data)->>'cycle_member_id')::uuid END)
       LEFT JOIN members m ON m.id=cm.member_id
       ${whereSql}
       ORDER BY al.created_at DESC, al.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      logParams
    );
    const overrideWhere = [];
    const overrideParams = [];
    if (req.query.search) {
      overrideParams.push("%" + String(req.query.search) + "%");
      overrideWhere.push("o.target_id::text ILIKE $1");
    }
    if (req.query.entityTable) {
      overrideParams.push(String(req.query.entityTable).toLowerCase());
      overrideWhere.push(`o.target_table = $${overrideParams.length}`);
    }
    if (req.query.entityId) {
      overrideParams.push(req.query.entityId);
      overrideWhere.push(`o.target_id = $${overrideParams.length}`);
    }
    if (req.query.actorUserId) {
      overrideParams.push(req.query.actorUserId);
      overrideWhere.push(`o.approved_by = $${overrideParams.length}`);
    }
    if (req.query.reason) {
      overrideParams.push(`%${String(req.query.reason).toLowerCase()}%`);
      overrideWhere.push(`LOWER(o.reason) LIKE $${overrideParams.length}`);
    }
    if (req.query.dateFrom) {
      overrideParams.push(req.query.dateFrom);
      overrideWhere.push(`o.created_at::date >= $${overrideParams.length}`);
    }
    if (req.query.dateTo) {
      overrideParams.push(req.query.dateTo);
      overrideWhere.push(`o.created_at::date <= $${overrideParams.length}`);
    }
    const overrideWhereSql = overrideWhere.length ? `WHERE ${overrideWhere.join(" AND ")}` : "";
    const overrides = await query(
      `SELECT o.*, COUNT(*) OVER()::int AS matched_count, u.email AS approved_by_email,
        c.name AS cycle_name,
        cm.month_number
       FROM overrides o
       LEFT JOIN users u ON u.id = o.approved_by
       LEFT JOIN cycles c ON c.id = o.cycle_id
       LEFT JOIN cycle_months cm ON cm.id = o.cycle_month_id
       ${overrideWhereSql}
       ORDER BY o.created_at DESC, o.id DESC LIMIT $${overrideParams.length+1} OFFSET $${overrideParams.length+2}`,
      [...overrideParams, limit, section === "overrides" ? offset : 0]
    );
    const reversalWhere = [];
    const reversalParams = [];
    if (req.query.search) {
      reversalParams.push("%" + String(req.query.search) + "%");
      reversalWhere.push("(lt.id::text ILIKE $1 OR lt.reversed_transaction_id::text ILIKE $1 OR lt.source_id::text ILIKE $1)");
    }
    if (req.query.entityId) {
      reversalParams.push(req.query.entityId);
      reversalWhere.push(`(lt.id = $${reversalParams.length} OR lt.reversed_transaction_id = $${reversalParams.length})`);
    }
    if (req.query.actorUserId) {
      reversalParams.push(req.query.actorUserId);
      reversalWhere.push(`lt.posted_by = $${reversalParams.length}`);
    }
    if (req.query.dateFrom) {
      reversalParams.push(req.query.dateFrom);
      reversalWhere.push(`lt.posted_at::date >= $${reversalParams.length}`);
    }
    if (req.query.dateTo) {
      reversalParams.push(req.query.dateTo);
      reversalWhere.push(`lt.posted_at::date <= $${reversalParams.length}`);
    }
    const reversalWhereSql = reversalWhere.length ? `AND ${reversalWhere.join(" AND ")}` : "";
    const reversals = await query(
      `SELECT lt.*, COUNT(*) OVER()::int AS matched_count, u.email AS posted_by_email,
        c.name AS cycle_name,
        cmn.month_number,
        m.member_code, m.first_name, m.last_name
       FROM ledger_transactions lt
       LEFT JOIN users u ON u.id = lt.posted_by
       LEFT JOIN cycles c ON c.id = lt.cycle_id
       LEFT JOIN cycle_months cmn ON cmn.id = lt.cycle_month_id
       LEFT JOIN cycle_members cm ON cm.id = lt.cycle_member_id
       LEFT JOIN members m ON m.id = cm.member_id
       WHERE (lt.is_reversal = TRUE OR lt.reversed_transaction_id IS NOT NULL OR lt.reversal_reason IS NOT NULL)
       ${reversalWhereSql}
       ORDER BY lt.posted_at DESC, lt.id DESC LIMIT $${reversalParams.length+1} OFFSET $${reversalParams.length+2}`
      ,
      [...reversalParams, limit, section === "reversals" ? offset : 0]
    );
    const totals = {
      logs: countResult.rows[0]?.count || 0,
      overrides: overrides.rows[0]?.matched_count ?? overrides.rows.length,
      reversals: reversals.rows[0]?.matched_count ?? reversals.rows.length,
      logins: countResult.rows[0]?.logins ?? rows.filter((row) => row.action === "LOGIN").length,
    };
    if (String(req.query.format || "").toLowerCase() === "csv") {
      const exportRows = section === "overrides" ? overrides.rows : section === "reversals" ? reversals.rows : rows;
      return sendCsv(res, { filename: `audit-${section}`, rows: exportRows });
    }
    const total = ["overrides","reversals"].includes(section) ? totals[section] : totals.logs;
    res.json({
      data: rows,
      overrides: overrides.rows,
      reversals: reversals.rows,
      totals,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    next(error);
  }
});
