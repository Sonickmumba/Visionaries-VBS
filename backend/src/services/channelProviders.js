import { emailConfigured, sendEmail } from "./emailDeliveryService.js";
import * as webpush from "web-push";
import { env } from "../config/env.js";

export function configured(config = env) {
  return {
    email: emailConfigured(config),
    sms: Boolean(config.twilioSid && config.twilioToken && config.twilioFrom && config.twilioVerify),
    push: Boolean(config.vapidPublic && config.vapidPrivate && config.vapidSubject),
  };
}

export function allowedEndpoint(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.port && !url.username && !url.password && !url.hash &&
      ["fcm.googleapis.com", "updates.push.services.mozilla.com", "push.apple.com",
        "notify.windows.com"].some(host => url.hostname === host || url.hostname.endsWith("." + host));
  } catch { return false; }
}

async function post(url, headers, body) {
  if (env.nodeEnv === "test") throw new Error("External delivery disabled in tests");
  const response = await fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(10000), redirect: "error" });
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new Error("Delivery rejected"), { statusCode: response.status });
  }
  return response.json();
}

function twilio(url, fields) {
  const auth = Buffer.from(env.twilioSid + ":" + env.twilioToken).toString("base64");
  return post(url, { Authorization: "Basic " + auth }, new URLSearchParams(fields));
}

export async function verifyPhone(phone, code) {
  const base = "https://verify.twilio.com/v2/Services/" + env.twilioVerify;
  const result = code
    ? await twilio(base + "/VerificationCheck", { To: phone, Code: code })
    : await twilio(base + "/Verifications", { To: phone, Channel: "sms" });
  return result.status === (code ? "approved" : "pending");
}

export async function sendSummary(job) {
  if (env.nodeEnv === "test") throw new Error("External delivery disabled in tests");
  const title = "Visionaries Village Banking";
  const message = "There's new activity in your group. Sign in to review your notifications.";
  if (job.channel === "email") {
    const result = await sendEmail({ jobId: job.id, to: job.destination, subject: title,
      text: message + "\n" + env.frontendOrigin + "\nManage alerts in Notifications." })
      .catch(error => { error.statusCode = error.details?.providerStatus; throw error; });
    if (result.skipped) throw new Error("Email unavailable");
    return result.response.data;
  }
  if (job.channel === "sms") {
    return twilio("https://api.twilio.com/2010-04-01/Accounts/" + env.twilioSid + "/Messages.json",
      { From: env.twilioFrom, To: job.destination, Body: title + " - " + message + " Reply STOP to unsubscribe." });
  }
  if (job.channel !== "push" || !allowedEndpoint(job.destination)) throw Object.assign(new Error("Invalid destination"), { statusCode: 400 });
  return webpush.sendNotification({ endpoint: job.destination, keys: job.keys }, JSON.stringify({ title, message }), {
    TTL: 3600, timeout: 10000, topic: "visionaries-activity",
    vapidDetails: { subject: env.vapidSubject, publicKey: env.vapidPublic, privateKey: env.vapidPrivate },
  });
}
