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
const db = "membership_test_" + randomUUID().replaceAll("-", "");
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

  execFileSync(process.execPath, [fileURLToPath(new URL("../src/db/migrate.js", import.meta.url))]);
  const { app } = await import("../src/app.js");
  const database = await import("../src/db/pool.js");
  pool = database.pool;
  const { query } = database;
  const { createAuthEmailToken } = await import("../src/services/emailVerificationService.js");
  const token = (userId,tokenType="EMAIL_VERIFICATION") => createAuthEmailToken(pool,{ userId,tokenType,ttlHours:1 });
  const users = "/api/members";
  const applications = users + "/applications";
  const auth = "/api/auth/";
  const password = "A1-Private#123";
  const staff = request.agent(app);
  await staff.post(auth+"login").send({email:"admin@example.com",password:"password123"}).expect(200);
  const anonymous = request(app);
  const signup = async email => {
    await anonymous.post(auth+"signup").send({email,password,firstName:"Sample",lastName:"Applicant"}).expect(201);
    const id = (await query("SELECT id FROM users WHERE email=$1",[email])).rows[0].id;
    await staff.post(applications+"/"+id).send({decision:"approve"}).expect(409);
    const link = await token(id);
    await anonymous.post(auth+"verify-email").send({token:link}).expect(200);
    await anonymous.post(auth+"verify-email").send({token:link}).expect(409);
    await anonymous.post(auth+"login").send({email,password}).expect(401);
    assert.equal((await query("SELECT FROM members WHERE user_id=$1",[id])).rowCount,0);
    return id;
  };
  const email = "test-a1@example.com";
  const id = await signup(email);
  await staff.patch("/api/settings/users/"+id).send({isActive:true,reason:"Testing approval guard"}).expect(409);
  assert((await staff.get(applications).expect(200)).body.data.some(row=>row.id===id));
  const approve = () => staff.post(applications+"/"+id).send({decision:"approve"});
  const pair = await Promise.all([approve(),approve()]);
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,409]);
  const memberId = pair.find(r=>r.status===200).body.data.memberId;
  const member = request.agent(app);
  await member.post(auth+"login").send({email,password}).expect(200);
  await member.get(applications).expect(403);
  await member.get("/api/notifications").expect(200);
  const path = users+"/"+memberId;
  await query("INSERT INTO user_sessions(sid,sess,expire) VALUES ('a1',$1,now()+interval '1 hour')",
    [JSON.stringify({passport:{user:id}})]);
  const changeMembership = async action => {
    const { revision } = (await staff.get(path+"/impact").expect(200)).body.data;
    const review = { revision, reason: "Regression review", acknowledgeParticipation: true };
    await staff.post(path+"/"+action).send(review).expect(200);
    await staff.post(path+"/"+action).send(review).expect(409);
  };
  await staff.post(path+"/deactivate").send({}).expect(400);
  await changeMembership("deactivate");
  assert.equal((await query("SELECT FROM user_sessions WHERE sid='a1'")).rowCount,0);
  await member.get("/api/notifications").expect(401);
  await anonymous.post(auth+"login").send({email,password}).expect(401);
  await changeMembership("activate");
  await anonymous.post(auth+"login").send({email,password}).expect(200);
  await staff.patch("/api/settings/users/"+id).send({isActive:false,reason:"Separate administrative suspension"}).expect(200);
  await changeMembership("deactivate");
  await changeMembership("activate");
  await anonymous.post(auth+"login").send({email,password}).expect(401);
  const rejected = await signup("declined@example.com");
  await staff.post(applications+"/"+rejected).send({decision:"reject"}).expect(200);
  await staff.post(applications+"/"+rejected).send({decision:"approve"}).expect(409);
  const profile = async () => (await staff.post(users).send({firstName:"Existing",lastName:"Member"}).expect(201)).body.data.id;
  const existing = await profile();
  assert((await staff.get(users+"/unlinked?search=Existing").expect(200)).body.data.some(m=>m.id===existing));
  const pending = await signup("existing@example.com");
  await staff.post(applications+"/"+pending).send({decision:"approve",memberId:existing}).expect(200);
  assert.equal((await query("SELECT id FROM members WHERE user_id=$1",[pending])).rows[0].id,existing);
  const prior = (await query(`INSERT INTO users(email,password_hash,role,is_active,email_verified_at,membership_state,application_profile)
    VALUES('legacy@example.com','disabled','MEMBER',false,now(),'PENDING','{"requiresLink":true}') RETURNING id`)).rows[0];
  await staff.post(applications+"/"+prior.id).send({decision:"approve"}).expect(409);
  const legacyProfile = await profile();
  await staff.post(applications+"/"+prior.id).send({decision:"approve",memberId:legacyProfile}).expect(200);
  const other = await profile();
  const invite = users+"/"+other+"/invite";
  await staff.post(invite).send({email}).expect(409);
  await staff.post(invite).send({email:"invited@example.com"}).expect(200);
  const invited = (await query("SELECT user_id FROM members WHERE id=$1",[other])).rows[0].user_id;
  const invitation = await token(invited,"ACCOUNT_INVITATION");
  await anonymous.post(auth+"accept-invite").send({token:invitation,password}).expect(200);
  await staff.post(invite).send({email:"invited@example.com"}).expect(409);
  assert.equal((await query("SELECT count(*)::int n FROM members WHERE user_id=$1",[invited])).rows[0].n,1);
  console.log("Verified review, concurrency, membership linking, invitations, access and session revocation");
} finally {
  await pool?.end();
  await admin.query("DROP DATABASE "+db);
  await admin.end();
}
