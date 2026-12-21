// Run only against a local PostgreSQL server with permission to create a temporary database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import Redis from "ioredis";
import { execFileSync, spawn } from "node:child_process";
import pg from "pg";
import request from "supertest";
import { fileURLToPath } from "node:url";

const server = new URL(process.env.TEST_DATABASE_URL);
const host = server.searchParams.get("host") || server.hostname;
assert(host.startsWith("/") || ["127.0.0.1", "localhost"].includes(host));
const admin = new pg.Client({ connectionString: server.href });
await admin.connect();
const db = "limits_test_" + randomUUID().replaceAll("-", "");
await admin.query("CREATE DATABASE " + db);
let pool, processRedis, redis;
const directory = mkdtempSync("/tmp/auth-limit-");
try {
  server.pathname = "/" + db;
  Object.assign(process.env, {
    DUAL_APPROVAL: "false", DATABASE_URL: server.href, NODE_ENV: "development", ADMIN_MFA_REQUIRED: "false",
    AUTH_RATE_LIMIT_MAX:"20", AUTH_IP_MAX:"300", AUTH_EMAIL_COOLDOWN_SECONDS:"60",
    AUTH_EMAIL_DAILY_MAX:"2", AUTH_EMAIL_KEY:randomUUID().replaceAll("-","").repeat(2),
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
  const { networkRules, identityRules, checkLimits } = await import("../src/middleware/rateLimit.js");
  const actor = request.agent(app);
  const csrf = (await actor.get("/api/auth/csrf").expect(200)).body.csrfToken;
  const requestReset = email => actor.post("/api/auth/forgot-password").set("X-CSRF-Token",csrf).send({email});
  const mary = "mary@example.com";
  await requestReset(mary).expect(200);
  const retry = await requestReset(mary.toUpperCase()).expect(429);
  assert(Number(retry.headers["retry-after"]) > 0);
  await requestReset("admin@example.com").expect(200);
  const emailRules = identityRules({route:{path:"/forgot-password"},body:{email:mary}});
  const advance = () => query("UPDATE auth_rate_windows SET expires_at=now() WHERE bucket=$1",[emailRules[0].key]);
  await advance();
  await requestReset(mary).expect(200);
  await advance();
  await requestReset(mary).expect(429);
  assert.equal((await query("SELECT FROM auth_email_jobs")).rowCount,3);
  const mfa = identityRules({route:{path:"/mfa/verify"},session:{pendingAdminMfa:{challengeId:randomUUID(),userId:randomUUID()}}});
  const concurrent = async (rules,client,n) => {
    const results = await Promise.all(Array.from({length:n},()=>checkLimits(rules,client)));
    assert.equal(results.filter(x=>x?.first).length,1);
    return results.filter(x=>!x).length;
  };
  assert.equal(await concurrent(mfa,null,25),5);
  const socket = directory+"/redis.sock";
  processRedis = spawn("redis-server",["--port","0","--unixsocket",socket,"--save","","--appendonly","no","--dir",directory],{stdio:"ignore"});
  redis = new Redis({path:socket,lazyConnect:true,retryStrategy:()=>null});
  redis.on("error",()=>{});
  for(let i=0;i<100;i++) {
    if ((await import("node:fs")).existsSync(socket)) break;
    await new Promise(resolve=>setTimeout(resolve,30));
  }
  await redis.connect();
  const shared = networkRules({path:"/login",ip:"192.0.2.1",method:"POST"});
  const start = performance.now();
  assert.equal(await concurrent(shared,redis,350),300);
  console.log("350 shared-network checks in Redis (ms)", Math.round(performance.now()-start));
  const sharedUsers = Array.from({length:100},(_,i)=>identityRules({
    route:{path:"/login"},body:{email:"member"+i+"@example.com"},
  }));
  assert((await Promise.all(sharedUsers.map(r=>checkLimits(r)))).every(result=>!result));
  redis.disconnect();
  assert.equal(await concurrent([{...shared[0],max:10}],redis,30),10);
  assert.equal((await checkLimits(mfa)).rule.scope,"mfa-challenge");
  assert.equal((await query("SELECT FROM auth_rate_windows WHERE bucket LIKE '%@%'")).rowCount,0);
  console.log("Verified cooldown, daily cap, per-challenge concurrency, shared-network isolation and PostgreSQL fallback");
} finally {
  redis?.disconnect();
  if (processRedis && processRedis.exitCode===null) {
    const done = new Promise(resolve=>processRedis.once("exit",resolve));
    processRedis.kill();
    await done;
  }
  rmSync(directory,{recursive:true,force:true});
  await pool?.end();
  await admin.query("DROP DATABASE "+db);
  await admin.end();
}
