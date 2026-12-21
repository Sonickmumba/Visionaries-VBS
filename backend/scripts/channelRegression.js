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
const db = "channel_test_" + randomUUID().replaceAll("-", "");
await admin.query("CREATE DATABASE " + db);
let pool;
try {
  server.pathname = "/" + db;
  Object.assign(process.env, {
    DUAL_APPROVAL: "false", DATABASE_URL: server.href, NODE_ENV: "test", ADMIN_MFA_REQUIRED: "false",
    REDIS_URL: "", RESEND_API_KEY: "", RESEND_ENABLE_TEST_DELIVERY: "false",
  });
  for (const file of ["migrate", "seed"]) {
    execFileSync(process.execPath, [fileURLToPath(new URL("../src/db/" + file + ".js", import.meta.url))],
      { stdio: "inherit" });
  }
  const { env } = await import("../src/config/env.js");
  execFileSync(process.execPath, [fileURLToPath(new URL("../src/db/migrate.js", import.meta.url))]);
  const { app } = await import("../src/app.js");
  const database = await import("../src/db/pool.js");
  pool = database.pool;
  const { query, withTransaction } = database;
  const { processOutboxBatch } = await import("../src/services/notificationOutbox.js");
  const { dispatchPage, expandBatch } = await import("../src/services/channelDelivery.js");
  Object.assign(env, { emailProvider:"resend", resendApiKey:"test", vapidPrivate:"test", vapidPublic:"test", vapidSubject:"test" });
  const login = async email => {
    const actor = request.agent(app);
    await actor.post("/api/auth/login").send({email,password:"password123"}).expect(200);
    return actor;
  };
  const staff = await login("admin@example.com");
  const member = await login("mary@example.com");
  const path = "/api/notifications/channels";
  assert.deepEqual((await member.get(path).expect(200)).body.subscriptions,[]);
  await member.post(path).send({channel:"email"}).expect(400);
  await query(`UPDATE app_settings SET value=value || '{"emailEnabled":true,"pushEnabled":true,"smsEnabled":true}'::jsonb
    WHERE key='notification_preferences'`);
  for (const actor of [staff,member]) await actor.post(path).send({channel:"email"}).expect(200);
  const sub = {endpoint:"https://fcm.googleapis.com/test",keys:{auth:"A".repeat(22),p256dh:"B".repeat(87)}};
  await member.post(path).send({channel:"push",subscription:{...sub,endpoint:"https://localhost/"}}).expect(400);
  await member.post(path).send({channel:"push",subscription:sub}).expect(200);
  await staff.post(path).send({channel:"push",subscription:sub}).expect(409);
  await member.post(path).send({channel:"sms",code:"123456"}).expect(400);
  const user = (await query("SELECT id FROM users WHERE email='mary@example.com'")).rows[0].id;
  await query("UPDATE members SET phone='+260970000000' WHERE user_id=$1",[user]);
  await query("INSERT INTO notification_channels(user_id,channel,destination) VALUES ($1,'sms','+260970000000')",[user]);
  const enqueue = async (payload,minutes) => {
    await query("INSERT INTO notification_outbox(payload) VALUES ($1),($1)",[payload]);
    await withTransaction(processOutboxBatch);
    await query("UPDATE notification_batches SET bucket=bucket-make_interval(mins=>$1)",[minutes]);
    while (await withTransaction(expandBatch)) { /* drain */ }
  };
  const channels = { sms:true,email:true,push:true };
  const sent = [];
  const send = async job => { sent.push(job); };
  const dispatch = fn => dispatchPage(query,fn,channels);
  await enqueue({type:"TEST",audience:"ADMIN"},5);
  await dispatch(send);
  assert.deepEqual(sent.map(x=>x.destination),["admin@example.com"]);
  await enqueue({type:"TEST",recipientUserIds:[user]},10);
  await Promise.all([dispatch(send),dispatch(send)]);
  assert.deepEqual(sent.slice(1).map(x=>x.channel).sort(),["email","push","sms"]);
  await enqueue({type:"TEST"},15);
  await staff.delete(path+"/email").expect(200);
  await dispatch(async job => { throw Object.assign(new Error("test"), {
    statusCode:job.channel==="push"?410:job.channel==="email"?429:undefined,
  }); });
  assert.deepEqual((await member.get(path)).body.subscriptions.sort(),["email","sms"]);
  assert.equal((await query("SELECT id FROM notification_deliveries WHERE outcome='uncertain'")).rowCount,1);
  await query("UPDATE notification_deliveries SET ready_at=now() WHERE outcome IS NULL");
  await dispatch(send);
  assert.equal(sent.length,5);
  assert.equal(sent.at(-1).attempts,2);
  await enqueue({type:"TEST"},20);
  await query("UPDATE users SET is_active=false WHERE id=$1",[user]);
  await dispatch(send);
  assert.equal(sent.length,5);
  assert.equal((await query("SELECT id FROM notification_deliveries WHERE outcome='skipped'")).rowCount,2);
  console.log("Verified opt-in, scoped summaries, concurrent claims, unsubscribe, retries, disabled accounts and expired push");
} finally {
  await pool?.end();
  await admin.query("DROP DATABASE "+db);
  await admin.end();
}
