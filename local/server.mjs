// Local repo dashboard. Zero dependencies. Listens on 127.0.0.1 only; never deployed to apptetite.com.
// Run: node local/server.mjs   (or start.cmd on Windows)
import http from "node:http";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..");
const REGISTRY = path.join(REPO, "registry", "repos.json");

let userCfg = {};
try { userCfg = JSON.parse(await fs.readFile(path.join(HERE, "config.json"), "utf8")); } catch {}
const cfg = {
  port: 4173,
  base: process.env.AM_BASE || os.homedir(), // folder that holds your repos; registry paths are relative to it
  depth: 2, // how many folder levels below base to look for repos
  skip: ["appdata", "node_modules", "downloads", "music", "videos", "pictures", "contacts", "favorites", "links", "searches", "saved games", "archive"],
  useGhCredentials: true, // use `gh auth git-credential` for network git operations (as in the Apptetite notes)
  ...userCfg,
};
const skip = new Set(cfg.skip.map((s) => s.toLowerCase()));
const PORT = Number(process.env.AM_PORT || cfg.port);

// ---------- git ----------
const GH = ["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"];
const exec = (cmd, args, cwd, timeout = 60000) =>
  new Promise((res) =>
    execFile(cmd, args, { cwd, timeout, windowsHide: true, maxBuffer: 5e6, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
      (err, stdout, stderr) => res({ ok: !err, out: String(stdout).trim(), err: String(stderr || err?.message || "").trim() })));
let ghOk = false;
if (cfg.useGhCredentials) ghOk = (await exec("gh", ["--version"], REPO, 8000)).ok;
const git = (args, cwd, { net = false, timeout } = {}) => exec("git", net && ghOk ? [...GH, ...args] : args, cwd, net ? 120000 : timeout);

const cleanUrl = (u) => u.replace(/^(https?:\/\/)[^@/]+@/, "$1");
const okRemote = (u) => /^(https:\/\/github\.com\/|git@github\.com:)[\w.-]+\/[\w.-]+?(\.git)?$/.test(u);
const webUrl = (u) => (u || "").replace(/^git@github\.com:/, "https://github.com/").replace(/\.git$/, "");
const safeDir = (d) => typeof d === "string" && d && !path.isAbsolute(d) && !d.split("/").some((p) => p === ".." || p === "" || p.startsWith("-"));
const abs = (id) => path.join(cfg.base, ...id.split("/"));

// ---------- discovery + status ----------
async function discover() {
  const found = new Map();
  async function walk(dir, depth) {
    let ents;
    try { ents = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (!e.isDirectory() || e.name.startsWith(".") || skip.has(e.name.toLowerCase())) continue;
      const p = path.join(dir, e.name);
      if (existsSync(path.join(p, ".git"))) found.set(path.relative(cfg.base, p).split(path.sep).join("/"), p);
      else if (depth < cfg.depth) await walk(p, depth + 1);
    }
  }
  await walk(cfg.base, 1);
  return found;
}

async function status(dir) {
  const [st, remote, last] = await Promise.all([
    git(["status", "--porcelain=v2", "--branch"], dir),
    git(["remote", "get-url", "origin"], dir),
    git(["log", "-1", "--format=%cI%x09%s"], dir),
  ]);
  const o = { branch: null, upstream: null, ahead: 0, behind: 0, dirty: 0, remote: remote.ok ? cleanUrl(remote.out) : "", last: null, error: st.ok ? null : st.err };
  for (const l of st.out.split("\n")) {
    if (l.startsWith("# branch.head ")) o.branch = l.slice(14);
    else if (l.startsWith("# branch.upstream ")) o.upstream = l.slice(18);
    else if (l.startsWith("# branch.ab ")) { const m = l.match(/\+(\d+) -(\d+)/); if (m) { o.ahead = +m[1]; o.behind = +m[2]; } }
    else if (l && !l.startsWith("#")) o.dirty++;
  }
  if (last.ok && last.out) { const [date, ...s] = last.out.split("\t"); o.last = { date, subject: s.join("\t") }; }
  return o;
}

async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

// ---------- registry (committed to GitHub in registry/repos.json) ----------
async function readRegistry() {
  try { const r = JSON.parse(await fs.readFile(REGISTRY, "utf8")); return Array.isArray(r.repos) ? r.repos : []; } catch { return []; }
}
const writeRegistry = (repos) =>
  fs.writeFile(REGISTRY, JSON.stringify({ note: "Repos managed by the local App Manager dashboard. dir is relative to the home folder.", repos }, null, 2) + "\n");

async function snapshot() {
  const [reg, found] = await Promise.all([readRegistry(), discover()]);
  const byId = new Map(reg.map((r) => [r.id, r]));
  const ids = [...new Set([...byId.keys(), ...found.keys()])].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  const repos = await pool(ids, 4, async (id) => {
    const r = byId.get(id), present = found.has(id);
    const s = present ? await status(found.get(id)) : null;
    const remote = s?.remote || r?.remote || "";
    return { id, name: r?.name || id.split("/").pop(), notes: r?.notes || "", remote, web: webUrl(remote), inRegistry: !!r, present, ...(s || {}) };
  });
  return { machine: os.hostname(), base: cfg.base, ghAuth: ghOk, repos };
}

// Merge what's on this machine into the registry (never removes entries).
async function mergedRegistry() {
  const [reg, found] = await Promise.all([readRegistry(), discover()]);
  const byId = new Map(reg.map((r) => [r.id, r]));
  for (const [id, dir] of found) {
    const rem = await git(["remote", "get-url", "origin"], dir);
    const remote = rem.ok ? cleanUrl(rem.out) : "";
    if (!byId.has(id)) { if (okRemote(remote)) byId.set(id, { id, name: remote.split("/").pop().replace(/\.git$/, "") || id.split("/").pop(), remote, notes: "" }); }
    else if (!byId.get(id).remote && okRemote(remote)) byId.get(id).remote = remote;
  }
  return [...byId.values()].sort((a, b) => a.id.toLowerCase().localeCompare(b.id.toLowerCase()));
}

// ---------- actions ----------
const fmt = (r) => ({ ok: r.ok, message: (r.ok ? r.out || r.err : r.err || r.out).slice(0, 1500) || (r.ok ? "Done" : "Failed") });

async function act(id, action) {
  if (!safeDir(id)) return { ok: false, message: "bad id" };
  const reg = (await readRegistry()).find((r) => r.id === id);
  const found = await discover();
  const dir = found.get(id);
  if (action === "clone") {
    if (dir) return { ok: false, message: "Already on this machine" };
    if (!reg || !okRemote(reg.remote)) return { ok: false, message: "No valid GitHub remote in the registry" };
    await fs.mkdir(path.dirname(abs(id)), { recursive: true });
    return fmt(await git(["clone", "--", reg.remote, abs(id)], cfg.base, { net: true }));
  }
  if (!dir) return { ok: false, message: "Not found on this machine" };
  if (action === "fetch") return fmt(await git(["fetch", "--prune"], dir, { net: true }));
  if (action === "pull") return fmt(await git(["pull", "--ff-only"], dir, { net: true }));
  if (action === "push") {
    const s = await status(dir);
    if (!s.branch || s.branch === "(detached)") return { ok: false, message: "Detached HEAD: nothing to push" };
    return fmt(await git(s.upstream ? ["push"] : ["push", "--set-upstream", "origin", "HEAD"], dir, { net: true }));
  }
  return { ok: false, message: "unknown action" };
}

async function saveRegistry() {
  const log = [];
  const pull = await git(["pull", "--ff-only"], REPO, { net: true });
  log.push("pull: " + (pull.ok ? pull.out.split("\n").pop() : pull.err));
  if (!pull.ok) return { ok: false, message: log.join("\n") };
  await writeRegistry(await mergedRegistry());
  await git(["add", "registry/repos.json"], REPO);
  if ((await git(["diff", "--cached", "--quiet"], REPO)).ok) return { ok: true, message: "Registry already up to date on GitHub." };
  const c = await git(["commit", "-m", `Update repo registry from ${os.hostname()}`, "--only", "registry/repos.json"], REPO);
  if (!c.ok) return { ok: false, message: c.err || c.out };
  const p = await git(["push"], REPO, { net: true });
  return { ok: p.ok, message: p.ok ? "Registry committed and pushed." : "Committed locally, push failed: " + p.err };
}

// ---------- http ----------
const hostOk = (h) => h === `localhost:${PORT}` || h === `127.0.0.1:${PORT}`;
const send = (res, code, body, type = "application/json") => { res.writeHead(code, { "content-type": type + "; charset=utf-8", "cache-control": "no-store" }); res.end(typeof body === "string" ? body : JSON.stringify(body)); };
const readBody = (req) => new Promise((ok, no) => { let b = ""; req.on("data", (c) => { b += c; if (b.length > 20000) { no(new Error("too large")); req.destroy(); } }); req.on("end", () => { try { ok(b ? JSON.parse(b) : {}); } catch { no(new Error("bad json")); } }); });

const server = http.createServer(async (req, res) => {
  try {
    if (!hostOk(req.headers.host || "")) return send(res, 403, { error: "bad host" });
    const url = new URL(req.url, "http://x");
    if (req.method === "GET" && url.pathname === "/") return send(res, 200, await fs.readFile(path.join(HERE, "index.html"), "utf8"), "text/html");
    if (!url.pathname.startsWith("/api/")) return send(res, 404, { error: "not found" });
    if (req.method === "POST") { // CSRF guard: custom header + same-origin
      const origin = req.headers.origin;
      if (req.headers["x-am"] !== "1" || (origin && !hostOk(new URL(origin).host))) return send(res, 403, { error: "forbidden" });
    }
    if (req.method === "GET" && url.pathname === "/api/repos") return send(res, 200, await snapshot());
    if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
    const b = await readBody(req);
    if (url.pathname === "/api/action") return send(res, 200, await act(b.id, b.action));
    if (url.pathname === "/api/fetch-all") {
      const found = await discover();
      const rs = await pool([...found.values()], 4, (d) => git(["fetch", "--prune"], d, { net: true }));
      return send(res, 200, { ok: true, message: `Fetched ${rs.filter((r) => r.ok).length} of ${rs.length} repos.` });
    }
    if (url.pathname === "/api/registry/save") return send(res, 200, await saveRegistry());
    if (url.pathname === "/api/registry/notes") {
      if (!safeDir(b.id) || typeof b.notes !== "string") return send(res, 400, { error: "bad request" });
      const reg = await mergedRegistry();
      const e = reg.find((r) => r.id === b.id);
      if (!e) return send(res, 404, { error: "not in registry (needs a GitHub remote)" });
      e.notes = b.notes.slice(0, 500);
      await writeRegistry(reg);
      return send(res, 200, { ok: true, message: "Notes saved locally. Use Save registry to push them." });
    }
    send(res, 404, { error: "not found" });
  } catch (e) { send(res, 500, { error: String(e.message || e) }); }
});

if (process.argv.includes("--write-registry")) { await writeRegistry(await mergedRegistry()); console.log("Wrote", REGISTRY); process.exit(0); }
server.listen(PORT, "127.0.0.1", () => console.log(`App Manager repos: http://localhost:${PORT}  (base: ${cfg.base}${ghOk ? ", using gh credentials" : ""})`));
