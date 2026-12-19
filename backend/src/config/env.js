import { randomBytes } from "node:crypto";
import dotenv from "dotenv";

dotenv.config();
const emailProvider = (process.env.EMAIL_PROVIDER || "brevo").trim().toLowerCase();
if (!["brevo", "resend"].includes(emailProvider)) throw new Error("EMAIL_PROVIDER must be brevo or resend");

const DEFAULT_SESSION_SECRET = "dev-session-secret-change-me";

export function brevoSender(value) {
  const match = /^([^<>\r\n]+?)\s*<([^<>\s]+)>$/.exec(value.trim());
  const email = match ? match[2] : value.trim();
  if (!/^[^@<>\s]+@[^@<>\s]+\.[^@<>\s]+$/.test(email) || /@resend\.dev$/i.test(email)) return null;
  return match ? { name: match[1].trim(), email } : { email };
}

function authLimit(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1 || value > 1000000000) throw new Error("Invalid " + name);
  return value;
}

export const env = {
  port: Number(process.env.PORT || 4000),
  databaseUrl: process.env.DATABASE_URL || "postgres://postgres:postgres@localhost:5432/village_banking",
  sessionSecret: process.env.SESSION_SECRET || DEFAULT_SESSION_SECRET,
  sessionCookieName: process.env.SESSION_COOKIE_NAME || "vb_sid",
  sessionMaxAgeMs: Number(process.env.SESSION_MAX_AGE_MS || 8 * 60 * 60 * 1000),
  frontendOrigin: process.env.FRONTEND_ORIGIN || "http://localhost:5173",
  requestSizeLimit: process.env.REQUEST_SIZE_LIMIT || "512kb",
  authRateLimitWindowMs: authLimit("AUTH_RATE_LIMIT_WINDOW_MS", 900000),
  authRateLimitMax: authLimit("AUTH_RATE_LIMIT_MAX", 20),
  authIpMax: authLimit("AUTH_IP_MAX", 300),
  authSignupIpMax: authLimit("AUTH_SIGNUP_IP_MAX", 60),
  authEmailIpMax: authLimit("AUTH_EMAIL_IP_MAX", 100),
  authGlobalMax: authLimit("AUTH_GLOBAL_PER_MINUTE", 3000),
  authSignupMax: authLimit("AUTH_SIGNUP_PER_MINUTE", 300),
  authEmailCooldown: authLimit("AUTH_EMAIL_COOLDOWN_SECONDS", 60),
  authEmailDaily: authLimit("AUTH_EMAIL_DAILY_MAX", 6),
  cloudinaryCloudName: process.env.CLOUDINARY_CLOUD_NAME || "",
  cloudinaryApiKey: process.env.CLOUDINARY_API_KEY || "",
  cloudinaryApiSecret: process.env.CLOUDINARY_API_SECRET || "",
  cloudinaryProofFolder: process.env.CLOUDINARY_PROOF_FOLDER || "village-banking/payment-proofs",
  paymentProofMaxBytes: Number(process.env.PAYMENT_PROOF_MAX_BYTES || 5 * 1024 * 1024),
  nodeEnv: process.env.NODE_ENV || "development",
  redisUrl: process.env.REDIS_URL || "",
  notificationsQueueEnabled: process.env.NOTIFICATIONS_QUEUE_ENABLED === "true",
  notificationsRedisFanoutEnabled: process.env.NOTIFICATIONS_REDIS_FANOUT_ENABLED === "true",
  notificationRetentionDays: Number(process.env.NOTIFICATION_RETENTION_DAYS || 730),
  notificationMaintenanceIntervalMs: Number(process.env.NOTIFICATION_MAINTENANCE_INTERVAL_MS || 60 * 60 * 1000),
  twilioSid: process.env.TWILIO_ACCOUNT_SID || "",
  twilioToken: process.env.TWILIO_AUTH_TOKEN || "",
  twilioFrom: process.env.TWILIO_FROM || "",
  twilioVerify: process.env.TWILIO_VERIFY_SERVICE_SID || "",
  vapidPublic: process.env.VAPID_PUBLIC_KEY || "",
  vapidPrivate: process.env.VAPID_PRIVATE_KEY || "",
  vapidSubject: process.env.VAPID_SUBJECT || "",
  deliveryWorker: process.env.NOTIFICATION_DELIVERY_WORKER !== "false",
  authEmailKey: process.env.AUTH_EMAIL_KEY || (process.env.NODE_ENV === "test" ? randomBytes(32).toString("hex") : ""),
  authEmailWorker: process.env.AUTH_EMAIL_WORKER !== "false",
  emailProvider,
  brevoApiKey: process.env.BREVO_API_KEY?.trim() || "",
  resendApiKey: process.env.RESEND_API_KEY || "",
  emailFrom: process.env.EMAIL_FROM || "Visionaries Village Banking <onboarding@resend.dev>",
  emailDevFallback: process.env.EMAIL_DEV_FALLBACK === "true",
  emailVerificationTtlHours: Number(process.env.EMAIL_VERIFICATION_TTL_HOURS || 24),
  invitationTtlHours: Number(process.env.INVITATION_TTL_HOURS || 72),
  dualApproval: process.env.NODE_ENV === "production" || process.env.DUAL_APPROVAL === "true",
  adminMfaRequired: process.env.ADMIN_MFA_REQUIRED === "true",
  adminMfaTtlMinutes: Number(process.env.ADMIN_MFA_TTL_MINUTES || 10),
};

export function validateProductionEnv(config = env, rawEnv = process.env) {
  if (config.nodeEnv !== "production") return;

  const errors = [];
  try {
    const origin = new URL(config.frontendOrigin);
    if (origin.protocol !== "https:" || origin.origin !== config.frontendOrigin) throw new Error();
  } catch { errors.push("FRONTEND_ORIGIN must be an HTTPS origin without a path."); }
  if (!config.adminMfaRequired) errors.push("ADMIN_MFA_REQUIRED must be enabled.");
  if (!(config.adminMfaTtlMinutes > 0 && config.adminMfaTtlMinutes <= 15)) errors.push("Invalid MFA lifetime.");
  if (!(config.sessionMaxAgeMs > 0 && config.sessionMaxAgeMs <= 86400000)) errors.push("Invalid session lifetime.");
  if (!Number.isSafeInteger(config.authRateLimitMax) || config.authRateLimitMax < 1 ||
      !Number.isSafeInteger(config.authRateLimitWindowMs) || config.authRateLimitWindowMs < 1) {
    errors.push("Set positive authentication rate limits.");
  }
  if (!rawEnv.DATABASE_URL) errors.push("DATABASE_URL is required in production.");
  if (!rawEnv.FRONTEND_ORIGIN) errors.push("FRONTEND_ORIGIN is required in production.");
  if (config.frontendOrigin.includes("localhost") || config.frontendOrigin.includes("127.0.0.1")) {
    errors.push("FRONTEND_ORIGIN must not be localhost in production.");
  }
  if (!rawEnv.SESSION_SECRET || config.sessionSecret === DEFAULT_SESSION_SECRET || config.sessionSecret.length < 32) {
    errors.push("SESSION_SECRET must be set to at least 32 characters in production.");
  }
  if (!/^[0-9a-f]{64}$/i.test(config.authEmailKey || "")) errors.push("AUTH_EMAIL_KEY must contain 32 random bytes in hex.");
  if (config.emailDevFallback) errors.push("EMAIL_DEV_FALLBACK must be disabled in production.");
  if (!(config.emailProvider === "resend" ? config.resendApiKey : config.brevoApiKey))
    errors.push("Missing API key for the selected email provider.");
  if (!config.emailFrom || config.emailFrom.includes("@resend.dev") || (config.emailProvider === "brevo" && !brevoSender(config.emailFrom))) {
    errors.push("EMAIL_FROM must use a verified production sender domain.");
  }
  if (!config.cloudinaryCloudName || !config.cloudinaryApiKey || !config.cloudinaryApiSecret) {
    errors.push("Cloudinary credentials are required in production for payment proof verification.");
  }
  if ((config.notificationsQueueEnabled || config.notificationsRedisFanoutEnabled) && !config.redisUrl) {
    errors.push("REDIS_URL is required when Redis-backed notification features are enabled.");
  }

  if (errors.length) {
    throw new Error(`Invalid production configuration:\n- ${errors.join("\n- ")}`);
  }
}

validateProductionEnv();
