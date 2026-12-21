import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { env } from "../config/env.js";
import { emailConfigured, sendAdminMfaEmail, sendInvitationEmail, sendPasswordResetEmail, sendVerificationEmail } from "./emailDeliveryService.js";

const providers = {
  ADMIN_MFA: sendAdminMfaEmail, ACCOUNT_INVITATION: sendInvitationEmail,
  PASSWORD_RESET: sendPasswordResetEmail, EMAIL_VERIFICATION: sendVerificationEmail,
};
const key = () => Buffer.from(env.authEmailKey, "hex");
const context = job => Buffer.from([job.id,job.user_id,job.kind,job.token_id || job.challenge_id].join("/"));

export async function queueAuthEmail(client, { userId, kind, tokenId, challengeId, expiresAt, message }) {
  const id = randomUUID();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm",key(),iv);
  cipher.setAAD(context({id,user_id:userId,kind,token_id:tokenId,challenge_id:challengeId}));
  const body = cipher.update(JSON.stringify(message),"utf8");
  const payload = Buffer.concat([iv,body,cipher.final(),cipher.getAuthTag()]);
  await client.query(
    `INSERT INTO auth_email_jobs(id,user_id,kind,token_id,challenge_id,expires_at,payload)
     VALUES($1,$2,$3,$4,$5,$6,$7)`, [id,userId,kind,tokenId,challengeId,expiresAt,payload]);
  return { queued:true };
}

function open(job) {
  const data = job.payload;
  const cipher = createDecipheriv("aes-256-gcm",key(),data.subarray(0,12));
  cipher.setAAD(context(job));
  cipher.setAuthTag(data.subarray(-16));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(12,-16)),cipher.final()]).toString());
}

// Lease in one statement. Provider requests never hold a database connection.
const claim = `WITH due AS (
  SELECT id FROM auth_email_jobs WHERE outcome IS NULL AND ready_at<=now()
  ORDER BY priority,ready_at,id LIMIT $1 FOR UPDATE SKIP LOCKED
), claimed AS (
  UPDATE auth_email_jobs j SET attempts=attempts+1,lease=gen_random_uuid(),ready_at=now()+interval '60 seconds'
  FROM due WHERE j.id=due.id RETURNING j.*
)
SELECT j.*,u.email,u.role,
  j.expires_at>now() AND CASE WHEN j.kind='ADMIN_MFA' THEN
    u.is_active AND u.role='ADMIN' AND u.email_verified_at IS NOT NULL AND EXISTS (
      SELECT FROM user_sessions WHERE sess #>> '{pendingAdminMfa,userId}'=u.id::text
      AND sess #>> '{pendingAdminMfa,challengeId}'=j.challenge_id::text AND expire>now())
  ELSE t.user_id=u.id AND t.token_type::text=j.kind AND t.used_at IS NULL AND t.expires_at>now()
    AND CASE j.kind WHEN 'PASSWORD_RESET' THEN u.is_active AND u.email_verified_at IS NOT NULL
      WHEN 'EMAIL_VERIFICATION' THEN u.membership_state='PENDING' AND u.email_verified_at IS NULL
      ELSE u.invitation_accepted_at IS NULL AND u.invited_at IS NOT NULL AND NOT u.suspended_by_membership END
  END AS eligible
FROM claimed j JOIN users u ON u.id=j.user_id LEFT JOIN auth_email_tokens t ON t.id=j.token_id
ORDER BY j.priority,j.created_at`;

async function deliver(job, send) {
  if (!job.eligible) return "cancelled";
  if (job.attempts > 6) return "failed";
  const message = open(job);
  if (message.to !== job.email || (message.role && message.role !== job.role)) return "cancelled";
  try {
    const result = await send(job.kind,{ ...message, jobId:job.id });
    if (!result || result.skipped) throw new Error("Delivery unavailable");
    return "accepted";
  } catch (error) {
    const status = error.details?.providerStatus;
    const transient = !status || [408,409,429].includes(status) || status>=500;
    const retry = transient && job.attempts < 6;
    const reason = status === 403 ? "sender_or_permission" :
      !status || error.details?.code === "application_error" ? "transport_or_provider" : "provider";
    console.warn(JSON.stringify({ event: "auth_email_delivery_error", provider: env.emailProvider, kind: job.kind,
      attempt: job.attempts, reason, status: status || null, retry }));
    return retry ? null : "failed";
  }
}

export async function dispatchAuthEmail(query, send = (kind, message) => providers[kind](message), limit = 4) {
  const { rows } = await query(claim,[limit]);
  if (!rows.length) return 0;
  const results = await Promise.all(rows.map(async job => {
    let outcome;
    try { outcome = await deliver(job, send); }
    catch {
      console.error("Authentication email job processing failed", job.kind);
      outcome = "failed";
    }
    return { id:job.id, lease:job.lease, outcome };
  }));
  await query(`WITH finished AS (
    UPDATE auth_email_jobs j SET outcome=r.outcome, lease=NULL,
      payload=CASE WHEN r.outcome IS NULL THEN j.payload END,
      finished_at=CASE WHEN r.outcome IS NOT NULL THEN now() END,
      ready_at=LEAST(j.expires_at,now()+make_interval(secs=>5*power(2,j.attempts-1)+random()*3))
    FROM jsonb_to_recordset($1::jsonb) r(id uuid,lease uuid,outcome text)
    WHERE j.id=r.id AND j.lease=r.lease RETURNING j.user_id,j.kind,j.outcome
  ) UPDATE users SET email_verification_sent_at=now() WHERE id IN (
    SELECT user_id FROM finished WHERE kind IN ('EMAIL_VERIFICATION','ACCOUNT_INVITATION') AND outcome='accepted'
  )`,[JSON.stringify(results)]);
  return rows.length;
}

export function startAuthEmailWorker(query) {
  if (!env.authEmailWorker || env.nodeEnv==="test") return;
  if (!/^[0-9a-f]{64}$/i.test(env.authEmailKey) || !emailConfigured()) {
    console.error("Authentication email worker paused. Configure AUTH_EMAIL_KEY, EMAIL_FROM and the selected provider API key.");
    return;
  }
  const rate = Number(process.env.AUTH_EMAIL_PER_SECOND || 2);
  if (!Number.isInteger(rate) || rate < 1 || rate > 16) throw new Error("Invalid AUTH_EMAIL_PER_SECOND (1–16)");
  const batch = Math.min(4, rate);
  let cleanupAt = 0;
  async function tick() {
    let delay = 1000;
    try {
      if (Date.now()>=cleanupAt) {
        await query(`DELETE FROM auth_email_jobs WHERE id IN (SELECT id FROM auth_email_jobs
          WHERE finished_at<now()-interval '7 days' ORDER BY finished_at LIMIT 1000 FOR UPDATE SKIP LOCKED)`);
        cleanupAt = Date.now()+60000;
      }
      if (await dispatchAuthEmail(query, undefined, batch)) delay = Math.ceil(1000 * batch / rate);
    } catch (error) {
      console.error("Authentication email worker failed",error.code || error.name);
      delay = 5000;
    }
    setTimeout(tick,delay).unref();
  }
  void tick();
}
