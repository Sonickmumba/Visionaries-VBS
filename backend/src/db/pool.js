import pg from "pg";
import { env } from "../config/env.js";

function setting(name, fallback) {
  const value = Number(process.env[name] || fallback);
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error("Invalid pool setting " + name);
  return value;
}

export const pool = new pg.Pool({
  connectionString: env.databaseUrl,
  max: setting("DB_POOL_MAX", 10),
  connectionTimeoutMillis: setting("DB_CONNECT_TIMEOUT_MS", 5000),
  idleTimeoutMillis: setting("DB_IDLE_TIMEOUT_MS", 30000),
  statement_timeout: setting("DB_STATEMENT_TIMEOUT_MS", 60000),
  idle_in_transaction_session_timeout: setting("DB_TRANSACTION_IDLE_MS", 60000),
});

pool.on("error", error => console.error("Idle PostgreSQL connection failed", error.code));

export async function query(text, params = []) {
  const start = performance.now();
  try {
    return await pool.query(text, params);
  } finally {
    const ms = Math.round(performance.now() - start);
    if (ms >= 1000) console.warn("Slow database request", { ms, waiting: pool.waitingCount, active: pool.totalCount - pool.idleCount });
  }
}

export async function withTransaction(work) {
  const start = performance.now();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    const ms = Math.round(performance.now() - start);
    if (ms >= 2000) console.warn("Slow database transaction", { ms, waiting: pool.waitingCount });
  }
}
