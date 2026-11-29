// CardRanker on Cloudflare Workers.
// Static pages are served from the assets folder. This script only runs for paths that are not files:
// POST /api/signup saves a waitlist sign-up to Workers KV (binding SIGNUPS).
// See sign-ups in the Cloudflare dashboard: Storage & databases > Workers KV > the "SIGNUPS" namespace.
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
// Phone alerts for new sign-ups via the ntfy app (ntfy.sh). Subscribe to this topic in the app.
// To change it, set a secret named NTFY_TOPIC in Cloudflare (Worker > Settings > Variables and secrets).
const NTFY_DEFAULT = "cardranker-527cbdf6bb76";
const FIELDS = ["email", "source", "utm", "referrer", "ref_by", "ref_code", "cards", "lang"];

async function signup(request, env, ctx) {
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
  const isNew = form === "waitlist" && !old;
  await env.SIGNUPS.put(key, JSON.stringify(rec), { metadata: { at: rec.at, source: rec.source || "", cards: rec.cards || "" } });
  if (isNew) ctx.waitUntil(notify(env, rec));
  // Without JavaScript the browser posts the form directly: send it on to the thanks page.
  const next = String(data.next || "");
  if (!type.includes("json") && /^\/[a-z0-9-]+\.html$/.test(next) && !(request.headers.get("x-fetch"))) {
    return Response.redirect(new URL(next, request.url).toString(), 303);
  }
  return new Response("ok", { headers: { "cache-control": "no-store" } });
}

async function notify(env, rec) {
  // Keeps a running total, and sends the alert without the email address so no personal data leaves Cloudflare.
  const n = (parseInt(await env.SIGNUPS.get("stats:count"), 10) || 0) + 1;
  await env.SIGNUPS.put("stats:count", String(n));
  const from = [rec.utm && "from " + rec.utm, rec.source && "on " + rec.source, rec.country].filter(Boolean).join(" · ");
  const topic = env.NTFY_TOPIC || NTFY_DEFAULT;
  try {
    await fetch("https://ntfy.sh/" + topic, { method: "POST", body: from || "New sign-up",
      headers: { Title: `New CardRanker sign-up (#${n})`, Click: "https://dash.cloudflare.com/" } });
  } catch (e) {}
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.hostname === "www.cardranker.app") { url.hostname = "cardranker.app"; return Response.redirect(url.toString(), 301); }
    if (url.pathname === "/api/signup") {
      if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { allow: "POST" } });
      try { return await signup(request, env, ctx); } catch (e) { return new Response("Error", { status: 500 }); }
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
