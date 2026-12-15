import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { pool } from "./pool.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(__dirname, "../../migrations");

async function main() {
  const files = fs.readdirSync(migrationsDir).filter((file) => file.endsWith(".sql")).sort();
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock(hashtext('visionaries_migrations'))");
    await client.query("CREATE TABLE IF NOT EXISTS applied_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())");
    for (const file of files) {
      const existing = await client.query("SELECT 1 FROM applied_migrations WHERE name=$1", [file]);
      if (existing.rowCount) continue;
      await client.query("BEGIN");
      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      console.log(`Running migration ${file}`);
      await client.query(sql);
      await client.query("INSERT INTO applied_migrations(name) VALUES ($1)", [file]);
      await client.query("COMMIT");
    }
  } finally {
    client.release(true);
  }
  await pool.end();
}

main().catch(async (error) => {
  console.error(error);
  await pool.end();
  process.exit(1);
});
