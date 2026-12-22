// Hostinger wrapper: prepare DB/folders, start Next, spawn WhatsApp bot.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const node = process.execPath;
const entry = {
  prisma: path.join(root, "node_modules/prisma/build/index.js"),
  tsx: path.join(root, "node_modules/tsx/dist/cli.mjs"),
  next: path.join(root, "node_modules/next/dist/bin/next"),
};
console.log("[hostinger] root=" + root);
for (const [n, f] of Object.entries(entry)) console.log("[hostinger] " + n + " exists=" + existsSync(f));
process.env.NODE_ENV = process.env.NODE_ENV || "production";
process.env.BOT_DRY_RUN = process.env.BOT_DRY_RUN || "true";
function dbPath() {
  const url = process.env.DATABASE_URL || "file:./dev.db";
  if (!url.startsWith("file:")) return null;
  const p = decodeURIComponent(url.slice(5).split("?")[0]);
  return path.isAbsolute(p) ? p : path.join(root, "prisma", p);
}
const db = dbPath();
const dbWasEmpty = !db || !existsSync(db) || statSync(db).size === 0;
try { if (db) mkdirSync(path.dirname(db), { recursive: true }); } catch (e) { console.error("[hostinger] mkdir db failed", e.message); }
try { if (process.env.BOT_SESSION_DIR) mkdirSync(process.env.BOT_SESSION_DIR, { recursive: true }); } catch (e) { console.error("[hostinger] mkdir bot failed", e.message); }
try { mkdirSync(path.join(root, "public/uploads"), { recursive: true }); } catch {}
function run(label, file, args) {
  console.log("[hostinger] " + label + "...");
  const r = spawnSync(node, [file, ...args], { stdio: "inherit", env: process.env, cwd: root });
  if (r.error) console.error("[hostinger] " + label + " error", r.error.message);
  if (r.status !== 0) console.error("[hostinger] " + label + " exited with " + r.status);
}
run("prisma db push", entry.prisma, ["db", "push", "--skip-generate"]);
if (dbWasEmpty) run("seed (empty database)", entry.tsx, ["prisma/seed.ts"]);
else console.log("[hostinger] database exists, skipping seed");
const port = process.env.PORT || "3000";
const web = spawn(node, [entry.next, "start", "-H", "0.0.0.0", "-p", String(port)], { stdio: "inherit", env: process.env, cwd: root });
let bot;
function startBot() {
  console.log("[hostinger] starting WhatsApp bot (dry-run=" + process.env.BOT_DRY_RUN + ")");
  bot = spawn(node, [entry.tsx, "bot/index.ts"], { stdio: "inherit", env: process.env, cwd: root });
  bot.on("exit", (code) => { console.error("[hostinger] bot exited with " + code + ", restarting in 30s"); setTimeout(startBot, 30000); });
}
startBot();
web.on("exit", (code) => { console.error("[hostinger] web exited with " + code); if (bot) bot.kill(); process.exit(code ?? 1); });
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { if (bot) bot.kill(sig); web.kill(sig); });
