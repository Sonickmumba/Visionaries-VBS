// Run with a local TEST_DATABASE_URL, CREATEDB and redis-server on PATH.
import assert from "node:assert/strict";
import { fork, spawn, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";

async function instance() {
  const { pool } = await import("../src/db/pool.js");
  const { startNotificationRuntime, stopNotificationRuntime } = await import("../src/services/notificationRuntimeService.js");
  const { streamNotifications, fanoutReady } = await import("../src/services/notificationService.js");
  const { addNotificationJob } = await import("../src/services/notificationQueueService.js");
  const req = Object.assign(new EventEmitter(), {
    user: { role: "MEMBER", id: process.env.TEST_MEMBER }, query: { replay: "0" },
  });
  await streamNotifications(req, {
    setHeader() {},
    write(line) {
      if (line.includes("event: read-sync")) process.send("sync");
      if (line.includes("data: ")) {
        const item = JSON.parse(line.split("\ndata: ")[1]);
        if (item.id) process.send(item.id);
      }
    },
  });
  await startNotificationRuntime();
  await startNotificationRuntime();
  let ready = false;
  const watch = setInterval(() => {
    if (ready !== fanoutReady()) {
      ready = fanoutReady();
      process.send(ready ? "online" : "offline");
    }
  }, 50);
  process.on("message", async msg => {
    if (msg === "legacy") await addNotificationJob({ type: "LEGACY" });
    if (msg === "stop") {
      clearInterval(watch);
      req.emit("close");
      await stopNotificationRuntime();
      await pool.end();
      process.disconnect();
    }
  });
  process.send("started");
}

async function until(test, label) {
  const end = Date.now() + 35000;
  while (!await test()) {
    if (Date.now() > end) throw new Error("Timed out waiting for " + label);
    await sleep(100);
  }
}

async function main() {
  const url = new URL(process.env.TEST_DATABASE_URL);
  assert(["localhost","127.0.0.1"].includes(url.hostname) && !url.search);
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  const name = "redis_test_" + randomUUID().replaceAll("-", "");
  await admin.query("CREATE DATABASE " + name);
  const children = [];
  let redis, db;
  try {
    const probe = createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const password = randomUUID();
    const startRedis = () => {
      redis = spawn("redis-server", ["--bind","127.0.0.1","--port",String(port),"--requirepass",password,
        "--save","","--appendonly","no"], { stdio: "ignore" });
    };
    url.pathname = "/" + name;
    const env = { ...process.env, NODE_ENV: "test", DATABASE_URL: url.href,
      REDIS_URL: "redis://:" + password + "@127.0.0.1:" + port,
      NOTIFICATIONS_QUEUE_ENABLED: "true", NOTIFICATIONS_REDIS_FANOUT_ENABLED: "true",
      RESEND_API_KEY: "", RESEND_ENABLE_TEST_DELIVERY: "false" };
    execFileSync(process.execPath,[fileURLToPath(new URL("../src/db/migrate.js",import.meta.url))],{ env });
    db = new pg.Client({ connectionString: url.href });
    await db.connect();
    for (let i = 0; i < 2; i++) {
      const id = randomUUID();
      await db.query("INSERT INTO users(id,email,password_hash,role) VALUES ($1,$2,'unused','MEMBER')",[id,id+"@example.com"]);
      const app = fork(fileURLToPath(import.meta.url), ["instance"], { env: { ...env, TEST_MEMBER: id } });
      const messages = [];
      app.on("message", msg => messages.push(msg));
      children.push({ app, messages, id });
    }
    const both = msg => children.every(c => c.messages.includes(msg));
    const insert = async (type, recipients = []) => (await db.query(
      "INSERT INTO notification_outbox(payload) VALUES ($1) RETURNING id",
      [{ type, recipientUserIds: recipients }])).rows[0].id;
    const persisted = async id => (await db.query("SELECT id FROM notifications WHERE id=$1",[id])).rowCount === 1;
    await until(() => both("started"), "startup");
    const offline = await insert("OFFLINE");
    await until(() => persisted(offline), "offline persistence");
    startRedis();
    await until(() => both("online") && both("sync"), "initial recovery");
    const shared = await insert("LOAN_DISBURSED");
    await until(() => both(shared), "shared delivery");
    const direct = await insert("PRIVATE",[children[0].id]);
    await until(() => children[0].messages.includes(direct), "targeted delivery");
    children[0].app.send("legacy");
    const legacy = async () => (await db.query("SELECT id FROM notifications WHERE type='LEGACY'")).rowCount;
    await until(async () => await legacy() === 1, "BullMQ");
    redis.kill();
    await once(redis,"exit");
    await until(() => both("offline"), "connection loss");
    const during = await insert("DURING");
    await until(() => persisted(during), "outage persistence");
    for (const child of children) child.messages.push("restart");
    startRedis();
    await until(() => children.every(c => ["online","sync"].every(m => c.messages.lastIndexOf(m)>c.messages.indexOf("restart"))), "second recovery");
    const after = await insert("AFTER");
    await until(() => both(after), "after restart");
    children[1].app.send("legacy");
    await until(async () => await legacy() === 2, "worker reconnection");
    for (const child of children) {
      for (const id of [shared, after]) assert.equal(child.messages.filter(m => m === id).length,1);
    }
    assert(!children[1].messages.includes(direct));
    assert.equal((await db.query("SELECT id FROM notifications")).rowCount,7);
    const started = performance.now();
    const { rows } = await db.query(`INSERT INTO notification_outbox(payload)
      SELECT jsonb_build_object('type','LOAD','sequence',n) FROM generate_series(1,2000) n RETURNING id`);
    const ids = new Set(rows.map(r => r.id));
    const received = child => child.messages.filter(m => ids.has(m));
    await until(() => children.every(child => received(child).length >= ids.size), "burst");
    console.log("Shared events per instance", ids.size, "elapsed ms", Math.round(performance.now() - started));
    // Cross a healthy probe interval to catch lost subscriptions and duplicate listeners.
    await sleep(6000);
    assert(children.every(c => c.messages.lastIndexOf("online") > c.messages.lastIndexOf("offline")));
    const finalId = await insert("AFTER_PROBE");
    await until(() => both(finalId), "delivery after health probe");
    for (const child of children) {
      const delivered = received(child);
      assert.equal(delivered.length, ids.size);
      assert.equal(new Set(delivered).size, ids.size);
    }
    assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications")).rows[0].n,2008);
    console.log("Two-instance recovery, transparency, direct recipients, offline storage and queue passed");
  } finally {
    await Promise.all(children.map(async ({app}) => {
      if (app.exitCode !== null || app.signalCode) return;
      const timeout = setTimeout(() => app.kill("SIGKILL"),5000);
      if (app.connected) app.send("stop");
      const [code] = await once(app,"exit");
      clearTimeout(timeout);
      if (code !== 0) process.exitCode = 1;
    }));
    if (redis?.exitCode === null) redis.kill();
    await db?.end();
    await admin.query("DROP DATABASE " + name);
    await admin.end();
  }
}

if (process.argv[2] === "instance" && process.send) await instance();
else await main();
