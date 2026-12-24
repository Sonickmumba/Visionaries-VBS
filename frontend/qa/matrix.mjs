// Run from frontend. Only synthetic, inert markup is exported.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";

const dir = mkdtempSync(join(tmpdir(), "ui13-"));
execFileSync("./node_modules/.bin/vitest", ["run", "src/tests/ui13-routes.test.jsx"], {
  env: { ...process.env, UI13_SNAPSHOTS: dir }, stdio: "inherit",
});
const artwork = "data:image/webp;base64," + readFileSync("src/assets/auth/background-image-splash.webp").toString("base64");
const routes = readdirSync(dir).sort().map(file => [
  file.replace(".html",""), readFileSync(join(dir,file),"utf8")
    .replaceAll("/src/assets/auth/background-image-splash.webp", artwork),
]);
const result = await build({logLevel:"error", build:{write:false, cssCodeSplit:false, assetsInlineLimit:1000000}});
const css = result.output.find(item => item.fileName.endsWith(".css")).source;
const template = readFileSync("qa/matrix.template","utf8");
const output = join(dir,"review.html");
writeFileSync(output,template.replace("/*fixtures*/", () =>
  JSON.stringify({css,routes}).replaceAll("<","\\u003c")));
console.log(routes.length, "snapshots in", output);
