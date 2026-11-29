// Stores the app list in KV. Requests need the shared passphrase (secret APP_KEY) in the X-Key header.
export default {
  async fetch(req, env) {
    const bad = (s, m) => new Response(m, { status: s });
    const given = req.headers.get("X-Key") || "";
    const enc = new TextEncoder();
    const a = enc.encode(given), b = enc.encode(env.APP_KEY || "\0none");
    if (a.length !== b.length || !crypto.subtle.timingSafeEqual(a, b)) return bad(401, "unauthorized");
    if (req.method === "GET") {
      return new Response((await env.APPS_KV.get("apps")) || "null", { headers: { "content-type": "application/json", "cache-control": "no-store" } });
    }
    if (req.method === "PUT") {
      const body = await req.text();
      if (body.length > 1_000_000) return bad(413, "too large");
      try { if (!Array.isArray(JSON.parse(body))) throw 0; } catch { return bad(400, "bad json"); }
      await env.APPS_KV.put("apps", body);
      return new Response("ok");
    }
    return bad(405, "method not allowed");
  },
};
