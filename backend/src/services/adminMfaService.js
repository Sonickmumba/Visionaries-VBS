import crypto from "node:crypto";
import { env } from "../config/env.js";
import { promisify } from "node:util";
import { queueAuthEmail } from "./authEmailQueue.js";
import { pool } from "../db/pool.js";
import { unauthorized } from "../utils/httpError.js";

function hashCode(code) {
  return crypto.createHash("sha256").update(code).digest("hex");
}

export function shouldRequireAdminMfa(user) {
  return env.adminMfaRequired && user?.role === "ADMIN";
}

export async function beginAdminMfa(req, user, version, prior = null) {
  let code;
  do { code = String(crypto.randomInt(100000, 1000000)); }
  while (prior?.codeHash === hashCode(code));
  req.session.pendingAdminMfa = {
    challengeId: crypto.randomUUID(),
    attemptGroup: prior?.attemptGroup || prior?.challengeId || crypto.randomUUID(),
    failures: prior?.failures || 0,
    version,
    userId: user.id,
    codeHash: hashCode(code),
    expiresAt: prior?.expiresAt ?? (Date.now() + env.adminMfaTtlMinutes * 60 * 1000),
  };
  const { challengeId, expiresAt } = req.session.pendingAdminMfa;
  try {
    // A worker must be able to verify the live challenge before sending.
    await promisify(req.session.save.bind(req.session))();
    await queueAuthEmail(pool, { userId:user.id, kind:"ADMIN_MFA", challengeId,
      expiresAt:new Date(expiresAt), message:{ to:user.email, code } });
  } catch (error) {
    clearAdminMfa(req);
    throw error;
  }
}

export function assertAdminMfaCode(req, code) {
  const challenge = req.session?.pendingAdminMfa;
  if (!challenge || Date.now() > challenge.expiresAt) {
    throw unauthorized("Admin verification code has expired. Please sign in again.");
  }
  if (hashCode(String(code || "")) !== challenge.codeHash) {
    challenge.failures = (challenge.failures || 0) + 1;
    if (challenge.failures >= 5) {
      clearAdminMfa(req);
      throw unauthorized("Verification code expired. Restart sign-in.");
    }
    throw unauthorized("Invalid admin verification code.");
  }
  return challenge.userId;
}

export function clearAdminMfa(req) {
  if (req.session) delete req.session.pendingAdminMfa;
}
