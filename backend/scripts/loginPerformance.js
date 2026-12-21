import { monitorEventLoopDelay } from "node:perf_hooks";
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
const db = "login_test_" + randomUUID().replaceAll("-", "");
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
  const size = Number(process.env.BENCHMARK_LOGINS || 24);
  assert(Number.isInteger(size) && size > 0 && size <= 100);
  const accounts = (await query(`INSERT INTO users(email,password_hash,role,email_verified_at)
    SELECT 'member'||i||'@example.invalid',password_hash,'MEMBER',now()
    FROM users CROSS JOIN generate_series(1,$1::int) i WHERE email='mary@example.com' RETURNING email`,[size])).rows;
  assert.equal(accounts.length,size);
  const original = pool.query.bind(pool);
  let reads = 0;
  pool.query = (sql,...args) => {
    if (typeof sql==="string" && /FROM users WHERE email\s*=/i.test(sql)) reads++;
    return original(sql,...args);
  };
  const { authMetrics } = await import("../src/middleware/authMetrics.js");
  const delay = monitorEventLoopDelay({resolution:5});
  const pause = () => new Promise(resolve=>setTimeout(resolve,20));
  for (let pass=1;pass<=3;pass++) {
    const clients = await Promise.all(accounts.map(async ({email}) => {
      const agent = request.agent(app);
      const csrf = await agent.get("/api/auth/csrf").expect(200);
      return () => agent.post("/api/auth/login").set("X-CSRF-Token",csrf.body.csrfToken)
        .send({ email, password:"password123" }).expect(200).then(({body})=>{
          assert.equal(body.user.email,email);
          assert(!body.user.password_hash && body.csrfToken);
        });
    }));
    authMetrics.drain();
    reads=0;
    delay.reset();
    delay.enable();
    await pause();
    const start=performance.now();
    await Promise.all(clients.map(login=>login()));
    const ms=Math.round(performance.now()-start);
    await pause();
    delay.disable();
    assert.equal(reads,size,"Expected one account lookup per sign-in");
    const login = authMetrics.drain().find(row => row.route === "login");
    assert.equal(login.completed, size);
    assert.equal(login.active, 0);
    console.log("Login benchmark", JSON.stringify({pass,size,ms,reads,peak:login.peak,maxLoopDelayMs:Math.round(delay.max/1e6)}));
  }
  assert.equal((await query("SELECT FROM audit_logs WHERE action='LOGIN' AND actor_user_id IS NOT NULL")).rowCount,3*size);
} finally {
  await pool?.end();
  await admin.query("DROP DATABASE "+db);
  await admin.end();
}
