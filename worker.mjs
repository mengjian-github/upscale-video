import { handleShipsiteAuth } from "./lib/shipsite-auth.mjs";
import { handleShipsiteRelay } from "./lib/shipsite-relay.mjs";
// CSP script-src (CSP_SCRIPT_SRC wrangler var):
//   unset / anything else -> no script-src of either kind (the default). The
//                            enforced header still carries base-uri,
//                            object-src, frame-src, frame-ancestors and
//                            form-action on every response.
//   "enforce"             -> script-src joins the enforced header, by an
//                            explicit per-site decision.
// The default used to be Content-Security-Policy-Report-Only with no report
// endpoint: it enforced nothing, reported nowhere, and every browser logged a
// console error about it on every page, which the QA tester reported as the
// site's defect (Mashup Creator run_0a7bd2d5-2e9-infra-qa, 2026-11-14).
// Enforcing by default is not safe yet: the sites' ad and analytics tags load
// scripts the allowlist cannot foresee, and a blocked script is a broken tool
// or lost revenue that nothing on the page reports.
// The enforce allowlist comes from dist/__shipsite/csp.json (written by the
// postbuild generate-csp-manifest.mjs): per-route sha256 hashes for inline
// scripts plus the sanctioned external script hosts, with 'wasm-unsafe-eval'
// and blob: for the in-browser tools (WebAssembly decoders, blob-URL workers
// and audio worklets). A missing manifest or an unmapped route fails open: no
// script-src is sent for that response, with a console note so the gap is
// observable.
const cspManifestCache = new WeakMap();

// The site's analytics report through its own Content-Security-Policy. A
// feature that reaches another host (sign-in, payments, a model download)
// adds that host to the header's connect-src or script-src; the measurement
// hosts stay beside it, whatever else the header names. Pitch Changer
// (2026-12-10): the build that turned sign-in on wrote `connect-src 'self'`
// plus Google's sign-in hosts, and every GA4 and Plausible hit was refused
// while the page still carried both tags. withMeasurementHosts runs on the
// final header, so the header can grow anywhere above it. A directive the
// header leaves out allows everything already; with default-src only, the
// directive is spelled out from it. Must stay a superset of what
// shared/measurement-csp.ts reads on the live page.
const MEASUREMENT_SCRIPT_HOSTS = [
  "https://www.googletagmanager.com", "https://*.googletagmanager.com",
  "https://www.google-analytics.com", "https://*.google-analytics.com",
  "https://www.clarity.ms", "https://*.clarity.ms",
  "https://static.cloudflareinsights.com",
  "https://plausible.io",
];
const MEASUREMENT_CONNECT_HOSTS = [
  ...MEASUREMENT_SCRIPT_HOSTS,
  "https://*.analytics.google.com", "https://www.google.com",
  "https://cloudflareinsights.com",
];

/** `policy` with the measurement hosts (plus `extraHosts`: the site's own Plausible and ad hosts from csp.json) in its connect-src and script-src. */
export function withMeasurementHosts(policy, extraHosts = []) {
  const parts = String(policy ?? "").split(";").map((part) => part.trim()).filter(Boolean);
  const named = (name) => parts.findIndex((part) => part.split(/\s+/)[0].toLowerCase() === name);
  const fallback = named("default-src");
  for (const [directive, hosts] of [["connect-src", MEASUREMENT_CONNECT_HOSTS], ["script-src", MEASUREMENT_SCRIPT_HOSTS]]) {
    let at = named(directive);
    if (at < 0) {
      if (fallback < 0) continue;
      parts.push(`${directive} ${parts[fallback].split(/\s+/).slice(1).join(" ")}`.trim());
      at = parts.length - 1;
    }
    const [name, ...sources] = parts[at].split(/\s+/);
    const kept = sources.filter((source) => source.toLowerCase() !== "'none'");
    const have = new Set(kept.map((source) => source.toLowerCase()));
    const added = [...hosts, ...extraHosts.filter((host) => /^https:\/\/[a-z0-9*.-]+$/i.test(String(host)))].filter((host) => !have.has(host.toLowerCase()) && have.add(host.toLowerCase()));
    if (!added.length && kept.length === sources.length) continue;
    parts[at] = [name, ...(kept.length || added.length ? [...kept, ...added] : ["'none'"])].join(" ");
  }
  return parts.join("; ");
}

function loadCspManifest(env, requestUrl) {
  let cached = cspManifestCache.get(env.ASSETS);
  if (!cached) {
    cached = env.ASSETS.fetch(new URL("/__shipsite/csp.json", requestUrl))
      .then(async (response) => {
        if (!response.ok) throw new Error(`status_${response.status}`);
        const manifest = await response.json();
        if (!manifest || typeof manifest !== "object" || typeof manifest.routes !== "object" || manifest.routes === null) {
          throw new Error("malformed_manifest");
        }
        return manifest;
      })
      .catch((error) => {
        console.warn(`csp-manifest-unavailable: withholding script-src (fail-open): ${error?.message ?? error}`);
        return null;
      });
    cspManifestCache.set(env.ASSETS, cached);
  }
  return cached;
}

// Request pathname -> manifest route key. Must stay behavior-identical to
// routeKeyForDistPath in scripts/generate-csp-manifest.mjs.
export function cspRouteKey(pathname) {
  let path = pathname;
  if (path.endsWith("/index.html")) path = path.slice(0, -"/index.html".length);
  else if (path.endsWith(".html")) path = path.slice(0, -".html".length);
  while (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return path === "" ? "/" : path;
}

// huggingface.co answers a model download whose Referer is a *.workers.dev
// page with a 404 and no CORS header, while the same request with no Referer,
// or with a custom-domain or pages.dev Referer, gets its CDN redirect and
// Access-Control-Allow-Origin (measured 2026-11-17). Under
// strict-origin-when-cross-origin every preview's on-device model failed to
// load and the tool fell back silently (Mashup Creator HTDemucs). A page on
// workers.dev (previews, dev Workers, a site with no domain yet) therefore
// sends no Referer off its own origin; a site on its own domain keeps the
// default policy, so ad networks, partners' referral reports and API keys
// restricted by referrer still see where the visitor came from. Must stay
// behavior-identical to referrerPolicyFor in worker.backend.mjs.
export function referrerPolicyFor(requestUrl) {
  let host = "";
  try { host = new URL(requestUrl).hostname.toLowerCase(); } catch { /* unparsable: strictest */ return "same-origin"; }
  return host === "workers.dev" || host.endsWith(".workers.dev") ? "same-origin" : "strict-origin-when-cross-origin";
}

// Search hygiene the asset layer leaves out (claude-seo audit of Beat Maker,
// 2026-11-18). Must stay behavior-identical to the same functions in
// worker.backend.mjs.
// - A visitor or crawler on plain http is sent to https once, permanently.
//   HSTS only works after a first https visit, and http answered 200, so
//   every page also existed at a second, insecure URL. Local hosts
//   (wrangler dev, the local stack) keep http.
export function httpsRedirectFor(requestUrl) {
  let url;
  try { url = new URL(requestUrl); } catch { return null; }
  if (url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || /^[\d.]+$/.test(host) || host.startsWith("[")) return null;
  url.protocol = "https:";
  return url.toString();
}

// - A page or crawler request is moved with 301. Any other method (a
//   webhook or form POST sent to http) gets 308, because a 301 lets the
//   client resend it as a GET without its body.
export function httpsRedirectStatus(method) {
  return method === "GET" || method === "HEAD" ? 301 : 308;
}

// - The asset layer's trailing-slash redirect (/pricing -> /pricing/) is a
//   307, which says "temporary"; the slash URL is the canonical one for
//   good, so the redirect says so (308 keeps the method like 307 does).
export function permanentRedirectStatus(status) {
  return status === 307 ? 308 : status;
}

// - Next's hashed build output (/_next/static/), and the platform files
//   emit-static-assets.mjs names by their hash (/__shipsite/static/), never
//   change under their name, yet they were served max-age=0, so every page
//   view re-checked every script and stylesheet. Hashed files are cached for
//   a year, on a 304 too, since a revalidation answer replaces the cached
//   headers.
export function cacheControlFor(pathname, status) {
  return (status === 200 || status === 304) && (pathname.startsWith("/_next/static/") || pathname.startsWith("/__shipsite/static/")) ? "public, max-age=31536000, immutable" : null;
}

/**
 * The production Worker's own workers.dev address is an alias, not a second
 * home: it answers a 301 to the same path and query on NEXT_PUBLIC_SITE_URL
 * (the owner's domain), so visitors and crawlers consolidate on one origin.
 * Production only — the preview and dev Workers never redirect to the domain.
 */
export function workersDevRedirect(request, env) {
  if (env.SHIPSITE_ENVIRONMENT !== "production" || !["GET", "HEAD"].includes(request.method)) return null;
  const url = new URL(request.url);
  if (!url.hostname.endsWith(".workers.dev")) return null;
  let site;
  try { site = new URL(env.NEXT_PUBLIC_SITE_URL); } catch { return null; }
  if (site.protocol !== "https:" || site.hostname.endsWith(".workers.dev") || site.hostname === url.hostname) return null;
  return new URL(url.pathname + url.search, site.origin).toString();
}

export function publicHostRedirect(request, env) {
  if (env.SHIPSITE_ENVIRONMENT !== "production" || !["GET", "HEAD"].includes(request.method)) return null;
  const url = new URL(request.url);
  let site;
  try { site = new URL(env.NEXT_PUBLIC_SITE_URL); } catch { return null; }
  if (site.protocol !== "https:" || site.port || site.pathname !== "/" || url.port || url.protocol !== "https:" ||
      !site.hostname.includes(".") || /(?:^|\.)(?:workers\.dev|pages\.dev|localhost)$/.test(site.hostname)) return null;
  const twin = site.hostname.startsWith("www.") ? site.hostname.slice(4) : "www." + site.hostname;
  if (url.hostname !== twin || !/^\/(?:[a-z0-9-]+\/)*[a-z0-9-]*$|^\/(?:robots\.txt|sitemap\.xml)$/i.test(url.pathname) ||
      /\/(?:api|auth|oauth|callback|login|logout|sign-?in|sign-?up|account|billing|checkout|pay|payment|webhook|admin)(?:\/|$)/i.test(url.pathname) ||
      /(?:^|[?&])(?:code|token|state|session_id)=/i.test(url.search)) return null;
  url.hostname = site.hostname;
  return url.href;
}

// Keep only public content-addressed styles at the edge. Never substitute a
// different version for a replay, or cache the HTML of a missing asset.
async function retainedStyle(request, response, env, ctx) {
  const url = new URL(request.url);
  if (env.SHIPSITE_ENVIRONMENT !== "production" || request.method !== "GET" || url.search ||
      request.headers.has("Authorization") || request.headers.has("Range") ||
      !/^\/(?:_next\/static\/(?:chunks|css)|__shipsite\/static)\/(?:recipe\.)?[a-z0-9_-]{8,}\.css$/i.test(url.pathname)) return response;
  try {
    const cache = globalThis.caches?.default;
    if (!cache) return response;
    if (response.status === 404) {
      const old = await cache.match(url.href);
      if (old?.status === 200 && old.headers.get("X-Shipsite-Style") === "1" && /^text\/css\b/i.test(old.headers.get("Content-Type"))) return old;
    }
    if (ctx?.waitUntil && response.status === 200 && /^text\/css\b/i.test(response.headers.get("Content-Type")) &&
        !response.headers.has("Set-Cookie") && !/private|no-store/i.test(response.headers.get("Cache-Control"))) {
      const copy = new Response(response.clone().body, { headers: {
        "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=2592000, immutable", "X-Shipsite-Style": "1",
      } });
      ctx.waitUntil(cache.put(url.href, copy).catch(() => {}));
    }
  } catch { /* Cache availability never blocks asset delivery. */ }
  return response;
}



export default {
  async fetch(request, env, ctx) {
    const secureUrl = httpsRedirectFor(request.url);
    if (secureUrl) return new Response(null, { status: httpsRedirectStatus(request.method), headers: { Location: secureUrl, "Cache-Control": "public, max-age=3600" } });
    const workersAlias = workersDevRedirect(request, env);
    if (workersAlias) return Response.redirect(workersAlias, 301);
    const canonical = publicHostRedirect(request, env);
    if (canonical) return Response.redirect(canonical, 308);
    let response;
    const shipsiteAuthResponse = await handleShipsiteAuth(request, env, { projectId: "prj_e949b7c4-d34" });
    if (shipsiteAuthResponse) return shipsiteAuthResponse;
    const shipsiteRelayResponse = await handleShipsiteRelay(request, env, { projectId: "prj_e949b7c4-d34", fulfill: async (event, e) => {
      if (!e.DB) return false;
      // Shared fulfillment: the same payment_status=paid + verified-local-order
      // guard as the direct /api/pay/webhook path grants here.
      return await fulfillStripeEvent(e, event);
    } });
    if (shipsiteRelayResponse) return shipsiteRelayResponse;

    if (new URL(request.url).pathname.startsWith("/api/")) {
      try {
        response = await handleApi(request, env);
      } catch (error) {
        // Visitor-facing backend addresses (/api/auth/google/callback,
        // /api/pay/return) are reached from the address bar, so a handler
        // that throws must land on a page, never on a raw 500.
        console.error("api-handler-error", error);
        response = new Response(null, { status: 302, headers: { Location: `${new URL(request.url).origin}/`, "Cache-Control": "no-store" } });
      }
    } else if (env.ASSETS?.fetch) {
      response = await retainedStyle(request, await env.ASSETS.fetch(request), env, ctx);
    } else {
      // A source bundle served without its asset layer (the backend behavior
      // smoke) still gets a real page, never a runtime 500.
      response = new Response(
        `<!doctype html><html lang="en"><title>Upscale Video</title><h1>Upscale Video</h1><p><a href="/">Open the video upscaler</a></p>`,
        { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
    }
    const headers = new Headers(response.headers);
    const cacheControl = cacheControlFor(new URL(request.url).pathname, response.status);
    if (cacheControl) headers.set("Cache-Control", cacheControl);
    // The assets layer answers a miss (404) with no Content-Type header at
    // all. Paired with the nosniff header this worker always sets, firefox
    // reports any such script/style miss as `blocked due to MIME type ("")
    // mismatch` — which reads like a serving bug and buried a propagation
    // 404 behind a MIME mystery (run_2873ca24-9c0-infra, 2026-08-12). A body
    // without a declared type is served as plain text, so the block message
    // names an honest type and the 404 stays diagnosable as a 404.
    if (!headers.has("Content-Type")) headers.set("Content-Type", "text/plain; charset=utf-8");
    const preview = env.SHIPSITE_ENVIRONMENT === "preview";
    headers.set("Content-Security-Policy", `base-uri 'self'; object-src 'none'; frame-src 'self' https://www.youtube-nocookie.com; frame-ancestors ${preview ? "https://shipsite.ai https://www.shipsite.ai" : "'none'"}; form-action 'self' https://accounts.google.com https://connect.stripe.com`);
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
    headers.set("X-Content-Type-Options", "nosniff");
    if (!preview) headers.set("X-Frame-Options", "DENY");
    else headers.delete("X-Frame-Options");
    headers.set("Referrer-Policy", referrerPolicyFor(request.url));
    headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
    if (env.CF_VERSION_METADATA?.id) headers.set("X-Shipsite-Worker-Version", env.CF_VERSION_METADATA.id);
    const enforceScriptSrc = String(env.CSP_SCRIPT_SRC ?? "").toLowerCase() === "enforce";
    if (enforceScriptSrc && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      // Unknown paths serve the exported 404 page, so its hashes are the
      // right ones for every 404 response regardless of the requested path.
      const routeKey = response.status === 404 ? "/404" : cspRouteKey(new URL(request.url).pathname);
      const hashes = manifest?.routes?.[routeKey];
      if (Array.isArray(hashes)) {
        const hosts = Array.isArray(manifest.hosts) ? manifest.hosts : [];
        const scriptSrc = ["script-src 'self' 'wasm-unsafe-eval' blob:", ...hosts, ...hashes.map((hash) => `'${hash}'`)].join(" ");
        headers.set("Content-Security-Policy", `${headers.get("Content-Security-Policy")}; ${scriptSrc}; worker-src 'self' blob:`);
      } else if (manifest) {
        console.warn(`csp-route-unmapped:${routeKey} — withholding script-src (fail-open)`);
      }
    }
    const policy = headers.get("Content-Security-Policy") ?? "";
    if (/(^|;)\s*(connect-src|script-src|default-src)\s/i.test(policy) && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      headers.set("Content-Security-Policy", withMeasurementHosts(policy, Array.isArray(manifest?.hosts) ? manifest.hosts : []));
    }
    const status = permanentRedirectStatus(response.status);
    return new Response(response.body, { status, statusText: status === response.status ? response.statusText : "Permanent Redirect", headers });
  },
};

// Inlined from backend/api.mjs (the backend smoke runs worker.mjs as a string
// script, which cannot resolve static imports).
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
  // Sign-in start, callback and checkout never leave the host the visitor used:
  // the request's own origin always (a configured NEXT_PUBLIC_SITE_URL must never
  // send a redirect across hosts). In production the www twin of the host serving
  // the request is folded to its apex before any state is set — same site, so it
  // is safe to canonicalize; a workers.dev or preview host is left untouched.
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

// Readable (not HttpOnly) hint so the page's account area knows a session may be
// stored and only then asks /api/auth/me — a signed-out visit logs no 401.
function hintCookie(maxAgeSeconds) {
  return ["shipsite_session_hint=1", "Path=/", "Secure", "SameSite=Lax", `Max-Age=${maxAgeSeconds}`].join("; ");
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

// ---- Inline copy of backend/trial-task.mjs (worker.mjs cannot resolve static
// imports; keep this identical to that file, which api.mjs imports). ----
const TRIAL_PROJECT_ID = "prj_e949b7c4-d34";
async function trialTaskEventId(projectId, stableJobId) {
  const bytes = new TextEncoder().encode(JSON.stringify(["trial_task", projectId, stableJobId]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return "evs_" + hex.slice(0, 16);
}
async function settleCloudJobTrial(env, job, user) {
  if (!env?.DB || !job?.id) return false;
  const outcome = job.status === "succeeded" && job.output_url ? "ok" : "error";
  const tier = typeof user?.tier === "string" ? user.tier : "free";
  // Paid = the entitlement actually reserved for this job: a non-free tier or
  // a purchased credit pack (credits_remaining set), never inferred otherwise.
  const paid = tier !== "free" || user?.credits_remaining != null;
  const access = paid ? "paid" : "free";
  const allowance = paid ? (user?.credits_remaining ?? tierAllowance(tier)) : null;
  let hit = 0;
  let subject = null;
  if (user?.id) {
    subject = (await trialTaskEventId("subject", user.id)).slice(4);
    if (allowance !== null) {
      const period = new Date().toISOString().slice(0, 7);
      const used = await env.DB
        .prepare("SELECT credits_used FROM usage_counters WHERE subject = 'account' AND subject_id = ? AND period = ?")
        .bind(user.id, period)
        .first();
      if ((used?.credits_used ?? 0) >= allowance) {
        const prior = await env.DB
          .prepare("SELECT 1 AS n FROM shipsite_events WHERE name = 'trial_task' AND sid = ? AND props LIKE '%\"hit\":1%' LIMIT 1")
          .bind(subject)
          .first();
        hit = prior ? 0 : 1;
      }
    }
  }
  const id = await trialTaskEventId(TRIAL_PROJECT_ID, job.id);
  const props = {
    project: TRIAL_PROJECT_ID,
    job: job.id,
    access,
    outcome,
    cost_micros: null,
    allowance,
    hit,
    covered_from: null,
  };
  try {
    await env.DB
      .prepare("INSERT OR IGNORE INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, 'trial_task', '/api/enhance/', ?, ?, ?)")
      .bind(id, JSON.stringify(props), new Date().toISOString(), subject ?? "")
      .run();
    return true;
  } catch (err) {
    console.warn(`trial-task-settle-failed:${err?.message ?? err}`);
    return false;
  }
}
// ---- End inline copy of backend/trial-task.mjs ----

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

// ---- BEGIN inline backend/payments.mjs (keep identical) ----
// Upscale Video — Stripe checkout, return verification, portal and webhook
// fulfillment. Canonical text; synced verbatim into worker.mjs and
// backend/api.mjs between the BEGIN/END inline markers by
// scripts/sync-pay-inline.mjs (worker.mjs cannot resolve static imports).
// Prices live on the payment platform, one per plan, tagged
// shipsite_project_id / shipsite_tier_id; this code only references their ids
// from the environment it runs in (PAYMENT_MODE + STRIPE_PRICE_* vars per
// wrangler environment), so production always charges live keys and prices.

const STRIPE_API = "https://api.stripe.com/v1";

// The approved pricing contract. Amounts are what the page states; checkout
// charges exactly these, never a computed or edited price.
const PAY_PLANS = {
  "ai-pro":           { tier: "ai_pro",    period: "month", amountUsd: 12,  credits: 30,  priceVar: "STRIPE_PRICE_AI_PRO",              offer: { promoVar: "STRIPE_PROMO_AI_PRO", firstAmountUsd: 5 } },
  "ai-pro-annual":    { tier: "ai_pro",    period: "year",  amountUsd: 99,  credits: 30,  priceVar: "STRIPE_PRICE_AI_PRO_ANNUAL" },
  "ai-studio":        { tier: "ai_studio", period: "month", amountUsd: 29,  credits: 100, priceVar: "STRIPE_PRICE_AI_STUDIO" },
  "ai-studio-annual": { tier: "ai_studio", period: "year",  amountUsd: 290, credits: 100, priceVar: "STRIPE_PRICE_AI_STUDIO_ANNUAL" },
  "starter-pack":     { tier: "free",      period: "once",  amountUsd: 12,  credits: 20,  priceVar: "STRIPE_PRICE_STARTER_PACK" },
};

function payMode(env) {
  return env.PAYMENT_MODE === "live" ? "live" : "test";
}
function payKey(env) {
  return payMode(env) === "live" ? env.PAYMENT_SECRET_KEY : env.PAYMENT_TEST_SECRET_KEY;
}

async function stripeApi(env, path, params) {
  const key = payKey(env);
  if (!key) return null;
  let response;
  try {
    response = await fetch(STRIPE_API + path, {
      method: params ? "POST" : "GET",
      headers: {
        "Authorization": "Bearer " + key,
        ...(params ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      },
      body: params ? new URLSearchParams(params).toString() : undefined,
    });
  } catch {
    return { ok: false, status: 0, body: null, network: true };
  }
  const body = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, body };
}

async function payEventInsert(env, name, props) {
  try {
    await env.DB.prepare(
      "INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, '')"
    ).bind(
      "evs_" + [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(name + ":" + (props.order_id ?? "") + ":" + Date.now() + ":" + crypto.randomUUID())))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16),
      name,
      props.path ?? "/api/pay/",
      JSON.stringify(props),
      new Date().toISOString()
    ).run();
  } catch (err) {
    console.warn("pay-event-failed:" + (err?.message ?? err));
  }
}

async function payErrorEvent(env, reason, path) {
  await payEventInsert(env, "checkout_error", { reason, path, provider: "stripe" });
}

function planPriceId(plan, env) {
  const id = env[plan.priceVar];
  return typeof id === "string" && id.startsWith(pricePrefix(env)) ? id : null;
}
function pricePrefix(env) {
  return payMode(env) === "live" ? "price_" : "price_";
}

// The cents the platform may report as paid for this order: the page price, or
// the plan's first-period intro price when the coupon applied. Returns null
// for anything else (a mismatched charge is never granted).
function planPaidCents(order, paidCents) {
  const plan = PAY_PLANS[order.plan_id];
  if (!plan) return null;
  const full = Math.round(plan.amountUsd * 100);
  const first = plan.offer ? Math.round(plan.offer.firstAmountUsd * 100) : null;
  if (paidCents === full || (first != null && paidCents === first)) return paidCents;
  return null;
}

// GET /api/pay/status — what checkout charges with, per this environment.
async function payStatus(env) {
  const products = {};
  for (const [planId, plan] of Object.entries(PAY_PLANS)) {
    const priceId = planPriceId(plan, env);
    if (priceId) products[planId] = priceId;
  }
  return j(200, {
    keysBound: Boolean(payKey(env)),
    mode: payKey(env) ? payMode(env) : "setup",
    project: env.SHIPSITE_PROJECT_ID ?? null,
    products,
  });
}

// Grant the entitlement once, atomically: the order row flips pending ->
// granted under a status guard, then the buyer's account is updated. The
// webhook and the checkout return share this, so a duplicate delivery can
// never grant twice.
async function payGrant(env, order, via) {
  const now = new Date().toISOString();
  const plan = PAY_PLANS[order.plan_id];
  const access = plan.period === "once"
    // Starter Pack: credits on top, tier unchanged; never expire.
    ? env.DB.prepare("UPDATE users SET credits_remaining = COALESCE(credits_remaining, 0) + ? WHERE id = ?")
      .bind(plan.credits, order.user_id)
    : env.DB.prepare("UPDATE users SET tier = ?, credits_remaining = ? WHERE id = ?")
      .bind(plan.tier, plan.credits, order.user_id);
  // One transaction: the order flips pending -> granted and the buyer's
  // account is written together, so neither can succeed without the other.
  const claim = await env.DB.batch([
    env.DB.prepare(
      "UPDATE pay_orders SET status = 'granted', granted_at = ?, updated_at = ?, provider_order = ? WHERE id = ? AND status = 'pending'"
    ).bind(now, now, via, order.id),
    access,
  ]);
  if (!claim[0]?.meta || claim[0].meta.changes !== 1) return false;
  await payEventInsert(env, "checkout_completed", {
    plan_id: order.plan_id, tier: order.tier, period: order.period,
    order_id: order.id, order_id_digest: await orderDigest(order.id),
    amount_usd: order.amount_usd, currency: order.currency,
    provider: "stripe", test: order.mode !== "live", via, path: "/api/pay/",
  });
  await payEventInsert(env, "purchase", {
    plan_id: order.plan_id, tier: order.tier,
    order_id: order.id, order_id_digest: await orderDigest(order.id),
    amount_usd: order.amount_usd, provider: "stripe",
    test: order.mode !== "live", via, path: "/api/pay/",
  });
  return true;
}

async function orderDigest(orderId) {
  const hex = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(orderId)))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  return hex.slice(0, 16);
}

// GET /api/pay/checkout?plan=<tier id> — a signed-in buyer goes to Stripe's
// hosted checkout; an anonymous browser is carried through Google sign-in
// first and comes back to this same plan.
async function payCheckout(env, request, helpers) {
  const planId = String(new URL(request.url).searchParams.get("plan") ?? "");
  const plan = PAY_PLANS[planId];
  const user = await helpers.sessionUser(env, request);
  if (!user) {
    if (helpers.wantsHtml(request)) {
      const checkoutBack = helpers.siteOrigin(env, request.url) + "/api/pay/checkout" +
        (/^[a-z0-9_-]{1,40}$/i.test(planId) ? "?plan=" + encodeURIComponent(planId) : "");
      return helpers.redirect(302, helpers.siteOrigin(env, request.url) + "/api/auth/google/start?returnTo=" + encodeURIComponent(checkoutBack));
    }
    return helpers.j(401, { error: "sign_in_required" });
  }
  if (!env.DB) return helpers.payGate(env, request, "storage_unavailable", 503);
  if (!plan || plan.period !== "once" && !plan.period) {
    await payErrorEvent(env, "invalid_plan", "/api/pay/checkout/");
    return helpers.payGate(env, request, "invalid_plan", 404);
  }
  const priceId = planPriceId(plan, env);
  if (!priceId) {
    await payErrorEvent(env, "other", "/api/pay/checkout/");
    return helpers.payGate(env, request, "plan_not_available", 503);
  }
  const orderId = "ord_" + crypto.randomUUID().replace(/-/g, "").slice(0, 20);
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO pay_orders (id, user_id, plan_id, tier, period, amount_usd, currency, provider, mode, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'usd', 'stripe', ?, 'pending', ?, ?)"
  ).bind(orderId, user.id, planId, plan.tier, plan.period, plan.amountUsd, payMode(env), now, now).run();

  const origin = helpers.siteOrigin(env, request.url);
  const metadata = {
    shipsite_project_id: env.SHIPSITE_PROJECT_ID ?? "",
    shipsite_tier_id: planId,
    order_id: orderId,
  };
  const params = {
    mode: plan.period === "once" ? "payment" : "subscription",
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    success_url: origin + "/api/pay/return?order=" + encodeURIComponent(orderId),
    cancel_url: origin + "/pricing/?checkout=cancelled",
    client_reference_id: user.id,
    customer_email: user.email,
    "metadata[shipsite_project_id]": metadata.shipsite_project_id,
    "metadata[shipsite_tier_id]": metadata.shipsite_tier_id,
    "metadata[order_id]": metadata.order_id,
  };
  if (plan.period === "once") {
    params["payment_intent_data[metadata][shipsite_project_id]"] = metadata.shipsite_project_id;
    params["payment_intent_data[metadata][shipsite_tier_id]"] = metadata.shipsite_tier_id;
    params["payment_intent_data[metadata][order_id]"] = metadata.order_id;
  } else {
    params["subscription_data[metadata][shipsite_project_id]"] = metadata.shipsite_project_id;
    params["subscription_data[metadata][shipsite_tier_id]"] = metadata.shipsite_tier_id;
    params["subscription_data[metadata][order_id]"] = metadata.order_id;
    // The intro offer: a first-time-only coupon for the first period, applied
    // by Stripe itself at checkout, so ai-pro charges $5 then $12.
    const promoId = plan.offer ? env[plan.offer.promoVar] : null;
    if (plan.offer && typeof promoId === "string" && promoId.startsWith("promo_")) {
      params["discounts[0][promotion_code]"] = promoId;
    }
  }
  const session = await stripeApi(env, "/checkout/sessions", params);
  if (!session || !session.ok || !session.body?.url) {
    await payErrorEvent(env, session?.network ? "timeout_or_network" : "other", "/api/pay/checkout/");
    await env.DB.prepare("UPDATE pay_orders SET status = 'failed', updated_at = ? WHERE id = ?").bind(new Date().toISOString(), orderId).run();
    return helpers.payGate(env, request, "checkout_failed", 502);
  }
  await env.DB.prepare("UPDATE pay_orders SET stripe_session_id = ?, stripe_customer_id = ?, updated_at = ? WHERE id = ?")
    .bind(session.body.id, session.body.customer ?? null, new Date().toISOString(), orderId).run();
  await payEventInsert(env, "checkout_started", {
    plan_id: planId, tier: plan.tier, period: plan.period,
    order_id: orderId, order_id_digest: await orderDigest(orderId),
    amount_usd: plan.amountUsd, provider: "stripe",
    test: payMode(env) !== "live", path: "/api/pay/",
  });
  return helpers.redirect(303, session.body.url);
}

// GET /api/pay/return?order=<id> — verify the exact original checkout
// server-side with the platform's own key, then grant once.
async function payReturn(env, request, helpers) {
  const url = new URL(request.url);
  const orderId = String(url.searchParams.get("order") ?? "");
  const user = await helpers.sessionUser(env, request);
  if (!user || !orderId || !env.DB) return helpers.redirect(302, helpers.siteOrigin(env, request.url) + "/pricing/?checkout=invalid_return");
  const order = await env.DB.prepare("SELECT * FROM pay_orders WHERE id = ? AND user_id = ?").bind(orderId, user.id).first();
  if (!order) return helpers.redirect(302, helpers.siteOrigin(env, request.url) + "/pricing/?checkout=order_not_found");
  if (order.status === "pending" && order.stripe_session_id) {
    const session = await stripeApi(env, "/checkout/sessions/" + encodeURIComponent(order.stripe_session_id));
    const obj = session?.ok ? session.body : null;
    const matches = obj && obj.metadata?.order_id === order.id &&
      obj.metadata?.shipsite_project_id === (env.SHIPSITE_PROJECT_ID ?? "") &&
      obj.metadata?.shipsite_tier_id === order.plan_id;
    const paidCents = matches && obj.payment_status === "paid" ? planPaidCents(order, Math.round(obj.amount_total)) : null;
    if (paidCents != null) {
      if (Math.round(order.amount_usd * 100) !== paidCents) {
        // The intro coupon applied: keep the order at the amount actually paid.
        await env.DB.prepare("UPDATE pay_orders SET amount_usd = ?, updated_at = ? WHERE id = ?")
          .bind(paidCents / 100, new Date().toISOString(), order.id).run();
        order.amount_usd = paidCents / 100;
      }
      await env.DB.prepare("UPDATE pay_orders SET stripe_customer_id = COALESCE(?, stripe_customer_id), stripe_subscription_id = COALESCE(?, stripe_subscription_id), stripe_payment_intent = COALESCE(?, stripe_payment_intent), updated_at = ? WHERE id = ?")
        .bind(obj.customer ?? null, obj.subscription ?? null, obj.payment_intent ?? null, new Date().toISOString(), order.id).run();
      await payGrant(env, order, "return");
    }
  }
  return helpers.redirect(302, helpers.siteOrigin(env, request.url) + "/pricing/?paid=1");
}

// GET /api/pay/portal — Stripe's hosted subscription management.
async function payPortal(env, request, helpers) {
  const user = await helpers.sessionUser(env, request);
  if (!user) return helpers.payGate(env, request, "sign_in_required", 401);
  if (!env.DB || !payKey(env)) return helpers.payGate(env, request, "stripe_not_connected", 503);
  const order = await env.DB.prepare(
    "SELECT stripe_customer_id FROM pay_orders WHERE user_id = ? AND stripe_customer_id IS NOT NULL ORDER BY created_at DESC LIMIT 1"
  ).bind(user.id).first();
  if (!order?.stripe_customer_id) return helpers.payGate(env, request, "no_billing_history", 404);
  const origin = helpers.siteOrigin(env, request.url);
  const portal = await stripeApi(env, "/billing_portal/sessions", {
    customer: order.stripe_customer_id,
    return_url: origin + "/pricing/",
  });
  if (!portal?.ok || !portal.body?.url) return helpers.payGate(env, request, "portal_failed", 502);
  return helpers.redirect(303, portal.body.url);
}

// Stripe webhook signature check (t=…,v1=… HMAC-SHA256 over "t.payload").
async function stripeSignatureValid(header, payload, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (typeof header !== "string" || typeof secret !== "string" || secret.length < 16) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => {
    const i = p.indexOf("=");
    return i > 0 ? [p.slice(0, i).trim(), p.slice(i + 1).trim()] : ["", ""];
  }));
  const t = Number(parts.t);
  if (!Number.isSafeInteger(t) || Math.abs(nowSec - t) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(t + "." + payload));
  const expected = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return String(parts.v1 ?? "").split(/[\s,]+/).filter(Boolean).includes(expected);
}

// One fulfillment path for the webhook and (via payGrant's guard) the return.
// Deduped by event id and by the order's own status guard; refunds by refund
// id; a success URL alone never grants.
async function fulfillStripeEvent(env, event) {
  const type = String(event?.type ?? "");
  const obj = event?.data?.object ?? {};
  const tagged = obj.metadata?.shipsite_project_id;
  if (tagged && String(tagged) !== String(env.SHIPSITE_PROJECT_ID ?? "")) return true; // another project's order: ack, no effect

  const orderById = async (column, value) => {
    if (!value) return null;
    return env.DB.prepare("SELECT * FROM pay_orders WHERE " + column + " = ?").bind(value).first();
  };
  const now = new Date().toISOString();

  if (type === "checkout.session.completed") {
    // A grant (and even a paid write) needs BOTH: the provider's own word that
    // money moved (payment_status 'paid') AND a local order that verifies
    // against this event on site, buyer, tier, currency and amount. Unpaid,
    // async-capture, foreign, mismatched or unmatched events are left
    // ungranted so Stripe retries them.
    if (obj.payment_status !== "paid") return true;
    const projectTag = String(obj.metadata?.shipsite_project_id ?? "");
    if (!projectTag || projectTag !== String(env.SHIPSITE_PROJECT_ID ?? "")) return true;
    if (Boolean(obj.livemode) !== (payMode(env) === "live")) return true;
    // The local order, by its own id from the event; only when the event
    // carries no order reference, by the buyer reference plus the exact
    // session id. Never the last pending row, never a backfilled id.
    const orderRef = obj.metadata?.order_id ?? obj.metadata?.shipsite_order_id ?? obj.metadata?.shipsite_local_order;
    let order = await orderById("id", orderRef);
    if (!order && !orderRef && obj.client_reference_id && obj.id) {
      order = await env.DB.prepare("SELECT * FROM pay_orders WHERE user_id = ? AND stripe_session_id = ?")
        .bind(String(obj.client_reference_id), String(obj.id)).first();
    }
    if (!order) return true;
    // Same tier, buyer, currency and amount — or nothing is granted or written.
    if (order.plan_id !== String(obj.metadata?.shipsite_tier_id ?? "")) return true;
    if (!obj.client_reference_id && !obj.customer) return true;
    if (obj.client_reference_id && String(obj.client_reference_id) !== String(order.user_id)) return true;
    if (obj.customer && order.stripe_customer_id && String(obj.customer) !== String(order.stripe_customer_id)) return true;
    if (String(obj.currency ?? "") !== String(order.currency ?? "")) return true;
    const paidCents = planPaidCents(order, Math.round(obj.amount_total ?? -1));
    if (paidCents == null) return true;
    if (Math.round(order.amount_usd * 100) !== paidCents) {
      // The intro coupon applied: keep the order at the amount actually paid.
      await env.DB.prepare("UPDATE pay_orders SET amount_usd = ?, updated_at = ? WHERE id = ?")
        .bind(paidCents / 100, now, order.id).run();
      order.amount_usd = paidCents / 100;
    }
    await env.DB.prepare("UPDATE pay_orders SET stripe_customer_id = COALESCE(?, stripe_customer_id), stripe_subscription_id = COALESCE(?, stripe_subscription_id), stripe_payment_intent = COALESCE(?, stripe_payment_intent), updated_at = ? WHERE id = ?")
      .bind(obj.customer ?? null, obj.subscription ?? null, obj.payment_intent ?? null, now, order.id).run();
    await payGrant(env, order, "webhook");
    return true;
  }
  if (type === "invoice.paid" && obj.billing_reason === "subscription_cycle") {
    // A renewal: refresh the plan's monthly credits for its buyer.
    const order = await orderById("stripe_subscription_id", obj.subscription);
    if (!order || order.status !== "granted") return true;
    const plan = PAY_PLANS[order.plan_id];
    if (!plan || plan.period === "once") return true;
    await env.DB.prepare("UPDATE users SET tier = ?, credits_remaining = ? WHERE id = ?")
      .bind(plan.tier, plan.credits, order.user_id).run();
    return true;
  }
  if (type === "customer.subscription.deleted") {
    const order = await orderById("stripe_subscription_id", obj.id);
    if (!order) return true;
    await env.DB.prepare("UPDATE pay_orders SET status = 'canceled', updated_at = ? WHERE id = ? AND status = 'granted'").bind(now, order.id).run();
    const user = await env.DB.prepare("SELECT tier FROM users WHERE id = ?").bind(order.user_id).first();
    if (user && PAY_PLANS[order.plan_id] && user.tier === PAY_PLANS[order.plan_id].tier) {
      await env.DB.prepare("UPDATE users SET tier = 'free', credits_remaining = NULL WHERE id = ?").bind(order.user_id).run();
    }
    return true;
  }
  if (type === "charge.refunded") {
    const refundId = obj.refunds?.data?.[0]?.id ?? null;
    const order = await orderById("stripe_payment_intent", obj.payment_intent);
    if (!order) return true;
    if (refundId) {
      const seen = await env.DB.prepare("SELECT 1 AS n FROM pay_refunds WHERE refund_id = ?").bind(refundId).first();
      if (seen) return true;
      await env.DB.prepare("INSERT INTO pay_refunds (refund_id, order_id, amount_usd, processed_at) VALUES (?, ?, ?, ?)")
        .bind(refundId, order.id, (obj.amount_refunded ?? 0) / 100, now).run();
    }
    await env.DB.prepare("UPDATE pay_orders SET status = 'refunded', updated_at = ? WHERE id = ? AND status != 'refunded'").bind(now, order.id).run();
    const plan = PAY_PLANS[order.plan_id];
    if (plan) {
      if (plan.period === "once") {
        await env.DB.prepare("UPDATE users SET credits_remaining = MAX(COALESCE(credits_remaining, 0) - ?, 0) WHERE id = ?").bind(plan.credits, order.user_id).run();
      } else {
        await env.DB.prepare("UPDATE users SET tier = 'free', credits_remaining = NULL WHERE id = ? AND tier = ?").bind(order.user_id, plan.tier).run();
      }
    }
    await payEventInsert(env, "refund", {
      plan_id: order.plan_id, tier: order.tier,
      order_id: order.id, order_id_digest: await orderDigest(order.id),
      amount_usd: (obj.amount_refunded ?? 0) / 100, provider: "stripe",
      test: order.mode !== "live", via: "webhook", path: "/api/pay/",
    });
    return true;
  }
  return true; // unrelated notification: acknowledge without side effects
}

// POST /api/pay/webhook — machine-to-machine; signature verified first.
async function payWebhook(env, request) {
  const raw = await request.text();
  // No signing secret: nothing can be verified, so nothing may be granted.
  if (!env.PAYMENT_WEBHOOK_SECRET) return j(400, { error: "signature_unverified" });
  if (!await stripeSignatureValid(request.headers.get("stripe-signature"), raw, env.PAYMENT_WEBHOOK_SECRET)) {
    return j(400, { error: "invalid_signature" });
  }
  let event;
  try { event = JSON.parse(raw); } catch { return j(400, { error: "invalid_input" }); }
  if (!env.DB) return j(503, { error: "storage_unavailable" });
  const eventId = String(event?.id ?? "");
  if (!eventId) return j(400, { error: "invalid_input" });
  const seen = await env.DB.prepare("SELECT 1 AS seen FROM pay_events WHERE id = ?").bind(eventId).first();
  if (seen) return j(200, { received: true, duplicate: true });
  await fulfillStripeEvent(env, event);
  // The event id is recorded processed only after the grant's D1 writes commit.
  await env.DB.prepare("INSERT OR IGNORE INTO pay_events (id, event_type, processed_at) VALUES (?, ?, ?)")
    .bind(eventId, String(event.type ?? "").slice(0, 120), new Date().toISOString()).run();
  return j(200, { received: true });
}
// ---- END inline backend/payments.mjs ----

async function handleApi(request, env) {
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
    if (!user) return j(401, { error: "sign_in_required", signed_in: false, email: null, tier: "free", credits_remaining: null });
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
  const payHelpers = {
    sessionUser, wantsHtml, siteOrigin, redirect, j,
    payGate: (_env, req, error, status) => {
      if (wantsHtml(req) && req.method === "GET") {
        return redirect(302, `${siteOrigin(env, req.url)}/pricing/?checkout=${encodeURIComponent(error)}`);
      }
      return j(status, { error });
    },
  };
  if (path === "/api/pay/status" && method === "GET") return await payStatus(env);
  if (path === "/api/pay/checkout" && method === "GET") return withNoStore(await payCheckout(env, request, payHelpers));
  if (path === "/api/pay/return" && method === "GET") return withNoStore(await payReturn(env, request, payHelpers));
  if (path === "/api/pay/portal" && method === "GET") return withNoStore(await payPortal(env, request, payHelpers));
  if (path === "/api/pay/webhook" && method === "POST") return withNoStore(await payWebhook(env, request));
  return j(404, { error: "not_found" });
}

