// Hostinger Web Apps runs a single process, so this wrapper prepares the
// persistent folders/database, starts Next.js, and spawns the WhatsApp
// bot as a child process. Pairing is done later from the admin panel.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const bin = (name) => path.join(root, "node_modules", ".bin", name);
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
if (db) mkdirSync(path.dirname(db), { recursive: true });
if (process.env.BOT_SESSION_DIR) {
  mkdirSync(process.env.BOT_SESSION_DIR, { recursive: true });
}
mkdirSync(path.join(root, "public", "uploads"), { recursive: true });

function run(label, cmd, args) {
  console.log(`[hostinger] ${label}...`);
  const r = spawnSync(cmd, args, { stdio: "inherit", env: process.env });
  if (r.status !== 0) console.error(`[hostinger] ${label} exited with ${r.status}`);
  return r.status === 0;
}

run("prisma db push", bin("prisma"), ["db", "push", "--skip-generate"]);
if (dbWasEmpty) {
  run("seed (empty database)", bin("tsx"), ["prisma/seed.ts"]);
} else {
  console.log("[hostinger] database exists, skipping seed");
}

const port = process.env.PORT || "3000";
const web = spawn(bin("next"), ["start", "-H", "0.0.0.0", "-p", String(port)], {
  stdio: "inherit",
  env: process.env,
});

let bot;
function startBot() {
  console.log("[hostinger] starting WhatsApp bot (dry-run=" + process.env.BOT_DRY_RUN + ")");
  bot = spawn(bin("tsx"), ["bot/index.ts"], { stdio: "inherit", env: process.env });
  bot.on("exit", (code) => {
    console.error(`[hostinger] bot exited with ${code}, restarting in 30s`);
    setTimeout(startBot, 30000);
  });
}
startBot();

web.on("exit", (code) => {
  console.error(`[hostinger] web exited with ${code}`);
  if (bot) bot.kill();
  process.exit(code ?? 1);
});
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    if (bot) bot.kill(sig);
    web.kill(sig);
  });
}
