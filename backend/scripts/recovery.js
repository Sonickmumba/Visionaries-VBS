// pg_dump / pg_restore use standard libpq PG* variables and .pgpass.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { open, stat, mkdtemp, rm, link, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { execFile } from "node:child_process";

const run = promisify(execFile);
const [, , mode, file] = process.argv;
const key = Buffer.from(process.env.BACKUP_KEY_HEX || "", "hex");
delete process.env.BACKUP_KEY_HEX;
if (!file || key.length !== 32 || !process.env.PGDATABASE) throw Error("Set PGDATABASE, BACKUP_KEY_HEX and an archive path");
if (mode === "backup") {
  const part = file + "." + randomBytes(8).toString("hex") + ".partial";
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const output = createWriteStream(part, { flags: "wx", mode: 0o600 });
  output.write(iv);
  const child = spawn("pg_dump", ["-Fc", "--exclude-table-data=public.user_sessions"], { stdio: ["ignore","pipe","inherit"] });
  const exit = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", code => code === 0 ? resolve() : reject(Error("pg_dump failed")));
  });
  try {
    await Promise.all([pipeline(child.stdout, cipher, output), exit]);
    const fd = await open(part, "a");
    try { await fd.write(cipher.getAuthTag()); await fd.sync(); } finally { await fd.close(); }
    await link(part, file);
  } finally { await unlink(part).catch(() => {}); }
} else if (mode === "drill") {
  if (!process.env.PGHOST?.startsWith("/") || process.env.PGSERVICE || process.env.PGHOSTADDR) throw Error("Use a local test socket");
  const dir = await mkdtemp(join(tmpdir(), "vb-restore-"));
  const dump = join(dir, "backup.dump");
  const db = "restore_" + randomBytes(10).toString("hex");
  try {
    const size = (await stat(file)).size;
    const fd = await open(file, "r");
    const iv = Buffer.alloc(12), tag = Buffer.alloc(16);
    try { await fd.read(iv,0,12,0); await fd.read(tag,0,16,size-16); } finally { await fd.close(); }
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    await pipeline(createReadStream(file, { start: 12, end: size-17 }), decipher, createWriteStream(dump,{mode:0o600}));
    await run("createdb", [db]);
    try {
      await run("pg_restore", ["-e","--no-owner","--no-acl","-d",db,dump]);
      const { stdout } = await run("psql", ["-XAt","-d",db,"-c","SELECT count(*) FROM ledger_discrepancies"]);
      if (stdout.trim() !== "0") throw Error("Restored ledger has discrepancies");
      console.log("Restore and reconciliation passed");
    } finally { await run("dropdb", [db]); }
  } finally { await rm(dir, { recursive: true, force: true }); }
} else throw Error("Choose backup or drill");
