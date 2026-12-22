// Hostinger entry: listen immediately, prepare DB, proxy to Next, spawn bot.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const node = process.execPath;
const entry = { prisma: path.join(root, "node_modules/prisma/build/index.js"), tsx: path.join(root, "node_modules/tsx/dist/cli.mjs"), next: path.join(root, "node_modules/next/dist/bin/next") };
process.env.NODE_ENV = process.env.NODE_ENV || "production";
process.env.BOT_DRY_RUN = process.env.BOT_DRY_RUN || "true";
const port = Number(process.env.PORT || 3000);
const innerPort = 20000 + (process.pid % 20000);
let ready = false;
const server = http.createServer((req, res) => {
  if (!ready) { res.writeHead(503, { "content-type": "text/plain" }); res.end("Starting..."); return; }
  const up = http.request({ host: "127.0.0.1", port: innerPort, path: req.url, method: req.method, headers: req.headers }, (u) => { res.writeHead(u.statusCode || 502, u.headers); u.pipe(res); });
  up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end("Bad gateway"); });
  req.pipe(up);
});
server.on("upgrade", (req, socket, head) => { const up = net.connect(innerPort, "127.0.0.1", () => { up.write(req.method + " " + req.url + " HTTP/1.1\r\n" + Object.entries(req.headers).map(([k, v]) => k + ": " + v).join("\r\n") + "\r\n\r\n"); if (head?.length) up.write(head); up.pipe(socket); socket.pipe(up); }); up.on("error", () => socket.destroy()); });
server.listen(port, "0.0.0.0", () => console.log("[hostinger] listening on " + port + " inner " + innerPort));
function dbPath() { const url = process.env.DATABASE_URL || "file:./dev.db"; if (!url.startsWith("file:")) return null; const p = decodeURIComponent(url.slice(5).split("?")[0]); return path.isAbsolute(p) ? p : path.join(root, "prisma", p); }
const db = dbPath();
const dbWasEmpty = !db || !existsSync(db) || statSync(db).size === 0;
try { if (db) mkdirSync(path.dirname(db), { recursive: true }); } catch (e) { console.error("[hostinger] mkdir db failed", e.message); }
try { if (process.env.BOT_SESSION_DIR) mkdirSync(process.env.BOT_SESSION_DIR, { recursive: true }); } catch (e) { console.error("[hostinger] mkdir bot failed", e.message); }
function run(label, file, args) { console.log("[hostinger] " + label + "..."); const r = spawnSync(node, [file, ...args], { stdio: "inherit", env: process.env, cwd: root }); if (r.status !== 0) console.error("[hostinger] " + label + " exited with " + r.status); }
run("prisma db push", entry.prisma, ["db", "push", "--skip-generate"]);
if (dbWasEmpty) run("seed (empty database)", entry.tsx, ["prisma/seed.ts"]); else console.log("[hostinger] database exists, skipping seed");
const web = spawn(node, [entry.next, "start", "-H", "127.0.0.1", "-p", String(innerPort)], { stdio: "inherit", env: { ...process.env, PORT: String(innerPort) }, cwd: root });
setTimeout(() => { ready = true; console.log("[hostinger] proxy ready"); }, 3000);
let bot;
function botLock() {
  const dir = process.env.BOT_SESSION_DIR ? path.dirname(process.env.BOT_SESSION_DIR) : root;
  const lock = path.join(dir, "bot.lock");
  try {
    if (existsSync(lock)) { const pid = Number(readFileSync(lock, "utf8")); const age = Date.now() - statSync(lock).mtimeMs; if (pid && pid !== process.pid && age < 120000) { try { process.kill(pid, 0); return false; } catch {} } }
    writeFileSync(lock, String(process.pid));
    setInterval(() => { try { writeFileSync(lock, String(process.pid)); } catch {} }, 30000);
    return true;
  } catch { return true; }
}
function startBot() { if (!botLock()) { console.log("[hostinger] bot already running in another instance"); return; } console.log("[hostinger] starting WhatsApp bot (dry-run=" + process.env.BOT_DRY_RUN + ")"); bot = spawn(node, [entry.tsx, "bot/index.ts"], { stdio: "inherit", env: process.env, cwd: root }); bot.on("exit", (code) => { console.error("[hostinger] bot exited with " + code + ", restarting in 60s"); setTimeout(startBot, 60000); }); }
setTimeout(startBot, 5000);
web.on("exit", (code) => { console.error("[hostinger] web exited with " + code); ready = false; });
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { if (bot) bot.kill(sig); web.kill(sig); server.close(); });
