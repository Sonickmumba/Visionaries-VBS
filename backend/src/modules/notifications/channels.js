import express from "express";
import { z } from "zod";
import { query } from "../../db/pool.js";
import { validate } from "../../middleware/validate.js";
import { badRequest, conflict, HttpError } from "../../utils/httpError.js";
import { allowedEndpoint, configured, verifyPhone } from "../../services/channelProviders.js";
import { env } from "../../config/env.js";

const channel = z.enum(["email","sms","push"]);
const subscription = z.object({
  endpoint: z.string().max(1800).refine(allowedEndpoint),
  keys: z.object({
    p256dh: z.string().regex(/^B[A-Za-z0-9_-]{86}$/),
    auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  }).strict(),
}).strict();
const input = z.discriminatedUnion("channel", [
  z.object({ channel: z.literal("email") }).strict(),
  z.object({ channel: z.literal("sms"), code: z.string().regex(/^\d{4,10}$/) }).strict(),
  z.object({ channel: z.literal("push"), subscription }).strict(),
]);

async function profile(id) {
  const { rows:[row] } = await query(`SELECT u.email,u.email_verified_at,m.phone,a.value,
    (SELECT jsonb_object_agg(s.channel, jsonb_build_object(
      'currentContact', CASE s.channel WHEN 'email' THEN s.destination=u.email
        WHEN 'sms' THEN s.destination IS NOT DISTINCT FROM m.phone ELSE true END,
      'latest', (SELECT COALESCE(d.outcome, 'pending') FROM notification_deliveries d
        WHERE d.subscription_id=s.id AND d.bucket>=s.opted_at
        ORDER BY d.bucket DESC LIMIT 1)))
     FROM notification_channels s WHERE s.user_id=u.id) AS delivery
    FROM users u LEFT JOIN members m ON m.user_id=u.id
    LEFT JOIN app_settings a ON a.key='notification_preferences'
    WHERE u.id=$1 AND u.is_active`,[id]);
  if (!row) throw badRequest("Account unavailable");
  const ready = configured();
  const available = {};
  for (const key of channel.options) {
    available[key] = ready[key] && row.value?.[key+"Enabled"] === true;
  }
  available.email &&= Boolean(row.email_verified_at);
  available.sms &&= /^\+[1-9]\d{7,14}$/.test(row.phone);
  return { ...row, available };
}

async function verify(phone, code) {
  try {
    if (await verifyPhone(phone,code)) return;
  } catch (err) {
    if (![400,404].includes(err.statusCode)) throw new HttpError(503,"SMS verification is unavailable.");
  }
  throw badRequest("Verification failed. Check the number or request a new code.");
}

const handle = fn => (req,res,next) => fn(req,res).catch(next);
export const channels = express.Router();
channels.get("/", handle(async (req,res) => {
  const { available, delivery, phone, email_verified_at } = await profile(req.user.id);
  res.json({ available, subscriptions: Object.keys(delivery || {}), delivery, emailVerified: Boolean(email_verified_at), phoneSuffix: phone?.slice(-4),
    publicKey: available.push ? env.vapidPublic : null });
}));

channels.post("/sms-code", handle(async (req,res) => {
  const { phone, available } = await profile(req.user.id);
  if (!available.sms) throw badRequest("SMS requires a configured international member phone number.");
  const check = await query(`INSERT INTO notification_sms_checks(user_id,phone) VALUES ($1,$2)
    ON CONFLICT(user_id) DO UPDATE SET phone=excluded.phone,sent_at=now(),attempts=0,
      sends=CASE WHEN notification_sms_checks.day=CURRENT_DATE THEN notification_sms_checks.sends+1 ELSE 1 END,
      day=CURRENT_DATE
    WHERE notification_sms_checks.sent_at < now()-interval '1 minute'
      AND (notification_sms_checks.day<>CURRENT_DATE OR notification_sms_checks.sends<5)`,
    [req.user.id,phone]);
  if (!check.rowCount) throw new HttpError(429,"Please wait before requesting another code. Limit five per day.");
  await verify(phone);
  res.json({ sent:true });
}));

channels.post("/", validate(input), handle(async (req,res) => {
  const { channel, subscription, code } = req.body;
  const { email, phone, available } = await profile(req.user.id);
  if (!available[channel]) throw badRequest("This delivery channel is unavailable.");
  if (channel === "sms") {
    const check = await query(`UPDATE notification_sms_checks SET attempts=attempts+1
      WHERE user_id=$1 AND phone=$2 AND sent_at>now()-interval '10 minutes' AND attempts<5`,[req.user.id,phone]);
    if (!check.rowCount) throw badRequest("Request a new verification code.");
    await verify(phone,code);
  }
  const destination = channel === "email" ? email : channel === "sms" ? phone : subscription.endpoint;
  try {
    await query(`INSERT INTO notification_channels(user_id,channel,destination,keys) VALUES ($1,$2,$3,$4)
      ON CONFLICT(user_id,channel) DO UPDATE SET destination=excluded.destination,keys=excluded.keys,
        opted_at=clock_timestamp() WHERE notification_channels.destination<>excluded.destination
          OR notification_channels.keys IS DISTINCT FROM excluded.keys`,
      [req.user.id,channel,destination,subscription?.keys]);
  } catch (err) {
    if (err.code === "23505") throw conflict("This browser is already registered to another account.");
    throw err;
  }
  res.json({ enabled:true });
}));

channels.delete("/:channel", handle(async (req,res) => {
  await query("DELETE FROM notification_channels WHERE user_id=$1 AND channel=$2",
    [req.user.id,channel.parse(req.params.channel)]);
  res.json({ enabled:false });
}));
