// Launcher: a tiny local dashboard of shortcuts to websites, programs and files.
// Zero dependencies. Listens on 127.0.0.1 only. Run via ..\launcher.cmd (hidden) or: node launcher/server.mjs
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(HERE, "launchers.json");
const PORT = Number(process.env.LAUNCHER_PORT || 4174);

const load = async () => { try { return JSON.parse(await fs.readFile(DATA, "utf8")); } catch { return { items: [] }; } };
const save = (d) => fs.writeFile(DATA, JSON.stringify(d, null, 2) + "\n");
const send = (res, code, body, type = "application/json") => {
  res.writeHead(code, { "content-type": type + "; charset=utf-8", "cache-control": "no-store" });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
};

// Open a URL, program or file with Windows' normal handler, detached from this server.
function openThing(target, { args = "", cwd } = {}) {
  if (/["&|<>^%\r\n]/.test(target) || /[\r\n]/.test(args)) throw new Error("Unsupported character in path");
  const isUrl = /^https?:\/\//i.test(target);
  const dir = cwd || (isUrl ? undefined : path.dirname(target));
  const cmd = `start "" ${dir ? `/D "${dir}" ` : ""}"${target}" ${isUrl ? "" : args}`.trim();
  spawn("cmd.exe", ["/d", "/s", "/c", cmd], { windowsVerbatimArguments: true, detached: true, stdio: "ignore", windowsHide: true }).unref();
}

const alive = (url) => fetch(url, { signal: AbortSignal.timeout(1200) }).then(() => true, () => false);
async function launch(it) {
  // A site that needs a local server (startWith) gets that server started first if it is not answering.
  if (it.type === "url" && it.startWith && !(await alive(it.target))) {
    openThing(it.startWith);
    for (let i = 0; i < 25 && !(await alive(it.target)); i++) await new Promise((r) => setTimeout(r, 400));
  }
  openThing(it.target, { args: it.args || "" });
  return { opened: true };
}

// Only this page may call the API (blocks other websites and DNS-rebinding tricks).
const hostOk = (req) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || "");
const originOk = (req) => !req.headers.origin || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.origin);

http.createServer(async (req, res) => {
  try {
    if (!hostOk(req) || !originOk(req)) return send(res, 403, { error: "forbidden" });
    const url = new URL(req.url, "http://x");
    if (req.method === "GET" && url.pathname === "/") return send(res, 200, await fs.readFile(path.join(HERE, "index.html"), "utf8"), "text/html");
    if (req.method === "GET" && url.pathname === "/ping") return send(res, 200, { ok: true });
    if (req.method === "GET" && url.pathname === "/api/items") return send(res, 200, await load());
    if (req.method !== "POST" || !url.pathname.startsWith("/api/")) return send(res, 404, { error: "not found" });
    if (req.headers["content-type"] !== "application/json") return send(res, 415, { error: "json only" });
    let raw = ""; for await (const c of req) raw += c;
    const b = raw ? JSON.parse(raw) : {};
    const d = await load();
    if (url.pathname === "/api/launch") {
      const it = d.items.find((x) => x.id === b.id);
      return it ? send(res, 200, await launch(it)) : send(res, 404, { error: "unknown item" });
    }
    if (url.pathname === "/api/save") { // replace the whole list (the page edits it)
      if (!Array.isArray(b.items)) return send(res, 400, { error: "items required" });
      const items = b.items.map((x) => ({
        id: String(x.id), name: String(x.name || "").slice(0, 80), group: String(x.group || "Other").slice(0, 40),
        type: x.type === "url" ? "url" : "app", target: String(x.target || ""), args: x.args ? String(x.args) : undefined,
        startWith: x.startWith ? String(x.startWith) : undefined, note: x.note ? String(x.note).slice(0, 160) : undefined,
      })).filter((x) => x.name && x.target);
      await save({ items });
      return send(res, 200, { ok: true });
    }
    if (url.pathname === "/api/quit") { send(res, 200, { ok: true }); setTimeout(() => process.exit(0), 100); return; }
    send(res, 404, { error: "not found" });
  } catch (e) { send(res, 500, { error: String(e.message || e) }); }
}).listen(PORT, "127.0.0.1", () => console.log(`Launcher on http://localhost:${PORT}`))
  .on("error", (e) => { console.error(e.code === "EADDRINUSE" ? `Port ${PORT} already in use (launcher already running?)` : e); process.exit(1); });
