// Run only against a local PostgreSQL server with permission to create a temporary database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import pg from "pg";
import request from "supertest";
import { fileURLToPath } from "node:url";

const server = new URL(process.env.TEST_DATABASE_URL);
const host = server.searchParams.get("host") || server.hostname;
assert(host.startsWith("/") || ["127.0.0.1", "localhost"].includes(host));
const admin = new pg.Client({ connectionString: server.href });
await admin.connect();
const db = "email_test_" + randomUUID().replaceAll("-", "");
await admin.query("CREATE DATABASE " + db);
let pool;
try {
  server.pathname = "/" + db;
  Object.assign(process.env, {
    DUAL_APPROVAL: "false", DATABASE_URL: server.href, NODE_ENV: "development", ADMIN_MFA_REQUIRED: "true", AUTH_EMAIL_KEY: randomUUID().replaceAll("-","").repeat(2),
    EMAIL_FROM:"Test <sender@example.org>", BREVO_API_KEY:"fake-brevo", REDIS_URL: "", RESEND_API_KEY: "fake-key", RESEND_ENABLE_TEST_DELIVERY: "false",
  });
  for (const file of ["migrate", "seed"]) {
    execFileSync(process.execPath, [fileURLToPath(new URL("../src/db/" + file + ".js", import.meta.url))],
      { stdio: "inherit" });
  }

  execFileSync(process.execPath, [fileURLToPath(new URL("../src/db/migrate.js", import.meta.url))]);
  const { app } = await import("../src/app.js");
  const database = await import("../src/db/pool.js");
  pool = database.pool;
  const { query } = database;
  const actor = request.agent(app);
  const auth = "/api/auth/";
  const { dispatchAuthEmail: drain } = await import("../src/services/authEmailQueue.js");
  const { createAuthEmailToken } = await import("../src/services/emailVerificationService.js");
  const calls = [];
  let status = 200;
  const brevo = process.env.EMAIL_PROVIDER !== "resend";
  const { resendPool, brevoPool } = await import("../src/services/resendTransport.js");
  globalThis.fetch = async (url, options) => {
    assert.equal(url,brevo ? "https://api.brevo.com/v3/smtp/email" : "https://api.resend.com/emails");
    assert.equal(options.dispatcher, brevo ? brevoPool : resendPool);
    assert.equal(options.redirect, "error");
    assert(options.signal instanceof AbortSignal);
    const body = JSON.parse(options.body);
    if (brevo) {
      assert.equal(options.headers["api-key"], "fake-brevo");
      assert.equal(body.sender.email,"sender@example.org");
      assert(body.to[0].email && body.htmlContent);
    }
    calls.push({ key: brevo ? body.headers.idempotencyKey : options.headers.get("Idempotency-Key"), text: brevo ? body.textContent : body.text });
    if (status === 0) throw new TypeError("Simulated DNS timeout");
    return Response.json(status===200 ? (brevo ? {messageId:randomUUID()} : {id:randomUUID()}) : {statusCode:status,name:"test_error",message:"test"},{status});
  };
  let csrf = (await actor.get(auth+"csrf")).body.csrfToken;
  const post = (path,body) => actor.post("/api/"+path).set("X-CSRF-Token",csrf).send(body);
  const reset = () => post("auth/forgot-password",{email:"mary@example.com"}).expect(200);
  const email = "new@example.com";
  await post("auth/signup",{email,password:"Strong#Test123",firstName:"Test",lastName:"Account"}).expect(201);
  await reset();
  await post("auth/mfa/resend",{}).expect(401);
  const initial = await post("auth/login",{email:"admin@example.com",password:"password123"}).expect(200);
  assert(initial.body.expiresIn > 0 && initial.body.resendAfter > 0);
  await post("auth/mfa/resend",{}).expect(429);
  await post("auth/login",{email:"admin@example.com",password:"password123"}).expect(429);
  assert.equal(calls.length,0);
  const userId = (await query("SELECT id FROM users WHERE email=$1",[email])).rows[0].id;
  await assert.rejects(database.withTransaction(async client => {
    await createAuthEmailToken(client,{userId,tokenType:"EMAIL_VERIFICATION",message:{to:email}});
    throw new Error("rollback");
  }), /rollback/);
  const before = (await query("SELECT * FROM auth_email_jobs")).rows;
  assert.equal(before.length,3);
  assert.equal(await drain(query),3);
  assert.equal(calls.length,3);
  assert.match(calls[0].text,/sign-in code/);
  assert.match(calls[1].text,/resetToken/);
  const verify = calls[2].text.split("verifyToken=")[1];
  assert(verify && before.every(row=>!row.payload.includes(verify)));
  assert.equal((await query("SELECT FROM auth_email_jobs WHERE outcome='accepted' AND payload IS NULL")).rowCount,3);
  const code = calls[0].text.match(/\d{6}/)[0];
  const challenge = async () => (await query("SELECT sess->'pendingAdminMfa' AS mfa FROM user_sessions WHERE sess->'pendingAdminMfa' IS NOT NULL")).rows[0].mfa;
  const old = await challenge();
  // Advance the issuance window in this disposable database only.
  await query("UPDATE auth_rate_windows SET expires_at=now() WHERE expires_at<=now()+interval '60 seconds'");
  const replacement = await post("auth/mfa/resend",{}).expect(200);
  assert(replacement.body.expiresIn <= initial.body.expiresIn);
  const current = await challenge();
  assert.equal(current.expiresAt,old.expiresAt);
  assert.equal(current.attemptGroup,old.attemptGroup);
  assert.notEqual(current.challengeId,old.challengeId);
  let newCode;
  await drain(query,async (kind,message) => {
    assert.equal(kind,"ADMIN_MFA");
    newCode = message.code;
    return {skipped:false};
  });
  assert(newCode && newCode!==code);
  await post("auth/mfa/verify",{code}).expect(401);
  csrf = (await post("auth/mfa/verify",{code:newCode}).expect(200)).body.csrfToken;
  await post("auth/mfa/resend",{}).expect(401);
  await post("settings/users",{email:"invite@example.com",role:"MEMBER"}).expect(201);
  status = 429;
  await drain(query);
  const key = calls.at(-1).key;
  assert(key && calls.at(-1).text.includes("inviteToken"));
  assert.equal(await drain(query),0);
  await query("UPDATE auth_email_jobs SET ready_at=now() WHERE outcome IS NULL");
  status = 200;
  await Promise.all([drain(query),drain(query),drain(query)]);
  assert.equal(calls.length,5);
  assert.equal(calls.at(-1).key,key);
  await post("auth/resend-verification",{email}).expect(200);
  await post("auth/verify-email",{token:verify}).expect(200);
  await drain(query);
  assert.equal(calls.length,5);
  await post("auth/forgot-password",{email:"admin@example.com"}).expect(200);
  status=403;
  await drain(query);
  assert.equal((await query("SELECT FROM auth_email_jobs WHERE outcome='failed' AND payload IS NULL")).rowCount,1);
  assert.equal((await query("SELECT FROM auth_email_jobs WHERE outcome='cancelled'")).rowCount,1);
  const mary = (await query("SELECT id FROM users WHERE email='mary@example.com'")).rows[0];
  const enqueueReset = client => createAuthEmailToken(client,{
    userId:mary.id,tokenType:"PASSWORD_RESET",ttlHours:0.5,message:{to:"mary@example.com"},
  });
  await database.withTransaction(enqueueReset);
  await query("UPDATE auth_email_jobs SET attempts=5,lease=gen_random_uuid() WHERE outcome IS NULL");
  status=503;
  await drain(query);
  assert.equal((await query("SELECT FROM auth_email_jobs WHERE attempts=6 AND outcome='failed'")).rowCount,1);
  await database.withTransaction(enqueueReset);
  await query("UPDATE auth_email_jobs SET expires_at=now()-interval '1 minute' WHERE outcome IS NULL");
  await drain(query);
  assert.equal((await query("SELECT FROM auth_email_jobs WHERE outcome='cancelled'")).rowCount,2);
  await database.withTransaction(enqueueReset);
  status = 0;
  await drain(query);
  const retryKey = calls.at(-1).key;
  assert.equal((await query("UPDATE auth_email_jobs SET ready_at=now() WHERE outcome IS NULL AND attempts=1")).rowCount,1);
  status = 200;
  await drain(query);
  assert.equal(calls.at(-1).key, retryKey);
  assert.equal((await query("SELECT FROM auth_email_jobs WHERE id=$1 AND outcome='accepted' AND attempts=2 AND payload IS NULL",[retryKey])).rowCount,1);
  await database.withTransaction(async client => {
    for (let i=0;i<1000;i++) await enqueueReset(client);
  });
  const receipts = new Set();
  const { sendPasswordResetEmail } = await import("../src/services/emailDeliveryService.js");
  const accept = async (kind, message) => {
    const { jobId } = message;
    if (receipts.has(jobId)) throw new Error("Duplicate");
    receipts.add(jobId);
    return sendPasswordResetEmail(message);
  };
  const start = performance.now();
  await Promise.all(Array.from({length:8},async () => {
    while (await drain(query,accept)) { /* process until empty */ }
  }));
  assert.equal(receipts.size,1000);
  assert.equal((await query("SELECT FROM auth_email_jobs WHERE outcome IS NULL")).rowCount,0);
  assert.equal((await query("SELECT FROM auth_email_jobs WHERE outcome='accepted' AND attempts=1 AND kind='PASSWORD_RESET'")).rowCount,1001);
  console.log("1000 synthetic deliveries, eight concurrent loops, simulated provider, ms",Math.round(performance.now()-start));
  console.log("Verified encrypted queue, rollback, MFA priority, all four mail types, retries, concurrency and cancellation.");
} finally {
  await pool?.end();
  await admin.query("DROP DATABASE "+db);
  await admin.end();
}
