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

function hintCookie(maxAgeSeconds) {
  return ["shipsite_session_hint=1", "Path=/", "Secure", "SameSite=Lax", `Max-Age=${maxAgeSeconds}`].join("; ");
}
const callbackPath = '/api/auth/google/callback';
const flowName = '__Host-uv_flow';
function loginReady(request, env) {
  return Boolean(env.SHIPSITE_ENVIRONMENT === 'production' && new URL(request.url).protocol === 'https:' && new URL(request.url).host === 'upscalevideo.org' &&
    env.NEXT_PUBLIC_SITE_URL === new URL(request.url).origin && env.DB && env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
}
function unavailable(request) {
  return wantsHtml(request) ? redirect(302, new URL('/?sign_in=google_auth_not_configured', request.url).href) : j(409, {error:'google_auth_not_configured'});
}
function localPath(path) {
  return /^\/(?:[a-zA-Z0-9_-]+\/)*$/.test(path) && !path.startsWith('/api/') && path.length < 240 ? path : '/';
}
const utf = new TextEncoder();
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '');
const unpack = s => Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')), c=>c.charCodeAt(0));
const randomKey = () => b64(crypto.getRandomValues(new Uint8Array(32)));
const flowCookie = value => `${flowName}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${value ? 600 : 0}`;
async function googleStart(request, env) {
  if (!loginReady(request, env)) return unavailable(request);
  const state = randomKey(), nonce = randomKey(), verifier = randomKey();
  const target = localPath(new URL(request.url).searchParams.get('returnTo') || '/');
  const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  auth.search = new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID, redirect_uri:env.NEXT_PUBLIC_SITE_URL + callbackPath, response_type:'code',
    scope:'openid email profile', state, nonce, code_challenge_method:'S256',
    code_challenge:b64(await crypto.subtle.digest('SHA-256',utf.encode(verifier)))});
  return new Response(null,{status:302,headers:{Location:auth.href,'Cache-Control':'no-store','Set-Cookie':flowCookie([state,nonce,verifier,Date.now(),target].join('.'))}});
}
// workerd supports only the 'follow' and 'manual' redirect modes: 'error'
// throws at Request construction, before the request is sent. Fetch with
// 'manual' and refuse any 3xx ourselves, before reading a byte of the
// response, so no Google endpoint can bounce this Worker to another host.
async function fetchNoRedirect(url, init) {
  const response = await fetch(url, { ...init, redirect: 'manual' });
  if (response.status >= 300 && response.status < 400) throw Error('Redirect refused');
  return response;
}
async function verifiedClaims(token, client, nonce) {
  const parts = token.split('.');
  const decode = v => JSON.parse(new TextDecoder().decode(unpack(v)));
  const header = decode(parts[0]);
  if (parts.length !== 3 || header.alg !== 'RS256' || !header.kid) throw Error('header');
  const discovery = await fetchNoRedirect('https://accounts.google.com/.well-known/openid-configuration');
  if (!discovery.ok) throw Error('Discovery failed');
  const metadata = await discovery.json();
  const keysUrl = new URL(metadata.jwks_uri);
  if (metadata.issuer !== 'https://accounts.google.com' || keysUrl.protocol !== 'https:' || keysUrl.host !== 'www.googleapis.com' || keysUrl.pathname !== '/oauth2/v3/certs') throw Error('Unexpected key source');
  const response = await fetchNoRedirect(keysUrl.href);
  if (!response.ok) throw Error('keys');
  const jwk = (await response.json()).keys.find(k=>k.kid === header.kid && k.kty === 'RSA' && k.use === 'sig' && k.alg === 'RS256');
  const key = await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,unpack(parts[2]),utf.encode(parts.slice(0,2).join('.')))) throw Error('signature');
  const c = decode(parts[1]);
  const now = Date.now()/1000;
  if (!['https://accounts.google.com','accounts.google.com'].includes(c.iss) || c.aud !== client ||
      (c.azp !== undefined && c.azp !== client) || c.nonce !== nonce || !Number.isFinite(c.exp) || c.exp <= now ||
      !Number.isFinite(c.iat) || c.iat > now+60 || typeof c.sub !== 'string' || !c.sub ||
      typeof c.email !== 'string' || !c.email || c.email_verified !== true) throw Error('claims');
  return c;
}
async function googleCallback(request, env) {
  if (!loginReady(request, env)) return unavailable(request);
  const url = new URL(request.url), q = url.searchParams;
  const headers = new Headers({'Set-Cookie':flowCookie(''), 'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
  try {
    const [state,nonce,verifier,time,target] = (cookieValue(request,flowName)||'').split('.');
    if (url.pathname !== callbackPath || !state || !nonce || !verifier || q.has('error') ||
        q.getAll('state').length !== 1 || state !== q.get('state') || !q.get('code') || q.getAll('code').length !== 1 ||
        !(Number(time) <= Date.now() && Date.now()-Number(time)<600000)) throw Error('flow');
    const token = await fetchNoRedirect('https://oauth2.googleapis.com/token',{method:'POST',
      body:new URLSearchParams({code:q.get('code'),client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,
        redirect_uri:env.NEXT_PUBLIC_SITE_URL + callbackPath,grant_type:'authorization_code',code_verifier:verifier})});
    if (!token.ok) throw Error('exchange');
    const {sub,email} = await verifiedClaims((await token.json()).id_token,env.GOOGLE_CLIENT_ID,nonce);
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
    headers.set('Location',env.NEXT_PUBLIC_SITE_URL+localPath(target));
    headers.append('Set-Cookie',sessionCookie(sid, SESSION_DAYS*86400));
    headers.append('Set-Cookie',hintCookie(SESSION_DAYS*86400));
  } catch {
    headers.set('Location',env.NEXT_PUBLIC_SITE_URL+'/?sign_in=oauth_failed');
  }
  return new Response(null,{status:302,headers});
}



async function eventPost(request, env) {
  let body;
  try { body = await request.json(); } catch { return j(400, { error: "invalid_input" }); }
  const name = typeof body?.name === "string" ? body.name.slice(0, 64) : "";
  const path = typeof body?.path === "string" ? body.path.slice(0, 256) : "";
  if (!name || !path) return j(400, { error: "invalid_input" });
  // Aggregate measurement: no browser identifiers or server-only events.
  // trial_task is written only by the server settlement path (backend/trial-task.mjs).
  if (request.headers.get("Sec-GPC") === "1" || request.headers.get("DNT") === "1" ||
      /^(visit|checkout_started|checkout_completed|purchase|refund)$/.test(name)) {
    return new Response(null, { status: 204 });
  }
  if (name === "trial_task") return j(403, { error: "server_only_event" });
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

// Server-only trial_task settlement: the canonical module is
// backend/trial-task.mjs; this file imports it (worker.mjs, which must stay
// import-free for the backend smoke, carries an identical inline copy).
export { settleCloudJobTrial, TRIAL_PROJECT_ID, trialTaskEventId } from "./trial-task.mjs";
import { settleCloudJobTrial } from "./trial-task.mjs";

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
    return j(200, { sign_in_ready: loginReady(request, env) });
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
    headers.append("Set-Cookie", hintCookie(0));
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
    if (job.status === "succeeded" || job.status === "failed") await settleCloudJobTrial(env, job, user);
    return j(200, { job_id: job.id, status: job.status, progress: job.status === "succeeded" ? 100 : 0, error: job.error ?? null });
  }
  if (segments[0] === "api" && segments[1] === "enhance" && segments[3] === "result" && method === "GET") {
    const user = await sessionUser(env, request);
    if (!user) return j(401, { error: "sign_in_required" });
    const job = await env.DB?.prepare("SELECT id, user_id, status, output_url FROM cloud_jobs WHERE id = ?").bind(segments[2]).first();
    if (!job) return j(404, { error: "job_not_found" });
    if (job.user_id !== user.id) return j(403, { error: "not_your_job" });
    if (job.status !== "succeeded" || !job.output_url) {
      if (job.status === "failed") await settleCloudJobTrial(env, job, user);
      return j(409, { error: "job_not_finished" });
    }
    await settleCloudJobTrial(env, job, user);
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
    if (!user) {
      if (wantsHtml(request)) {
        // Carry the checkout through sign-in: after signing in, the buyer
        // continues to checkout for the same plan instead of pressing buy again.
        const plan = String(new URL(request.url).searchParams.get("plan") ?? "");
        const checkoutBack = `${siteOrigin(env, request.url)}/api/pay/checkout${/^[a-z0-9_-]{1,40}$/i.test(plan) ? `?plan=${encodeURIComponent(plan)}` : ""}`;
        return redirect(302, `${siteOrigin(env, request.url)}/api/auth/google/start?returnTo=${encodeURIComponent(checkoutBack)}`);
      }
      return payGate("sign_in_required", 401);
    }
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
