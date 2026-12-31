import { membershipReconciliation } from "../../services/membershipReconciliation.js";
import { memberImpact, requireCurrentImpact } from "../../services/memberImpact.js";
import express from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { query, withTransaction } from "../../db/pool.js";
import { requireRole } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { audit } from "../../services/auditService.js";
import { sendAccountInvitation } from "../../services/emailVerificationService.js";
import { revokeStreams } from "../../services/notificationService.js";
import { conflict, notFound } from "../../utils/httpError.js";

export const access = express.Router();
const admin = requireRole("ADMIN");
const handle = fn => (req, res, next) => fn(req, res).catch(next);
const uuid = z.string().uuid();
const record = (client, req, id, reason, memberId) => audit(client, {
  actorUserId: req.user.id, action: "UPDATE", entityTable: "users", entityId: id,
  afterData: { memberId }, reason, req,
});

access.get("/reconciliation", admin, handle(async (req,res) => {
  const after = uuid.optional().parse(req.query.after);
  res.set("Cache-Control","no-store").json(await membershipReconciliation(query,after));
}));

access.get("/unlinked", admin, handle(async (req, res) => {
  const term = z.string().trim().min(1).max(100).parse(req.query.search);
  const { rows } = await query(
    `SELECT id,first_name,last_name,phone,member_code FROM members
     WHERE is_active AND user_id IS NULL
       AND (first_name ILIKE $1 OR last_name ILIKE $1 OR member_code ILIKE $1)
     ORDER BY last_name,first_name,id LIMIT 20`, [term + "%"]);
  res.json({ data: rows });
}));

access.get("/applications", admin, handle(async (req, res) => {
  const after = uuid.optional().parse(req.query.after);
  const { rows } = await query(
    `SELECT u.id,u.email,u.application_profile AS profile,u.email_verified_at,
       m.id AS member_id, m.member_code, m.first_name, m.last_name, m.phone,
       (SELECT COUNT(*)::int FROM users WHERE membership_state='PENDING' AND email_verified_at IS NOT NULL) AS pending_count
     FROM users u LEFT JOIN members m ON m.user_id=u.id
     WHERE membership_state='PENDING' AND email_verified_at IS NOT NULL AND u.id>$1
     ORDER BY u.id LIMIT 26`, [after || "00000000-0000-0000-0000-000000000000"]);
  res.json({ pendingCount: rows[0]?.pending_count ?? (after ? null : 0), data: rows.slice(0,25), next: rows.length > 25 ? rows[24].id : null });
}));

access.post("/applications/:id", admin, validate(z.object({
  decision: z.enum(["approve","reject"]), memberId: uuid.optional(),
})), handle(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const approve = req.body.decision === "approve";
  const data = await withTransaction(async client => {
    const { rows: [user] } = await client.query(
      `SELECT application_profile FROM users WHERE id=$1 AND role='MEMBER'
       AND membership_state='PENDING' AND email_verified_at IS NOT NULL FOR UPDATE`, [id]);
    if (!user) throw conflict("This application is no longer awaiting review");
    const linked = (await client.query("SELECT id,is_active FROM members WHERE user_id=$1 FOR UPDATE", [id])).rows[0];
    let memberId = linked?.id;
    if (approve) {
      if (user.application_profile.requiresLink && !linked && !req.body.memberId) {
        throw conflict("Link this existing login to an active profile first");
      }
      if (linked && (!linked.is_active || (req.body.memberId && req.body.memberId !== linked.id))) {
        throw conflict("Check the linked membership before approval");
      }
      if (!linked && req.body.memberId) {
        const result = await client.query(
          "UPDATE members SET user_id=$1,updated_at=now() WHERE id=$2 AND user_id IS NULL AND is_active RETURNING id",
          [id,req.body.memberId]);
        if (!result.rowCount) throw conflict("Member is inactive or already linked");
        memberId = result.rows[0].id;
      } else if (!linked) {
        const { firstName, lastName, phone } = user.application_profile;
        memberId = (await client.query(
          "INSERT INTO members (user_id,first_name,last_name,phone) VALUES ($1,$2,$3,$4) RETURNING id",
          [id,firstName,lastName,phone])).rows[0].id;
      }
    }
    const state = approve ? "APPROVED" : "REJECTED";
    await client.query(
      "UPDATE users SET membership_state=$2,is_active=$3,application_profile=NULL,updated_at=now() WHERE id=$1",
      [id,state,approve]);
    await record(client,req,id,"Membership " + state,memberId);
    return { state, memberId };
  });
  res.json({ data });
}));

access.post("/:memberId/invite", admin, validate(z.object({ email: z.string().email().max(254) })),
  handle(async (req, res) => {
    const memberId = uuid.parse(req.params.memberId);
    const email = req.body.email.toLowerCase();
    const data = await withTransaction(async client => {
      const { rows: [member] } = await client.query(
        "SELECT user_id FROM members WHERE id=$1 AND is_active FOR UPDATE",[memberId]);
      if (!member) throw notFound("Active member not found");
      let user;
      if (member.user_id) {
        user = (await client.query(
          `SELECT id,email FROM users WHERE id=$1 AND email=$2 AND role='MEMBER'
           AND membership_state='APPROVED' AND invited_at IS NOT NULL
           AND invitation_accepted_at IS NULL AND email_verified_at IS NULL FOR UPDATE`,
          [member.user_id,email])).rows[0];
        if (!user) throw conflict("This member already has a linked account");
      } else {
        // No usable password until the invited owner chooses one.
        user = (await client.query(
          `INSERT INTO users(email,password_hash,role,is_active,invited_by,invited_at)
           VALUES ($1,$2,'MEMBER',false,$3,now()) ON CONFLICT(email) DO NOTHING RETURNING id,email`,
          [email,randomBytes(32).toString("hex"),req.user.id])).rows[0];
        if (!user) throw conflict("Email already registered. Check membership applications and linked accounts.");
        await client.query("UPDATE members SET user_id=$1,updated_at=now() WHERE id=$2",[user.id,memberId]);
      }
      const { delivery } = await sendAccountInvitation(client,{ user,role:"MEMBER",invitedBy:req.user.id,req });
      await record(client,req,user.id,"Member invitation",memberId);
      return { invitationDelivery: delivery };
    });
    res.json({ data });
  }));

access.get("/:memberId/impact", admin, handle(async (req, res) => {
  res.set("Cache-Control","no-store").json({data:await memberImpact({query},uuid.parse(req.params.memberId))});
}));

const review = validate(z.object({
  reason:z.string().trim().min(1).max(500),
  revision:z.string().length(64),
  acknowledgeParticipation:z.boolean().optional(),
}));

access.post("/:memberId/suspend-login", admin, review, handle(async (req,res) => {
  const userId = await withTransaction(async client => {
    const impact = await memberImpact(client,uuid.parse(req.params.memberId),true);
    requireCurrentImpact(impact,req.body.revision);
    const id = impact.member.user_id;
    const result = await client.query(
      "UPDATE users SET is_active=false,suspended_by_membership=false,updated_at=now() WHERE id=$1 AND role='MEMBER' AND is_active",
      [id]);
    if (!result.rowCount) throw conflict("No enabled member login to suspend.");
    await client.query("UPDATE auth_email_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL",[id]);
    await audit(client,{actorUserId:req.user.id,action:"UPDATE",entityTable:"users",entityId:id,
      beforeData:{is_active:true},afterData:{is_active:false,memberId:impact.member.id},reason:req.body.reason,req});
    return id;
  });
  await revokeStreams(userId);
  res.json({data:{login_active:false}});
}));

for (const action of ["activate","deactivate"]) {
  access.post("/:memberId/" + action, admin, review, handle(async (req, res) => {
    const active = action === "activate";
    const member = await withTransaction(async client => {
      const impact = await memberImpact(client,uuid.parse(req.params.memberId),true);
      requireCurrentImpact(impact,req.body.revision);
      if (impact.member.is_active === active) throw conflict("Membership already has this status.");
      if (active && !req.body.acknowledgeParticipation)
        throw conflict("Confirm the login and share-out effects before reactivating membership.");
      if (!active && impact.cycles.some(c => c.has_participation ?? c.status === "ACTIVE") && !req.body.acknowledgeParticipation) {
        throw conflict("Confirm that existing cycle participation and charges will continue.");
      }
      const { rows: [row] } = await client.query(
        "UPDATE members SET is_active=$2,updated_at=now() WHERE id=$1 RETURNING *",
        [uuid.parse(req.params.memberId),active]);
      if (!row) throw notFound("Member not found");
      if (row.user_id) {
        const user = (await client.query(
          "SELECT role,updated_at::text AS login_version FROM users WHERE id=$1 FOR UPDATE",[row.user_id])).rows[0];
        if (!user || user.login_version !== impact.member.login_version)
          throw conflict("Login changed. Reopen the review before confirming.");
        if (user.role !== "MEMBER") throw conflict("Manage staff access through user settings first");
        // Never restore an account disabled separately by an administrator.
        await client.query(
          `UPDATE users SET is_active=$2,suspended_by_membership=NOT $2,updated_at=now()
           WHERE id=$1 AND (($2 AND suspended_by_membership AND membership_state='APPROVED') OR (NOT $2 AND is_active))`,
          [row.user_id,active]);
        if (!active) {
          await client.query("UPDATE auth_email_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL",[row.user_id]);
        }
      }
      await audit(client,{ actorUserId:req.user.id,action:"UPDATE",entityTable:"members",entityId:row.id,
        beforeData:{is_active:!active},afterData:{is_active:active,acknowledged:!!req.body.acknowledgeParticipation,
          activeEnrolments:impact.cycles.filter(c => c.status === "ACTIVE").map(c=>c.id)},reason:req.body.reason,req });
      return row;
    });
    if (!active && member.user_id) await revokeStreams(member.user_id);
    res.json({ data:member });
  }));
}
