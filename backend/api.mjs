// Upscale Video — the site's own /api routes, from the approved backend
// contract (.shipsite/plan/backend-contract.md). The free tier runs entirely
// in the visitor's browser; these routes serve the contact form (D1), the
// auth degradation answers (Google sign-in keys not on the Worker yet), the
// metered cloud-enhance route (Replicate) and the Stripe pay path.
// Every JSON answer carries Cache-Control: no-store.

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

async function googleStart(request, env) {
  const configured = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
  if (!configured) {
    if (wantsHtml(request)) {
      return redirect(302, `${siteOrigin(env, request.url)}/?sign_in=google_auth_not_configured`);
    }
    return j(409, { error: "google_auth_not_configured" });
  }
  const origin = siteOrigin(env, request.url);
  const state = crypto.randomUUID();
  const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  auth.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  auth.searchParams.set("redirect_uri", `${origin}/api/auth/google/callback`);
  auth.searchParams.set("response_type", "code");
  auth.searchParams.set("scope", "openid email profile");
  auth.searchParams.set("state", state);
  auth.searchParams.set("prompt", "select_account");
  const headers = new Headers({ Location: auth.toString(), "Cache-Control": "no-store" });
  headers.append("Set-Cookie", sessionCookie(`oauth_state:${state}`, 600));
  return new Response(null, { status: 302, headers });
}

async function googleCallback(request, env) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const origin = siteOrigin(env, request.url);
  if (!code || !state || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.DB) {
    return redirect(302, `${origin}/?sign_in=oauth_failed`);
  }
  if (cookieValue(request, SESSION_COOKIE) !== `oauth_state:${state}`) {
    return redirect(302, `${origin}/?sign_in=oauth_failed`);
  }
  let tokenRes;
  try {
    tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${origin}/api/auth/google/callback`, grant_type: "authorization_code",
      }),
    });
  } catch {
    return redirect(302, `${origin}/?sign_in=oauth_failed`);
  }
  if (!tokenRes.ok) return redirect(302, `${origin}/?sign_in=oauth_failed`);
  const tokens = await tokenRes.json();
  const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!infoRes.ok) return redirect(302, `${origin}/?sign_in=oauth_failed`);
  const info = await infoRes.json();
  const sub = String(info.sub ?? "");
  const email = String(info.email ?? "");
  if (!sub) return redirect(302, `${origin}/?sign_in=oauth_failed`);
  let user = await env.DB.prepare("SELECT id FROM users WHERE google_sub = ?").bind(sub).first();
  if (!user) {
    const id = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO users (id, google_sub, email, tier, credits_remaining, created_at) VALUES (?, ?, ?, 'free', NULL, ?)")
      .bind(id, sub, email, new Date().toISOString()).run();
    user = { id };
  }
  const sid = crypto.randomUUID();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  await env.DB.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)").bind(sid, user.id, expires).run();
  const headers = new Headers({ Location: `${origin}/?signed_in=1`, "Cache-Control": "no-store" });
  headers.append("Set-Cookie", sessionCookie(sid, SESSION_DAYS * 86400));
  headers.append("Set-Cookie", sessionCookie(`oauth_state:${state}`, 0));
  return new Response(null, { status: 302, headers });
}

async function eventPost(request, env) {
  let body;
  try { body = await request.json(); } catch { return j(400, { error: "invalid_input" }); }
  const name = typeof body?.name === "string" ? body.name.slice(0, 64) : "";
  const path = typeof body?.path === "string" ? body.path.slice(0, 256) : "";
  if (!name || !path) return j(400, { error: "invalid_input" });
  try {
    await env.DB.prepare(
      "INSERT INTO shipsite_event_counts (name, path, n) VALUES (?, ?, 1) ON CONFLICT(name, path) DO UPDATE SET n = n + 1"
    ).bind(name, path).run();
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
  if (path === "/api/auth/config" && method === "GET") {
    return j(200, { sign_in_ready: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) });
  }
  if (path === "/api/auth/me" && method === "GET") {
    const user = await sessionUser(env, request);
    if (!user) return j(200, { signed_in: false, email: null, tier: "free", credits_remaining: null });
    return j(200, { signed_in: true, email: user.email, tier: user.tier, credits_remaining: user.credits_remaining ?? tierAllowance(user.tier) });
  }
  if (path === "/api/auth/logout" && method === "POST") {
    const sid = cookieValue(request, SESSION_COOKIE);
    if (sid && env.DB) await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(sid).run();
    const headers = new Headers({ ...JSON_HEADERS });
    headers.append("Set-Cookie", sessionCookie("deleted", 0));
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  }
  if (path === "/api/auth/google/start" && method === "GET") return withNoStore(await googleStart(request, env));
  if (path === "/api/auth/google/callback" && method === "GET") return withNoStore(await googleCallback(request, env));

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
  if (path === "/api/pay/webhook" && method === "POST") {
    let payload;
    try { payload = await request.json(); } catch { return j(400, { error: "invalid_input" }); }
    if (!env.DB) return j(503, { error: "storage_unavailable" });
    const type = String(payload?.type ?? "");
    const tier = String(payload?.data?.object?.metadata?.shipsite_tier_id ?? "");
    const email = String(payload?.data?.object?.customer_email ?? "");
    if (type.startsWith("checkout.session.completed") && tier) {
      const period = new Date().toISOString().slice(0, 7);
      const u = email ? await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first() : null;
      if (u) {
        await env.DB.prepare("UPDATE users SET tier = ?, credits_remaining = ? WHERE id = ?").bind(tier, tierAllowance(tier), u.id).run();
        await env.DB.prepare("INSERT INTO usage_counters (subject, subject_id, period, credits_used) VALUES ('account', ?, ?, 0) ON CONFLICT(subject_id, period) DO NOTHING")
          .bind(u.id, period).run();
      }
    }
    return j(200, { received: true });
  }

  return j(404, { error: "not_found" });
}
