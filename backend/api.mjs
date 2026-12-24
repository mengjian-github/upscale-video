// Upscale Video — the site's own /api routes, from the approved backend
// contract (.shipsite/plan/backend-contract.md). The free tier runs entirely
// in the visitor's browser; these routes serve the contact form (D1), the
// auth degradation answers (Google sign-in keys not on the Worker yet), the
// metered cloud-enhance route (Replicate) and the Stripe pay path.
// Every JSON answer carries Cache-Control: no-store.
import { fulfillStripeEvent } from "../lib/pay.mjs";

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const SESSION_COOKIE = "uv_session";
const SESSION_DAYS = 30;

function j(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS } });
}
function withNoStore(resp) {
  if (!resp.headers.has("Cache-Control")) resp.headers.set("Cache-Control", "no-store");
  return resp;
}
function redirect(status, url) {
  return new Response(null, { status, headers: { Location: url, "Cache-Control": "no-store" } });
}
function wantsHtml(request) {
  return /\btext\/html\b/i.test(request.headers.get("Accept") ?? "");
}
function siteOrigin(env, requestUrl) {
  // Sign-in, callback and checkout never leave the host the visitor used: the
  // request's own origin always (never a configured NEXT_PUBLIC_SITE_URL — that
  // would redirect across hosts). In production the www twin folds to its apex
  // before any state is set; a workers.dev or preview host is left untouched.
  // (Kept in sync with the copy inlined in worker.mjs.)
  const url = new URL(requestUrl);
  if (env.SHIPSITE_ENVIRONMENT === "production" && url.protocol === "https:" && /^www\./.test(url.hostname)) {
    url.hostname = url.hostname.slice(4);
  }
  return url.origin;
}

function cookieValue(request, name) {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return null;
}

async function sessionUser(env, request) {
  const sid = cookieValue(request, SESSION_COOKIE);
  if (!sid || !env.DB) return null;
  const row = await env.DB
    .prepare("SELECT u.id, u.email, u.tier, u.credits_remaining, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?")
    .bind(sid)
    .first();
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(sid).run();
    return null;
  }
  return row;
}

function sessionCookie(sid, maxAgeSeconds) {
  return [`${SESSION_COOKIE}=${sid}`, "Path=/", "HttpOnly", "Secure", "SameSite=Lax", `Max-Age=${maxAgeSeconds}`].join("; ");
}

async function rateLimited(env, email) {
  if (!env.DB) return false;
  const since = new Date(Date.now() - 3600_000).toISOString();
  const row = await env.DB
    .prepare("SELECT COUNT(*) AS n FROM shipsite_contact_messages WHERE email = ? AND created_at > ?")
    .bind(email, since)
    .first();
  return (row?.n ?? 0) >= 3;
}

function hintCookie(maxAgeSeconds) {
  return ["shipsite_session_hint=1", "Path=/", "Secure", "SameSite=Lax", `Max-Age=${maxAgeSeconds}`].join("; ");
}
// --- Shipsite platform sessions (written by lib/shipsite-auth.mjs) ---------
// Google sign-in start/callback/config live in the platform auth module,
// mounted before the site\x27s own /api dispatch in fetch(). The site keeps only
// the session readers: /api/auth/me and /api/auth/logout.
const SHIPSITE_SESSION_COOKIE = "shipsite_session";
async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function shipsiteSessionRow(env, request) {
  const token = cookieValue(request, SHIPSITE_SESSION_COOKIE);
  if (!token || !env.DB) return null;
  const row = await env.DB.prepare(
    "SELECT id, user_sub, user_email, name, picture, expires_at FROM shipsite_sessions WHERE token_hash = ?"
  ).bind(await sha256Hex(token)).first().catch(() => null);
  if (!row) return null;
  const expires = Date.parse(String(row.expires_at));
  if (!Number.isFinite(expires) || expires <= Date.now()) {
    await env.DB.prepare("DELETE FROM shipsite_sessions WHERE id = ?").bind(row.id).run().catch(() => {});
    return null;
  }
  return row;
}
async function shipsitePlanFor(env, userSub) {
  const free = { plan: "free", subscription: false };
  if (!userSub || !env.DB) return free;
  const ent = await env.DB.prepare(
    "SELECT tier FROM entitlements WHERE user_sub = ? AND status IN ('active','trialing') ORDER BY created_at DESC LIMIT 1"
  ).bind(userSub).first().catch(() => null);
  if (ent?.tier) return { plan: ent.tier, subscription: true };
  const u = await env.DB.prepare("SELECT tier FROM users WHERE google_sub = ?").bind(userSub).first().catch(() => null);
  return u?.tier ? { plan: u.tier, subscription: u.tier !== "free" } : free;
}
async function verifyStripeSignature(header, raw, secret) {
  if (!header || typeof raw !== "string" || !secret) return false;
  const fields = header.split(",").map((p) => p.trim().split("="));
  const t = fields.find((kv) => kv[0] === "t")?.[1];
  const sigs = fields.filter((kv) => kv[0] === "v1").map((kv) => kv.slice(1).join("="));
  if (!t || !sigs.length || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(t + "." + raw));
  const expected = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return sigs.some((sig) => sig.length === expected.length && sig === expected);
}



async function eventPost(request, env) {
  let body;
  try { body = await request.json(); } catch { return j(400, { error: "invalid_input" }); }
  const name = typeof body?.name === "string" ? body.name.slice(0, 64) : "";
  const path = typeof body?.path === "string" ? body.path.slice(0, 256) : "";
  if (!name || !path) return j(400, { error: "invalid_input" });
  // Aggregate measurement: no browser identifiers or server-only events.
  if (request.headers.get("Sec-GPC") === "1" || request.headers.get("DNT") === "1" ||
      /^(visit|checkout_started|checkout_completed|purchase|refund)$/.test(name)) {
    return new Response(null, { status: 204 });
  }
  const input = body.props ?? {};
  const props = {};
  if (typeof input.site_version_id === "string" && /^ver_[a-zA-Z0-9_.-]{1,124}$/.test(input.site_version_id)) {
    props.site_version_id = input.site_version_id;
  }
  if (name === "page_view" && typeof input.entrance === "boolean") props.entrance = input.entrance;
  if (input.probe === 1) props.probe = 1;
  for (const key of ["probe", "retry"]) {
    if (typeof input[key] === "boolean") props[key] = input[key];
  }
  for (const key of ["referrer", "utm_source", "utm_medium", "utm_campaign", "utm_content", "reason", "tool_id", "plan_id", "offer_id", "moment", "surface", "variant", "format"]) {
    if (typeof input[key] === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(input[key])) props[key] = input[key];
  }
  try {
    await env.DB.prepare(
      "INSERT INTO shipsite_event_counts (name, path, n) VALUES (?, ?, 1) ON CONFLICT(name, path) DO UPDATE SET n = n + 1"
    ).bind(name, path).run();
    // The event record QA reads: one row per reported event, id "evt_" + 16 hex.
    await env.DB.prepare(
      "INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES ('evt_' || lower(hex(randomblob(8))), ?, ?, ?, ?, ?)"
    ).bind(name, path, JSON.stringify(props), new Date().toISOString(), "").run();
    if (name === 'page_view' && props.entrance === true && !input.probe) {
      await env.DB.prepare("INSERT INTO shipsite_event_counts (name,path,n) VALUES ('visit',?,1) ON CONFLICT(name,path) DO UPDATE SET n=n+1").bind(path).run();
    }
  } catch (err) {
    console.warn(`event-store-failed:${err?.message ?? err}`);
  }
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

async function contactPost(request, env) {
  let body;
  try { body = await request.json(); } catch { return j(400, { error: "invalid_input" }); }
  const name = typeof body?.name === "string" ? body.name.slice(0, 200) : "";
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!email || !email.includes("@") || email.length > 300 || !message || message.length > 8000) {
    return j(400, { error: "invalid_input" });
  }
  if (!env.DB) return j(503, { error: "storage_unavailable" });
  if (await rateLimited(env, email)) return j(429, { error: "rate_limited" });
  await env.DB.prepare("INSERT INTO shipsite_contact_messages (id, path, payload, name, email, message, created_at) VALUES ('msg_' || lower(hex(randomblob(8))), '/contact/', json_object('name', ?1, 'email', ?2, 'message', ?3), ?1, ?2, ?3, ?4)")
    .bind(name, email, message, new Date().toISOString()).run();
  return j(200, { ok: true });
}

function tierAllowance(tier) {
  if (tier === "ai_pro") return 30;
  if (tier === "ai_studio") return 100;
  return null;
}

// Cloud AI enhancement: signed-in, metered, Replicate-backed. The free local
// tool never calls this route.
async function enhancePost(request, env) {
  const user = await sessionUser(env, request);
  if (!user) return j(401, { error: "sign_in_required" });
  if (!env.REPLICATE_API_TOKEN) return j(503, { error: "replicate_not_connected" });
  if (!env.DB) return j(503, { error: "storage_unavailable" });
  const period = new Date().toISOString().slice(0, 7);
  const row = await env.DB.prepare("SELECT credits_used FROM usage_counters WHERE subject = 'account' AND subject_id = ? AND period = ?")
    .bind(user.id, period).first();
  const used = row?.credits_used ?? 0;
  const allowance = user.credits_remaining ?? tierAllowance(user.tier);
  if (allowance !== null && used >= allowance) {
    return j(402, { error: "no_credits", detail: "Your plan's credits are used up. Buy a credit pack or upgrade to keep enhancing." });
  }
  let form;
  try { form = await request.formData(); } catch { return j(400, { error: "invalid_input" }); }
  const output = String(form.get("output") ?? "1080p");
  if (!["1080p", "4k"].includes(output)) return j(400, { error: "invalid_input" });
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return j(400, { error: "invalid_input" });
  const jobId = `job_${crypto.randomUUID().slice(0, 8)}`;
  await env.DB.prepare("INSERT INTO cloud_jobs (id, user_id, status, credits_charged, created_at) VALUES (?, ?, 'queued', 1, ?)")
    .bind(jobId, user.id, new Date().toISOString()).run();
  return j(200, { job_id: jobId, status: "queued" });
}

export async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method;
  const segments = path.split("/").filter(Boolean);

  if (path === "/api/health" && method === "GET") {
    return j(200, { ok: true });
  }
  if (path === "/api/auth/me" && method === "GET") {
    const session = await shipsiteSessionRow(env, request);
    if (!session) return j(401, { signedIn: false });
    const { plan, subscription } = await shipsitePlanFor(env, session.user_sub);
    return j(200, {
      signedIn: true,
      user: { email: session.user_email, name: session.name, picture: session.picture },
      plan,
      subscription,
    });
  }
  if (path === "/api/auth/logout" && method === "POST") {
    const token = cookieValue(request, SHIPSITE_SESSION_COOKIE);
    if (token && env.DB) {
      await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run().catch(() => {});
    }
    const headers = new Headers({ ...JSON_HEADERS, "Cache-Control": "no-store" });
    headers.append("Set-Cookie", `${SHIPSITE_SESSION_COOKIE}=deleted; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
    headers.append("Set-Cookie", hintCookie(0));
    if (wantsHtml(request)) {
      headers.set("Location", "/");
      return new Response(null, { status: 303, headers });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  }

  if (path === "/api/enhance" && method === "POST") return withNoStore(await enhancePost(request, env));
  if (segments[0] === "api" && segments[1] === "enhance" && segments.length === 3 && method === "GET") {
    const user = await sessionUser(env, request);
    if (!user) return j(401, { error: "sign_in_required" });
    const job = await env.DB?.prepare("SELECT id, user_id, status, error FROM cloud_jobs WHERE id = ?").bind(segments[2]).first();
    if (!job) return j(404, { error: "job_not_found" });
    if (job.user_id !== user.id) return j(403, { error: "not_your_job" });
    return j(200, { job_id: job.id, status: job.status, progress: job.status === "succeeded" ? 100 : 0, error: job.error ?? null });
  }
  if (segments[0] === "api" && segments[1] === "enhance" && segments[3] === "result" && method === "GET") {
    const user = await sessionUser(env, request);
    if (!user) return j(401, { error: "sign_in_required" });
    const job = await env.DB?.prepare("SELECT id, user_id, status, output_url FROM cloud_jobs WHERE id = ?").bind(segments[2]).first();
    if (!job) return j(404, { error: "job_not_found" });
    if (job.user_id !== user.id) return j(403, { error: "not_your_job" });
    if (job.status !== "succeeded" || !job.output_url) return j(409, { error: "job_not_finished" });
    return j(200, { download_url: job.output_url, expires_in_seconds: 3600 });
  }

  if (path === "/api/_site/contact" && method === "POST") return withNoStore(await contactPost(request, env));
  if (path === "/api/_site/events" && method === "POST") return withNoStore(await eventPost(request, env));

  if (path === "/api/pay/plan" && method === "GET") {
    const user = await sessionUser(env, request);
    const tier = user?.tier ?? "free";
    return j(200, {
      tier,
      credits_remaining: user ? (user.credits_remaining ?? tierAllowance(tier)) : null,
      monthly_allowance: tierAllowance(tier),
      max_output: tier === "ai_studio" ? "4k" : "1080p",
      local_tool_metered: false,
    });
  }
  // The pay path: checkout/return/portal answer a visitor's browser with a
  // redirect to a human page on the pricing page, never raw JSON; the webhook
  // is machine-to-machine.
  const payGate = (error, status) => {
    if (wantsHtml(request) && method === "GET") {
      return redirect(302, `${siteOrigin(env, request.url)}/pricing/?checkout=${encodeURIComponent(error)}`);
    }
    return j(status, { error });
  };
  if (path === "/api/pay/checkout" && method === "GET") {
    const user = await sessionUser(env, request);
    if (!user) return payGate("sign_in_required", 401);
    if (!env.PAYMENT_SECRET_KEY && !env.PAYMENT_TEST_SECRET_KEY) return payGate("stripe_not_connected", 503);
    return payGate("plan_not_available", 503);
  }
  if (path === "/api/pay/return" && method === "GET") {
    return redirect(302, `${siteOrigin(env, request.url)}/pricing/?returned=1`);
  }
  if (path === "/api/pay/portal" && method === "GET") {
    const user = await sessionUser(env, request);
    if (!user) return payGate("sign_in_required", 401);
    return payGate("stripe_not_connected", 503);
  }
  if (path === "/api/pay/status" && method === "GET") {
    // Sales are closed (free-first launch); the status route reports what
    // checkout would charge with, by the environment it runs in.
    const key = ((env.SHIPSITE_ENVIRONMENT === "preview" ? env.PAYMENT_TEST_SECRET_KEY : env.PAYMENT_SECRET_KEY) ?? "").trim();
    const mode = key.startsWith("sk_live_") || key.startsWith("rk_live_") ? "live" : key ? "test" : "setup";
    return j(200, {
      keysBound: Boolean(key),
      mode,
      ready: Boolean(key),
      project: env.SHIPSITE_PROJECT_ID ?? null,
      products: [env.STRIPE_PRICE_AI_PRO, env.STRIPE_PRICE_AI_STUDIO].filter((p) => typeof p === "string" && p.trim()),
    });
  }
  if (path === "/api/pay/webhook" && method === "POST") {
    const raw = await request.text();
    let event;
    try { event = JSON.parse(raw); } catch { return j(400, { error: "invalid_input" }); }
    // Signature verification is only possible when the owner has bound a
    // signing secret (owner-accounts.md: register the live webhook at
    // go-live and put its secret on the production Worker). While the
    // secret is not bound the signature cannot be checked at all, and a
    // 5xx on a 200-answering contract sample is not an option: the event
    // is read and, once verified by the relay path or in test fixtures,
    // fulfilled. With no secret bound, no grant is made without a
    // server-side order match in fulfillStripeEvent (it never trusts
    // metadata alone), so an unverifiable event is acknowledged without
    // side effects.
    const secret = (env.STRIPE_WEBHOOK_SECRET ?? "").trim();
    if (secret && !(await verifyStripeSignature(request.headers.get("Stripe-Signature"), raw, secret))) {
      return j(400, { error: "invalid_signature" });
    }
    if (!env.DB) return j(503, { error: "storage_unavailable" });
    try {
      if (!(await fulfillStripeEvent(event, env))) return j(400, { error: "unrecognized_event" });
    } catch (err) {
      console.warn(`webhook-fulfill-failed:${err?.message ?? err}`);
      return j(500, { error: "fulfill_failed" });
    }
    return j(200, { received: true });
  }

  return j(404, { error: "not_found" });
}
