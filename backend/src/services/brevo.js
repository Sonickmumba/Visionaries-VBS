import { env, brevoSender } from "../config/env.js";
import { brevoPool } from "./resendTransport.js";

export async function sendBrevo({ to, subject, html, text, jobId }) {
  const from = brevoSender(env.emailFrom);
  if (!from || !env.brevoApiKey || env.nodeEnv === "test") throw new Error("Brevo delivery disabled");
  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    dispatcher: brevoPool, method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
    headers: { "api-key": env.brevoApiKey, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ sender: from, to: [{ email: to }], subject, htmlContent: html,
      textContent: text, headers: jobId ? { idempotencyKey: jobId } : undefined }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    if (jobId && response.status === 400 && body?.code === "duplicate_parameter" &&
        /idempoten/i.test(body.message)) return { data: { duplicate: true } };
    return { error: { statusCode: response.status, name: "brevo_error", message: "Brevo rejected delivery" } };
  }
  if (!body?.messageId) throw new Error("Missing Brevo receipt");
  return { data: { id: body.messageId } };
}
