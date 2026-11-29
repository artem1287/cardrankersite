// CardRanker on Cloudflare Workers.
// Static pages are served from the assets folder. This script only runs for paths that are not files:
// POST /api/signup saves a waitlist sign-up to Workers KV (binding SIGNUPS).
// See sign-ups in the Cloudflare dashboard: Storage & databases > Workers KV > the "SIGNUPS" namespace.
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const FIELDS = ["email", "source", "utm", "referrer", "ref_by", "ref_code", "cards", "lang"];

async function signup(request, env) {
  const type = request.headers.get("content-type") || "";
  let data;
  if (type.includes("application/json")) data = await request.json();
  else data = Object.fromEntries(await request.formData());
  if (data.company) return new Response("ok"); // honeypot: bots fill this hidden field
  const email = String(data.email || "").trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return new Response("Invalid email", { status: 400 });
  const form = data["form-name"] === "waitlist-details" ? "details" : "waitlist";
  const key = `${form}:${email}`;
  const old = form === "waitlist" ? await env.SIGNUPS.get(key, "json") : null;
  const rec = { email, form, at: old?.at || new Date().toISOString(), updated: new Date().toISOString(),
    country: request.cf?.country || "", page: request.headers.get("referer") || "" };
  for (const f of FIELDS) if (data[f] && f !== "email") rec[f] = String(data[f]).slice(0, 300);
  await env.SIGNUPS.put(key, JSON.stringify(rec), { metadata: { at: rec.at, source: rec.source || "", cards: rec.cards || "" } });
  // Without JavaScript the browser posts the form directly: send it on to the thanks page.
  const next = String(data.next || "");
  if (!type.includes("json") && /^\/[a-z0-9-]+\.html$/.test(next) && !(request.headers.get("x-fetch"))) {
    return Response.redirect(new URL(next, request.url).toString(), 303);
  }
  return new Response("ok", { headers: { "cache-control": "no-store" } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === "www.cardranker.app") { url.hostname = "cardranker.app"; return Response.redirect(url.toString(), 301); }
    if (url.pathname === "/api/signup") {
      if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { allow: "POST" } });
      try { return await signup(request, env); } catch (e) { return new Response("Error", { status: 500 }); }
    }
    if (url.pathname === "/" || url.pathname === "") {
      url.pathname = "/index.html";
      return env.ASSETS.fetch(new Request(url, request));
    }
    // Anything else that is not a file: show the 404 page.
    const nf = await env.ASSETS.fetch(new Request(new URL("/404.html", url), { method: "GET" }));
    return new Response(nf.body, { status: 404, headers: nf.headers });
  }
};
