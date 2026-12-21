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
const db = "session_test_" + randomUUID().replaceAll("-", "");
await admin.query("CREATE DATABASE " + db);
let pool;
try {
  server.pathname = "/" + db;
  Object.assign(process.env, {
    DUAL_APPROVAL: "false", DATABASE_URL: server.href, NODE_ENV: "development", ADMIN_MFA_REQUIRED: "false",
    REDIS_URL: "", RESEND_API_KEY: "", RESEND_ENABLE_TEST_DELIVERY: "false",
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
  const credentials = { email:"mary@example.com", password:"password123" };
  const prepare = async () => (await actor.get(auth+"csrf").expect("Cache-Control","no-store").expect(200)).body.csrfToken;
  const login = token => actor.post(auth+"login").set("X-CSRF-Token",token).send(credentials).expect(200);
  const logout = token => actor.post(auth+"logout").set("X-CSRF-Token",token);
  const first = await prepare();
  const session = await login(first);
  const token = session.body.csrfToken;
  assert.notEqual(token,first);
  assert.equal((await actor.get(auth+"me").expect(200)).body.csrfToken,token);
  assert.equal((await logout(first).expect(403)).body.details.code,"CSRF_REJECTED");
  await actor.get(auth+"me").expect(200);
  await logout(token).expect(200);
  await actor.get(auth+"me").expect(401);
  assert.equal((await query("SELECT FROM user_sessions WHERE sess->'passport' IS NOT NULL")).rowCount,0);
  const second = await prepare();
  assert.notEqual(second,token);
  await login(second);
  await query("UPDATE user_sessions SET sess=jsonb_set(sess::jsonb,'{authenticatedAt}','1')::json WHERE sess->'passport' IS NOT NULL");
  await actor.get(auth+"me").expect(401);
  await login(await prepare());
  console.log("Session rotation, CSRF, logout, repeat login and absolute expiry passed");
} finally {
  await pool?.end();
  await admin.query("DROP DATABASE "+db);
  await admin.end();
}
