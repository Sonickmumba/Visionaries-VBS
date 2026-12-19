import { randomUUID } from "node:crypto";
import { closeSessionStreams } from "../../services/notificationService.js";
import { sendPasswordResetEmail } from "../../services/emailDeliveryService.js";
import express from "express";
import bcrypt from "bcryptjs";
import { promisify } from "node:util";
import { passport } from "../../auth/passport.js";
import { z } from "zod";
import { env } from "../../config/env.js";
import { query, withTransaction } from "../../db/pool.js";
import { requireAuth } from "../../middleware/auth.js";
import { ensureCsrfToken } from "../../middleware/csrf.js";
import { createRateLimiter } from "../../middleware/rateLimit.js";
import { validate } from "../../middleware/validate.js";
import { audit } from "../../services/auditService.js";
import { assertAdminMfaCode, beginAdminMfa, clearAdminMfa, shouldRequireAdminMfa } from "../../services/adminMfaService.js";
import {
  acceptInvitationToken,
  createAuthEmailToken,
  resetPasswordWithToken,
  sendSignupVerification,
  verifyEmailToken,
} from "../../services/emailVerificationService.js";
import { validatePasswordPolicy } from "../../services/passwordPolicy.js";
import { badRequest, unauthorized } from "../../utils/httpError.js";

export const authRouter = express.Router();

const authRateLimit = createRateLimiter({
  windowMs: env.authRateLimitWindowMs,
  max: env.authRateLimitMax,
  keyGenerator(req) {
    const client = req.ip || req.socket?.remoteAddress || "unknown";
    const account = req.path === "/mfa/verify" ? req.session?.pendingAdminMfa?.userId
      : req.path === "/reset-password" ? "reset" : req.body?.email;
    return `${client}:${String(account || "").toLowerCase()}`;
  },
  prefix: "auth",
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const mfaVerifySchema = z.object({
  code: z.string().regex(/^\d{6}$/),
});

const signupSchema = z.object({
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  phone: z.string().optional().nullable(),
  email: z.string().email(),
  password: z.string().min(10),
});

const resendVerificationSchema = z.object({
  email: z.string().email(),
});

const verifyEmailSchema = z.object({
  token: z.string().min(20),
});

const acceptInvitationSchema = z.object({
  token: z.string().min(20),
  password: z.string().min(10),
});

async function auditLoginAttempt({ req, user = null, success, reason }) {
  try {
    await query(
      `INSERT INTO audit_logs (actor_user_id, action, entity_table, entity_id, after_data, reason, ip_address, user_agent)
       VALUES ($1,'LOGIN','users',$2,$3,$4,$5,$6)`,
      [
        success ? user?.id || null : null,
        user?.id || null,
        JSON.stringify({ email: req.body?.email?.toLowerCase?.() || null, success }),
        reason,
        req.ip || null,
        req.headers?.["user-agent"] || null,
      ]
    );
  } catch {
    // Login outcome must not reveal or depend on audit-log availability.
  }
}

async function loginWithRegeneratedSession(req, user) {
  // Passport regenerates the session before serializing the user.
  await promisify(req.login.bind(req))(user);
  req.session.authenticatedAt = Date.now();
  req.session.streamKey = randomUUID();
  const token = ensureCsrfToken(req);
  await promisify(req.session.save.bind(req.session))();
  return token;
}

authRouter.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

authRouter.get("/csrf", (req, res) => {
  res.json({ csrfToken: ensureCsrfToken(req) });
});

authRouter.post("/login", authRateLimit, validate(loginSchema), async (req, res, next) => {
  try {
    const existing = await query(
      `SELECT id,email,is_active,email_verified_at,membership_state,
              CASE WHEN membership_state='PENDING' THEN password_hash END AS pending_hash
       FROM users WHERE email=$1`, [req.body.email.toLowerCase()]
    );
    const user = existing.rows[0];
    if (user?.membership_state === "PENDING" && await bcrypt.compare(req.body.password, user.pending_hash)) {
      const reason = user.email_verified_at ? "Your membership is awaiting administrator approval." : "Please verify your email before signing in.";
      await auditLoginAttempt({ req, user, success: false, reason });
      throw unauthorized(reason);
    }
    if (user?.is_active && !user.email_verified_at) {
      await auditLoginAttempt({ req, user, success: false, reason: "Email not verified" });
      throw unauthorized("Please verify your email before signing in.");
    }
  } catch (error) {
    return next(error);
  }

  passport.authenticate("local", async (error, user) => {
    try {
      if (error) throw error;
      if (!user) {
        await auditLoginAttempt({ req, user: null, success: false, reason: "Invalid login attempt" });
        throw unauthorized("Invalid email or password");
      }

      if (shouldRequireAdminMfa(user)) {
        await beginAdminMfa(req, user);
        await auditLoginAttempt({ req, user, success: false, reason: "Admin MFA challenge issued" });
        return res.json({ mfaRequired: true, message: "Enter the verification code sent to your admin email." });
      }

      const csrfToken = await loginWithRegeneratedSession(req, user);
      await query("UPDATE users SET last_login_at = now() WHERE id = $1", [user.id]);
      await auditLoginAttempt({ req, user, success: true, reason: "Successful login" });
      res.json({ user, csrfToken, sessionRemainingMs: env.sessionMaxAgeMs });
    } catch (innerError) {
      next(innerError);
    }
  })(req, res, next);
});

authRouter.post("/mfa/verify", authRateLimit, validate(mfaVerifySchema), async (req, res, next) => {
  try {
    const userId = assertAdminMfaCode(req, req.body.code);
    const result = await query(
      "SELECT id, email, role, is_active, email_verified_at FROM users WHERE id = $1 AND is_active = TRUE",
      [userId]
    );
    const user = result.rows[0];
    if (!user?.email_verified_at || user.role !== "ADMIN") throw unauthorized("Invalid admin verification code.");

    clearAdminMfa(req);
    const csrfToken = await loginWithRegeneratedSession(req, user);
    await query("UPDATE users SET last_login_at = now() WHERE id = $1", [user.id]);
    await auditLoginAttempt({ req, user, success: true, reason: "Successful admin MFA login" });
    res.json({ user, csrfToken, sessionRemainingMs: env.sessionMaxAgeMs });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/signup", authRateLimit, validate(signupSchema), async (req, res, next) => {
  try {
    validatePasswordPolicy(req.body.password);
    const passwordHash = await bcrypt.hash(req.body.password, 10);
    const result = await withTransaction(async (client) => {
      const existing = await client.query("SELECT id FROM users WHERE email = $1", [req.body.email.toLowerCase()]);
      if (existing.rows.length) throw badRequest("Email is already registered");
      const userResult = await client.query(
        `INSERT INTO users (email, password_hash, role, is_active, membership_state, application_profile)
         VALUES ($1,$2,'MEMBER',FALSE,'PENDING',$3)
         RETURNING id, email, role, is_active, email_verified_at`,
        [req.body.email.toLowerCase(), passwordHash, {
          firstName: req.body.firstName, lastName: req.body.lastName, phone: req.body.phone || null,
        }]
      );
      const user = userResult.rows[0];
      const verification = await sendSignupVerification(client, { user, firstName: req.body.firstName, req });
      await audit(client, {
        actorUserId: user.id,
        action: "CREATE",
        entityTable: "users",
        entityId: user.id,
        afterData: user,
        reason: "Public signup pending email verification",
        req,
      });
      return { user, verification };
    });
    res.status(201).json({
      message: "Verify your email to submit your membership for administrator approval.",
      emailVerificationRequired: true,
      email: result.user.email,
      delivery: result.verification.delivery,
    });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/resend-verification", authRateLimit, validate(resendVerificationSchema), async (req, res, next) => {
  try {
    const verification = await withTransaction(async (client) => {
      const user = (await client.query(
        "SELECT id, email, role, is_active, email_verified_at FROM users WHERE email = $1 AND membership_state='PENDING'",
        [req.body.email.toLowerCase()]
      )).rows[0];
      if (user && !user.email_verified_at) {
        return sendSignupVerification(client, { user, req });
      }
      return null;
    });
    res.json({
      message: "If the account needs verification, a new email has been sent.",
      delivery: verification?.delivery?.devFallback ? verification.delivery : undefined,
    });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/verify-email", authRateLimit, validate(verifyEmailSchema), async (req, res, next) => {
  try {
    const user = await withTransaction(async (client) => {
      const verified = await verifyEmailToken(client, { token: req.body.token });
      await audit(client, {
        actorUserId: verified.id,
        action: "UPDATE",
        entityTable: "users",
        entityId: verified.id,
        afterData: verified,
        reason: "Email verified",
        req,
      });
      return verified;
    });
    res.json({ message: "Email verified. Your membership is awaiting administrator approval.", user });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/accept-invite", authRateLimit, validate(acceptInvitationSchema), async (req, res, next) => {
  try {
    validatePasswordPolicy(req.body.password);
    const passwordHash = await bcrypt.hash(req.body.password, 10);
    const user = await withTransaction(async (client) => {
      const accepted = await acceptInvitationToken(client, { token: req.body.token, passwordHash });
      await audit(client, {
        actorUserId: accepted.id,
        action: "UPDATE",
        entityTable: "users",
        entityId: accepted.id,
        afterData: accepted,
        reason: "Account invitation accepted",
        req,
      });
      return accepted;
    });
    if (shouldRequireAdminMfa(user)) return res.json({ signInRequired: true });
    const csrfToken = await loginWithRegeneratedSession(req, user);
    res.json({ message: "Invitation accepted.", user, csrfToken, sessionRemainingMs: env.sessionMaxAgeMs });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/logout", requireAuth, async (req, res, next) => {
  const streamKey = req.session.streamKey;
  req.session.destroy(error => {
    if (error) return next(error);
    void closeSessionStreams(req.user.id, streamKey);
    res.clearCookie(env.sessionCookieName);
    res.json({ message: "Logged out" });
  });
});

authRouter.get("/me", requireAuth, async (req, res, next) => {
  try {
    const member = await query("SELECT * FROM members WHERE user_id = $1", [req.user.id]);
    const currentMember = member.rows[0] || null;
    const cycleMemberships = currentMember
      ? await query(
          `SELECT cm.*, c.name AS cycle_name, c.status AS cycle_status, c.minimum_borrowing_amount,
            c.savings_cap, c.savings_interest_rate, c.loan_interest_rate, c.common_interest_rate
           FROM cycle_members cm
           JOIN cycles c ON c.id = cm.cycle_id
           WHERE cm.member_id = $1
           ORDER BY c.created_at DESC`,
          [currentMember.id]
        )
      : { rows: [] };
    res.json({
      user: req.user, member: currentMember, cycleMemberships: cycleMemberships.rows,
      csrfToken: ensureCsrfToken(req),
      sessionRemainingMs: Math.max(0, req.session.authenticatedAt + env.sessionMaxAgeMs - Date.now()),
    });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/forgot-password", authRateLimit, validate(z.object({
  email: z.string().email(),
})), async (req, res, next) => {
  try {
    const reset = await withTransaction(async client => {
      const { rows: [user] } = await client.query(
        "SELECT id, email FROM users WHERE email = $1 AND is_active AND email_verified_at IS NOT NULL FOR UPDATE",
        [req.body.email.toLowerCase()]
      );
      if (!user) return null;
      const token = await createAuthEmailToken(client, {
        userId: user.id, tokenType: "PASSWORD_RESET", ttlHours: 0.5, req,
      });
      return { to: user.email, token };
    });
    res.json({ message: "If the email exists, a reset link will be sent." });
    if (reset) {
      sendPasswordResetEmail(reset).then(delivery => {
        if (delivery.skipped) console.warn("Password reset email delivery skipped");
      }).catch(() => console.error("Password reset email delivery failed"));
    }
  } catch (error) {
    next(error);
  }
});

authRouter.post("/reset-password", authRateLimit, validate(z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  password: z.string().min(10).refine(value => Buffer.byteLength(value) <= 72),
}).strict()), async (req, res, next) => {
  try {
    validatePasswordPolicy(req.body.password);
    const hash = await bcrypt.hash(req.body.password, 12);
    await withTransaction(client => resetPasswordWithToken(client, req.body.token, hash));
    res.json({ message: "Your password has been reset. Sign in with your new password." });
  } catch (error) {
    next(error);
  }
});
