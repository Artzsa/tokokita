// Hostinger entry: listen immediately, prepare DB, serve Next in-process, spawn bot.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import next from "next";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
const node = process.execPath;
const entry = { prisma: path.join(root, "node_modules/prisma/build/index.js"), tsx: path.join(root, "node_modules/tsx/dist/cli.mjs") };
process.env.NODE_ENV = process.env.NODE_ENV || "production";
process.env.BOT_DRY_RUN = process.env.BOT_DRY_RUN || "true";
const port = Number(process.env.PORT || 3000);
const app = next({ dev: false, dir: root, hostname: "0.0.0.0", port });
const handle = app.getRequestHandler();
let resolveReady; const readyPromise = new Promise((r) => { resolveReady = r; });
const server = http.createServer(async (req, res) => { await readyPromise; handle(req, res); });
server.listen(port, "0.0.0.0", () => console.log("[hostinger] listening on " + port));
function dbPath() { const url = process.env.DATABASE_URL || "file:./dev.db"; if (!url.startsWith("file:")) return null; const p = decodeURIComponent(url.slice(5).split("?")[0]); return path.isAbsolute(p) ? p : path.join(root, "prisma", p); }
const db = dbPath();
const dbWasEmpty = !db || !existsSync(db) || statSync(db).size === 0;
try { if (db) mkdirSync(path.dirname(db), { recursive: true }); } catch (e) { console.error("[hostinger] mkdir db failed", e.message); }
try { if (process.env.BOT_SESSION_DIR) mkdirSync(process.env.BOT_SESSION_DIR, { recursive: true }); } catch (e) { console.error("[hostinger] mkdir bot failed", e.message); }
function run(label, file, args) { console.log("[hostinger] " + label + "..."); const r = spawnSync(node, [file, ...args], { stdio: "inherit", env: process.env, cwd: root }); if (r.status !== 0) console.error("[hostinger] " + label + " exited with " + r.status); }
if (dbWasEmpty) { run("prisma db push", entry.prisma, ["db", "push", "--skip-generate"]); run("seed (empty database)", entry.tsx, ["prisma/seed.ts"]); } else console.log("[hostinger] database exists, skipping db push/seed");
app.prepare().then(() => { console.log("[hostinger] next ready"); resolveReady(); }).catch((e) => { console.error("[hostinger] next prepare failed", e); resolveReady(); });
let bot;
function botLock() { const dir = process.env.BOT_SESSION_DIR ? path.dirname(process.env.BOT_SESSION_DIR) : root; const lock = path.join(dir, "bot.lock"); try { if (existsSync(lock)) { const pid = Number(readFileSync(lock, "utf8")); const age = Date.now() - statSync(lock).mtimeMs; if (pid && pid !== process.pid && age < 120000) { try { process.kill(pid, 0); return false; } catch {} } } writeFileSync(lock, String(process.pid)); setInterval(() => { try { writeFileSync(lock, String(process.pid)); } catch {} }, 30000); return true; } catch { return true; } }
function startBot() { if (process.env.BOT_ENABLED === "false") { console.log("[hostinger] bot disabled via BOT_ENABLED=false"); return; } if (!botLock()) { console.log("[hostinger] bot already running in another instance"); return; } console.log("[hostinger] starting WhatsApp bot (dry-run=" + process.env.BOT_DRY_RUN + ")"); bot = spawn(node, [entry.tsx, "bot/index.ts"], { stdio: "inherit", env: process.env, cwd: root }); bot.on("exit", (code) => { console.error("[hostinger] bot exited with " + code + ", restarting in 60s"); setTimeout(startBot, 60000); }); }
setTimeout(startBot, 8000);
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { if (bot) bot.kill(sig); server.close(); });
process.on("uncaughtException", (e) => console.error("[hostinger] uncaught", e.message));
