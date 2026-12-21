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

// ============================================================
// Payment tiers — the pricing contract (.shipsite/plan/pricing.md).
// Every price the page shows and every checkout charges comes from here.
// ============================================================
const TIERS = {
  "free":         { price_usd: 0,   period: "month", allow: 0,   maxOutput: "1080p" },
  "pro":          { price_usd: 15,  period: "month", allow: 160, maxOutput: "4k" },
  "pro-annual":   { price_usd: 150, period: "year",  allow: 160, maxOutput: "4k" },
  "studio":       { price_usd: 40,  period: "month", allow: 440, maxOutput: "4k" },
  "studio-annual":{ price_usd: 400, period: "year",  allow: 440, maxOutput: "4k" },
  "pack-160":     { price_usd: 19,  period: "none",  allow: 160, maxOutput: "4k" },
};
// The first-month price: $9 for new customers only (applied at checkout).
const INTRO_PRICE_USD = 9;
// 1080p output costs 1 AI second per source second; 2K costs 2, 4K costs 4.
const COST_PER_SECOND = { "720p": 0.5, "1080p": 1, "2k": 2, "4k": 4 };
const FPS_COST_CAP = 30;
// Anonymous visitors get no cloud AI seconds (contract: anonymous_daily_allowance = 0).
const ANONYMOUS_ALLOWANCE = 0;

function tierConfig(id) {
  const tier = TIERS[id];
  if (!tier) return null;
  return { id, ...tier };
}

// The remaining cloud AI seconds of a visitor this month. Signed-in, it is
// the tier's allowance minus this month's charged seconds; anonymous it is 0.
function aiSecondsRemaining(user) {
  if (!user) return ANONYMOUS_ALLOWANCE;
  if (user.credits_remaining === null || user.credits_remaining === undefined) {
    return tierConfig(user.tier)?.allow ?? 0;
  }
  return user.credits_remaining;
}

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
// A browser opening a page or a link (a navigation) as against a script calling
// the route: the navigation is answered with a redirect, the script with JSON.
function isNavigation(request) {
  const mode = request.headers.get("Sec-Fetch-Mode");
  if (mode) return mode.toLowerCase() === "navigate";
  return wantsHtml(request);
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
    .prepare("SELECT u.id, u.email, u.tier, u.tier_status, u.credits_remaining, u.plan_period, u.plan_renews_at, u.provider_customer_id, u.provider_subscription_id, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?")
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
  const cfg = tierConfig(tier);
  return cfg ? cfg.allow : 0;
}

// The seconds a cloud job costs: the source seconds rounded up times the
// output's factor (720p 0.5, 1080p 1, 2K 2, 4K 4), doubled at 60 fps.
function jobCostSeconds(seconds, fps, output) {
  const perSecond = COST_PER_SECOND[String(output ?? "1080p").toLowerCase()] ?? COST_PER_SECOND["1080p"];
  const rate = Number(fps) > FPS_COST_CAP ? 2 : 1;
  return Math.max(1, Math.ceil(Number(seconds) * perSecond * rate));
}

// ============================================================
// Cloud AI jobs — POST /api/ai/jobs, GET /api/ai/jobs/:id,
// GET /api/ai/jobs/:id/source/:token, GET /api/ai/jobs/:id/output
// (backend-contract.md). Signed-in and metered against the tier's monthly
// AI seconds; the free local tool never calls them. The source and the
// output are objects in the VIDEO_BUCKET R2 bucket.
// ============================================================
const AI_RESOLUTIONS = ["720p", "1080p", "2k", "4k"];
const AI_FPS = [30, 60];
const SOURCE_TOKEN_TTL = 3600; // one hour, as the contract states
const SOURCE_MAX_BYTES = 100 * 1024 * 1024; // the Worker's own request limit
const AI_JOB_ROW_DAYS = 90; // a finished job's row is kept this long
const AI_MAX_UNFINISHED = { pro: 3, studio: 10 }; // jobs still running at once
const AI_RATE = { create: 10, status: 60, source: 30, output: 30 }; // per minute

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function hashToken(token) {
  return await sha256Hex(String(token));
}

// A fixed one-minute window per key: true while the key is inside its
// allowance. A storage error never blocks a job.
async function aiAllow(env, key, perMinute) {
  const now = Date.now();
  const windowStart = now - (now % 60000);
  try {
    const row = await env.DB.prepare(
      "INSERT INTO ai_rate_limits (key, window_start, hits) VALUES (?1, ?2, 1) " +
      "ON CONFLICT(key) DO UPDATE SET hits = CASE WHEN ai_rate_limits.window_start = ?2 THEN ai_rate_limits.hits + 1 ELSE 1 END, " +
      "window_start = ?2 RETURNING hits"
    ).bind(key, windowStart).first();
    return (row?.hits ?? 1) <= perMinute;
  } catch {
    return true;
  }
}

// The month's reserved seconds for an account (ai_usage).
async function aiUsage(env, accountId, periodKey) {
  const row = await env.DB.prepare(
    "SELECT seconds_reserved, seconds_used FROM ai_usage WHERE account_id = ? AND period_key = ?"
  ).bind(accountId, periodKey).first();
  return { reserved: row?.seconds_reserved ?? 0, used: row?.seconds_used ?? 0 };
}

// Reserve seconds atomically: fail closed when the account is at its
// allowance, so two parallel posts cannot both pass the check.
async function aiReserve(env, accountId, periodKey, seconds, allowance) {
  const now = Date.now();
  const res = await env.DB.prepare(
    "INSERT INTO ai_usage (account_id, period_key, seconds_reserved, seconds_used, updated_at) " +
    "VALUES (?, ?, ?, 0, ?) ON CONFLICT(account_id, period_key) DO UPDATE SET " +
    "seconds_reserved = seconds_reserved + ?2, updated_at = ?4 " +
    "WHERE seconds_reserved + ?2 <= ?5 RETURNING seconds_reserved"
  ).bind(accountId, periodKey, seconds, now, seconds, allowance).run();
  return Array.isArray(res?.results) && res.results.length > 0;
}

async function aiUnreserve(env, accountId, periodKey, seconds) {
  await env.DB.prepare(
    "UPDATE ai_usage SET seconds_reserved = MAX(0, seconds_reserved - ?), updated_at = ? WHERE account_id = ? AND period_key = ?"
  ).bind(seconds, Date.now(), accountId, periodKey).run();
}

const AI_RATE_LIMITED = { error: "rate_limited", detail: "Too many requests in one minute. Wait a moment and try again." };

// POST /api/ai/jobs — a session, a tier that carries AI seconds, the source
// object in R2 and a one-hour token URL the provider reads it through.
async function aiJobCreate(request, env) {
  const user = await sessionUser(env, request);
  if (!user) return j(401, { error: "unauthenticated" });
  if (!env.DB || !env.VIDEO_BUCKET) return j(503, { error: "storage_unavailable" });
  const tier = user.tier || "free";
  const allowance = tierAllowance(tier);
  if (!allowance) return j(402, { error: "upgrade_required", detail: "Your plan adds cloud AI seconds for 2K, 4K and 60fps output." });
  if (!env.REPLICATE_API_TOKEN) return j(503, { error: "replicate_not_connected", detail: "AI enhancement is not connected on this Worker." });
  if (!(await aiAllow(env, "create:" + user.id, AI_RATE.create))) return j(429, AI_RATE_LIMITED);

  let form;
  try { form = await request.formData(); } catch { return j(400, { error: "invalid_input" }); }
  const resolution = String(form.get("resolution") ?? "1080p");
  const fps = Number(form.get("fps") ?? 30);
  const file = form.get("video");
  if (!AI_RESOLUTIONS.includes(resolution) || !AI_FPS.includes(fps) || !(file instanceof File) || file.size === 0) {
    return j(400, { error: "invalid_input" });
  }
  if (file.size > SOURCE_MAX_BYTES) {
    return j(413, { error: "source_too_large", detail: "This clip is larger than one cloud job takes (100 MB). Trim it and start again." });
  }
  const duration = Number(form.get("duration_seconds") ?? 0);
  const billed = jobCostSeconds(duration || 1, fps, resolution);
  const periodKey = new Date().toISOString().slice(0, 7);

  // Idempotency-Key: the same key and account returns the same job.
  const idem = String(request.headers.get("Idempotency-Key") ?? "").slice(0, 128);
  if (idem) {
    const existing = await env.DB.prepare(
      "SELECT id, status, billed_seconds FROM ai_jobs WHERE account_id = ? AND idempotency_key = ?"
    ).bind(user.id, idem).first();
    if (existing) {
      const used = await aiUsage(env, user.id, periodKey);
      return j(200, {
        job_id: existing.id,
        status: existing.status,
        billed_seconds: existing.billed_seconds,
        remaining_seconds: Math.max(0, allowance - used.reserved),
      });
    }
  }
  const running = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM ai_jobs WHERE account_id = ? AND status IN ('queued', 'processing')"
  ).bind(user.id).first();
  if ((running?.n ?? 0) >= (AI_MAX_UNFINISHED[tier] ?? 3)) {
    return j(429, { error: "too_many_jobs", detail: "Your plan's jobs are still running. Wait for one to finish, then start the next." });
  }
  if (!(await aiReserve(env, user.id, periodKey, billed, allowance))) {
    return j(402, { error: "upgrade_required", detail: "Your plan's cloud AI seconds are used up this month." });
  }

  try {
    const jobId = "job_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const sourceKey = "sources/" + jobId;
    await env.VIDEO_BUCKET.put(sourceKey, await file.arrayBuffer(), {
      httpMetadata: { contentType: file.type || "video/mp4" },
    });
    const token = crypto.randomUUID().replace(/-/g, "").slice(0, 20);
    const tokenHash = await hashToken(token);
    const now = Date.now();
    await env.DB.prepare(
      "INSERT INTO ai_jobs (id, account_id, status, resolution, fps, duration_seconds, billed_seconds, source_key, source_type, source_token_hash, source_token_expires_at, idempotency_key, created_at, updated_at) " +
      "VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(jobId, user.id, resolution, fps, duration || 0, billed, sourceKey, file.type || "video/mp4", tokenHash, now + SOURCE_TOKEN_TTL * 1000, idem || null, now, now).run();
    // Finished rows older than the retention are removed as new jobs arrive.
    env.DB.prepare("DELETE FROM ai_jobs WHERE completed_at IS NOT NULL AND completed_at < ?")
      .bind(now - AI_JOB_ROW_DAYS * 86400000).run().catch(() => {});

    const prediction = await fetch("https://api.replicate.com/v1/predictions", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + env.REPLICATE_API_TOKEN,
        "Content-Type": "application/json",
        Prefer: "wait=0",
      },
      body: JSON.stringify({
        version: env.REPLICATE_MODEL_VERSION || undefined,
        input: {
          video: "https://" + new URL(request.url).host + "/api/ai/jobs/" + jobId + "/source/" + token,
          resolution,
          fps,
        },
      }),
    }).catch(() => null);
    if (prediction && prediction.ok) {
      const pred = await prediction.json();
      await env.DB.prepare("UPDATE ai_jobs SET provider_prediction_id = ?, status = 'processing', updated_at = ? WHERE id = ?")
        .bind(pred.id ?? null, Date.now(), jobId).run();
    }
    const used = await aiUsage(env, user.id, periodKey);
    return j(200, { job_id: jobId, status: "queued", billed_seconds: billed, remaining_seconds: Math.max(0, allowance - used.reserved) });
  } catch (err) {
    await aiUnreserve(env, user.id, periodKey, billed);
    console.warn("ai_job_create_failed:" + (err?.message ?? err));
    return j(503, { error: "storage_unavailable", detail: "The job could not be stored. Nothing was charged." });
  }
}

// A job that has ended no longer needs its source object.
async function aiDropSource(env, job) {
  if (job?.source_key && env.VIDEO_BUCKET) await env.VIDEO_BUCKET.delete(job.source_key).catch(() => {});
}

// GET /api/ai/jobs/:id — session, own job only; polls the provider when a
// prediction id exists and stores the output object on success.
async function aiJobStatus(request, env, id) {
  const user = await sessionUser(env, request);
  if (!user) return j(401, { error: "unauthenticated" });
  if (!env.DB) return j(503, { error: "storage_unavailable" });
  if (!(await aiAllow(env, "status:" + user.id, AI_RATE.status))) return j(429, AI_RATE_LIMITED);
  let job = await env.DB.prepare("SELECT * FROM ai_jobs WHERE id = ?").bind(id).first();
  if (!job || job.account_id !== user.id) return j(404, { error: "not_found" });
  const periodKey = new Date(Number(job.created_at)).toISOString().slice(0, 7);

  if (job.provider_prediction_id && (job.status === "processing" || job.status === "queued") && env.REPLICATE_API_TOKEN) {
    const res = await fetch("https://api.replicate.com/v1/predictions/" + job.provider_prediction_id, {
      headers: { Authorization: "Bearer " + env.REPLICATE_API_TOKEN },
    }).catch(() => null);
    if (res && res.ok) {
      const pred = await res.json();
      if (pred.status === "succeeded") {
        const out = Array.isArray(pred.output) ? pred.output[0] : pred.output;
        let stored = false;
        if (typeof out === "string" && out.startsWith("http") && env.VIDEO_BUCKET) {
          const media = await fetch(out).catch(() => null);
          if (media && media.ok) {
            const contentType = media.headers.get("content-type") || "video/mp4";
            const body = await media.arrayBuffer();
            const outputKey = "outputs/" + (user.tier || "pro") + "/" + job.id;
            await env.VIDEO_BUCKET.put(outputKey, body, { httpMetadata: { contentType } });
            await env.DB.prepare("UPDATE ai_jobs SET output_key = ?, output_type = ?, output_bytes = ?, updated_at = ? WHERE id = ?")
              .bind(outputKey, contentType, body.byteLength, Date.now(), job.id).run();
            stored = true;
          }
        }
        await aiDropSource(env, job);
        const now = Date.now();
        await env.DB.prepare("UPDATE ai_jobs SET status = ?, error_code = ?, completed_at = ?, updated_at = ? WHERE id = ?")
          .bind(stored ? "succeeded" : "failed", stored ? null : "output_unavailable", now, now, job.id).run();
        if (!stored) await aiUnreserve(env, user.id, periodKey, job.billed_seconds);
        job = (await env.DB.prepare("SELECT * FROM ai_jobs WHERE id = ?").bind(id).first()) || job;
      } else if (pred.status === "failed" || pred.status === "canceled") {
        await aiDropSource(env, job);
        const now = Date.now();
        await env.DB.prepare("UPDATE ai_jobs SET status = 'failed', error_code = ?, completed_at = ?, updated_at = ? WHERE id = ?")
          .bind(String(pred.error ?? "provider_failed").slice(0, 200), now, now, job.id).run();
        await aiUnreserve(env, user.id, periodKey, job.billed_seconds);
        job = (await env.DB.prepare("SELECT * FROM ai_jobs WHERE id = ?").bind(id).first()) || job;
      }
    }
  }
  return j(200, {
    job_id: job.id,
    status: job.status,
    billed_seconds: job.billed_seconds,
    output_ready: job.status === "succeeded" && !!job.output_key,
    detail: job.status === "failed" ? String(job.error_code ?? "provider_failed") : null,
  });
}

// GET /api/ai/jobs/:id/source/:token — one-hour token, no session; the
// only way the provider reads the source object.
async function aiJobSource(request, env, id, token) {
  // Contract order: look the job up in D1 and validate the one-time token
  // before any storage is touched, so an unknown job or a bad token is never
  // answered with a storage error.
  if (!env.DB) return j(404, { error: "not_found" });
  const job = await env.DB.prepare("SELECT source_key, source_type, source_token_hash, source_token_expires_at FROM ai_jobs WHERE id = ?").bind(id).first();
  if (!job || !job.source_key) return j(404, { error: "not_found" });
  const hash = await hashToken(token || "");
  if (!token || job.source_token_hash !== hash || Number(job.source_token_expires_at) < Date.now()) {
    return j(403, { error: "token_invalid_or_expired" });
  }
  if (!env.VIDEO_BUCKET) return j(503, { error: "storage_unavailable" });
  if (!(await aiAllow(env, "source:" + id, AI_RATE.source))) return j(429, AI_RATE_LIMITED);
  const object = await env.VIDEO_BUCKET.get(job.source_key);
  if (!object) return j(404, { error: "not_found" });
  const headers = new Headers({
    "Content-Type": object.httpMetadata?.contentType || job.source_type || "video/mp4",
    "Cache-Control": "private, max-age=0",
  });
  return new Response(object.body, { status: 200, headers });
}

// GET /api/ai/jobs/:id/output — session, own job only; streams the result.
async function aiJobOutput(request, env, id) {
  const user = await sessionUser(env, request);
  if (!user) return j(401, { error: "unauthenticated" });
  if (!env.DB || !env.VIDEO_BUCKET) return j(503, { error: "storage_unavailable" });
  const job = await env.DB.prepare("SELECT account_id, status, output_key, output_type, output_bytes FROM ai_jobs WHERE id = ?").bind(id).first();
  if (!job || job.account_id !== user.id) return j(404, { error: "not_found" });
  if (job.status !== "succeeded" || !job.output_key) return j(409, { error: "output_not_ready" });
  if (!(await aiAllow(env, "output:" + user.id, AI_RATE.output))) return j(429, AI_RATE_LIMITED);
  const object = await env.VIDEO_BUCKET.get(job.output_key);
  if (!object) return j(404, { error: "not_found" });
  const headers = new Headers({
    "Content-Type": object.httpMetadata?.contentType || job.output_type || "video/mp4",
    "Content-Disposition": 'attachment; filename="upscaled-' + id + '.mp4"',
    "Cache-Control": "private, no-store",
  });
  if (job.output_bytes) headers.set("Content-Length", String(job.output_bytes));
  return new Response(object.body, { status: 200, headers });
}

// ---------------------------------------------------------------------------
// The plan's paid path (pricing contract): Pro $15/mo, Studio $40/mo, annual at
// $150/$400, and the 160-second pack at $19.  Stripe's hosted Checkout page, the
// entry offer (Pro's first month at $9 for a first purchase), one idempotent
// grant shared by the return and the signed webhook, and the entitlements the
// plan sells.  The prices a page shows come from this same object.
// ---------------------------------------------------------------------------
const PAY_TIERS = {
    "free": {
      "name": "Free",
      "priceUsd": 0,
      "period": "none",
      "seconds": 0,
      "maxOutput": "1080p",
      "ai4k": false,
      "maxFps": null,
      "batchClips": 0,
      "historyDays": 0,
      "checkout": false
    },
    "pro": {
      "name": "Pro",
      "priceUsd": 15,
      "period": "month",
      "seconds": 160,
      "maxOutput": "4k",
      "ai4k": true,
      "maxFps": 60,
      "batchClips": 3,
      "historyDays": 30,
      "checkout": true
    },
    "pro-annual": {
      "name": "Pro",
      "priceUsd": 150,
      "period": "year",
      "seconds": 160,
      "maxOutput": "4k",
      "ai4k": true,
      "maxFps": 60,
      "batchClips": 3,
      "historyDays": 30,
      "checkout": true
    },
    "studio": {
      "name": "Studio",
      "priceUsd": 40,
      "period": "month",
      "seconds": 440,
      "maxOutput": "4k",
      "ai4k": true,
      "maxFps": 60,
      "batchClips": 10,
      "historyDays": 90,
      "checkout": true
    },
    "studio-annual": {
      "name": "Studio",
      "priceUsd": 400,
      "period": "year",
      "seconds": 440,
      "maxOutput": "4k",
      "ai4k": true,
      "maxFps": 60,
      "batchClips": 10,
      "historyDays": 90,
      "checkout": true
    },
    "pack-160": {
      "name": "160 AI Seconds",
      "priceUsd": 19,
      "period": "none",
      "seconds": 160,
      "maxOutput": "4k",
      "ai4k": true,
      "maxFps": 60,
      "batchClips": 3,
      "historyDays": 60,
      "checkout": true
    }
  };
// Tier ids the carried site granted before this plan; they keep their plan.
const PAY_TIER_ALIASES = { ai_pro: "pro", ai_pro_annual: "pro-annual", ai_studio: "studio", ai_studio_annual: "studio-annual" };
const PAY_ENTRY = {"id":"entry-pro-9","tierId":"pro","priceUsd":9,"listUsd":15,"period":"month","promoCode":"UPSVIDEO9"};
const PAY_CURRENCY = "usd";
const PAY_PRICE_ENV = {
  "pro": "STRIPE_PRICE_PRO",
  "pro-annual": "STRIPE_PRICE_PRO_ANNUAL",
  "studio": "STRIPE_PRICE_STUDIO",
  "studio-annual": "STRIPE_PRICE_STUDIO_ANNUAL",
  "pack-160": "STRIPE_PRICE_PACK_160",
};

function payTierId(raw) {
  const id = String(raw || "").trim();
  return PAY_TIER_ALIASES[id] || id;
}

// The environment decides which key charges: the preview binds the test key,
// production the live key.  Never inferred from which key happens to be set.
function payKey(env) {
  const production = String(env.SHIPSITE_ENVIRONMENT || "") === "production";
  return (production ? env.PAYMENT_SECRET_KEY : env.PAYMENT_TEST_SECRET_KEY) || "";
}
function payMode(env) {
  const key = payKey(env);
  if (!key) return "setup";
  return /^sk_live_|^rk_live_/.test(key) ? "live" : "test";
}

// The price this environment's checkout charges, read from the Worker env.
function payPriceId(env, tierId) {
  const key = PAY_PRICE_ENV[tierId];
  return (key ? env[key] : null) || null;
}
function payProjectId(env) {
  const id = String(env.SHIPSITE_PROJECT_ID || "").trim();
  return id || null;
}

// Stripe's form encoding: nested objects and arrays become bracket keys.
function stripeForm(value, prefix, out) {
  out = out || [];
  if (value === null || value === undefined) return out;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) stripeForm(value[i], prefix + "[" + i + "]", out);
  } else if (typeof value === "object") {
    for (const k in value) stripeForm(value[k], prefix ? prefix + "[" + k + "]" : k, out);
  } else {
    out.push(encodeURIComponent(prefix) + "=" + encodeURIComponent(String(value)));
  }
  return out;
}

async function stripeFetch(env, path, init) {
  const key = payKey(env);
  if (!key) throw new Error("stripe_key_missing");
  const resp = await fetch("https://api.stripe.com" + path, {
    method: (init && init.method) || "GET",
    body: init && init.body,
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/x-www-form-urlencoded" },
  });
  const text = await resp.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = null; }
  if (!resp.ok) {
    const msg = (body && body.error && body.error.message) || text.slice(0, 200);
    const err = new Error("stripe_" + resp.status + ": " + msg);
    err.status = resp.status;
    throw err;
  }
  return body;
}

// The entry-offer promotion: the environment's own id when the deploy records
// one, else found by code or created once; first-time customers only, so a
// buyer who cancels never gets the $9 month again.
async function entryPromoId(env) {
  if (env.STRIPE_ENTRY_PROMO_ID) return env.STRIPE_ENTRY_PROMO_ID;
  const code = env.STRIPE_ENTRY_PROMO_CODE || PAY_ENTRY.promoCode;
  const listed = await stripeFetch(env, "/v1/promotion_codes?limit=10&code=" + encodeURIComponent(code));
  const found = (listed.data || [])[0];
  if (found) return found.id;
  const coupon = await stripeFetch(env, "/v1/coupons", {
    method: "POST",
    body: stripeForm({
      amount_off: Math.round((PAY_ENTRY.listUsd - PAY_ENTRY.priceUsd) * 100),
      currency: PAY_CURRENCY,
      duration: "once",
      name: "First month of Pro",
    }).join("&"),
  });
  const promo = await stripeFetch(env, "/v1/promotion_codes", {
    method: "POST",
    body: stripeForm({ coupon: coupon.id, code, first_time_transaction: true, active: true }).join("&"),
  });
  return promo.id;
}

async function payCreateOrder(env, accountId, tierId, period, amountCents, mode, intro) {
  const id = "po_" + crypto.randomUUID().replace(/-/g, "").slice(0, 20);
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO pay_orders (id, account_id, tier_id, period, amount_cents, currency, mode, project_id, status, provider, intro_applied, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'stripe', ?, ?, ?)"
  ).bind(id, accountId, tierId, period, amountCents, PAY_CURRENCY, mode, payProjectId(env), intro ? 1 : 0, now, now).run();
  return id;
}

function payUserState(user) {
  if (!user) return null;
  return {
    tier: payTierId(user.tier),
    status: user.tier_status || null,
    secondsRemaining: aiSecondsRemaining(user),
    renewsAt: user.plan_renews_at || null,
    packSeconds: user.pack_seconds ?? null,
  };
}

// GET /api/pay/status — what this environment can really do, the price ids its
// checkout charges with, and the entry offer's numbers from the contract (a
// page never types a price of its own).
async function payStatus(request, env) {
  const mode = payMode(env);
  const user = await sessionUser(env, request);
  const products = {};
  let forSale = 0;
  let priced = 0;
  for (const id in PAY_TIERS) {
    if (!PAY_TIERS[id].checkout) continue;
    forSale++;
    const price = payPriceId(env, id);
    products[id] = price || null;
    if (price) priced++;
  }
  return j(200, {
    ready: mode !== "setup" && forSale > 0 && priced === forSale && !!payProjectId(env),
    mode,
    keysBound: mode !== "setup",
    project: payProjectId(env),
    products,
    entryOffer: {
      id: PAY_ENTRY.id,
      tierId: PAY_ENTRY.tierId,
      priceUsd: PAY_ENTRY.priceUsd,
      listUsd: PAY_ENTRY.listUsd,
      period: PAY_ENTRY.period,
      promoCode: env.STRIPE_ENTRY_PROMO_CODE || PAY_ENTRY.promoCode,
    },
    tiers: Object.keys(PAY_TIERS).map((id) => Object.assign({ id }, PAY_TIERS[id], { priceId: payPriceId(env, id) })),
    plan: payUserState(user),
  });
}

// The numbers the Worker enforces for one tier, in the words GET /api/pay/plan
// lists them (owner-accounts.md): a paid tier's number is never the free one.
function payLimits(cfg) {
  return {
    ai_seconds_per_month: cfg.seconds,
    max_output: cfg.maxOutput,
    ai_4k: cfg.ai4k,
    max_fps: cfg.maxFps,
    batch_clips: cfg.batchClips,
    history_days: cfg.historyDays,
  };
}

// GET /api/pay/plan — what the caller's tier allows and has used, every tier's
// limits, and (with ?session_id=) what became of the purchase that session made.
async function payPlan(request, env) {
  const sessionId = new URL(request.url).searchParams.get("session_id");
  if (sessionId) return payPlanSession(env, sessionId);
  const user = await sessionUser(env, request);
  const tierId = user ? payTierId(user.tier) : "free";
  const cfg = PAY_TIERS[tierId] || PAY_TIERS.free;
  const plans = {};
  for (const id in PAY_TIERS) plans[id] = { limits: payLimits(PAY_TIERS[id]) };
  const remaining = user ? Number(aiSecondsRemaining(user)) || 0 : 0;
  return j(200, {
    paid: Boolean(user && cfg.checkout),
    plan: tierId,
    limits: payLimits(cfg),
    used: { ai_seconds: user ? Math.max(0, cfg.seconds - remaining) : 0 },
    plans,
    offers: [],
  });
}

// GET /api/pay/plan?session_id=… — whether the purchase that hosted checkout
// session made was ever granted, and what became of it.  The session id is the
// only key: nothing about the buyer or the order is answered with it.
async function payPlanSession(env, sessionId) {
  const id = String(sessionId).slice(0, 200);
  const row = env.DB
    ? await env.DB.prepare("SELECT tier_id, status FROM pay_orders WHERE provider_session_id = ? LIMIT 1").bind(id).first()
    : null;
  const status = !row || row.status === "pending" || row.status === "failed"
    ? "pending"
    : row.status === "refunded" ? "refunded" : row.status === "revoked" ? "canceled" : "active";
  return j(200, { status, plan: row ? payTierId(row.tier_id) : null, paid: status !== "pending" });
}

// The order is written before the visitor is sent to the hosted page, so a
// return or a webhook always finds it.  A navigation (the checkout link) is
// answered with a redirect to Stripe or to a human page, never raw JSON.
async function payStart(request, env, rawTier, navigate) {
  const origin = siteOrigin(env, request.url);
  const fail = (code, status) => (navigate
    ? redirect(303, origin + "/pricing/?checkout=" + encodeURIComponent(code))
    : j(status, { error: code }));
  let user;
  try { user = await sessionUser(env, request); } catch (e) { return fail("storage_unavailable", 503); }
  // A browser opening the buy link goes to the site's sign-in entry (302); a
  // script calling the route gets the 401 it asked for.
  if (!user) return navigate
    ? redirect(302, origin + "/pricing/?checkout=sign_in_required")
    : j(401, { error: "unauthorized" });
  const mode = payMode(env);
  if (mode === "setup") return fail("payments_not_connected", 503);
  const projectId = payProjectId(env);
  if (!projectId || !env.DB) return fail("payments_not_connected", 503);
  const tierId = payTierId(rawTier);
  const tier = PAY_TIERS[tierId];
  if (!tier || !tier.checkout) return fail("unknown_tier", 400);
  const priceId = payPriceId(env, tierId);
  if (!priceId) return fail("price_not_configured", 409);
  // The entry offer belongs to a first purchase only: an account that already
  // bought (or cancelled and came back) pays the list price.
  const prior = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM pay_orders WHERE account_id = ? AND status IN ('granted', 'revoked', 'refunded')"
  ).bind(user.id).first();
  let intro = tierId === PAY_ENTRY.tierId && !(prior && Number(prior.n) > 0);
  let amountCents = Math.round((intro ? PAY_ENTRY.priceUsd : tier.priceUsd) * 100);
  const orderId = await payCreateOrder(env, user.id, tierId, tier.period, amountCents, mode, intro);
  const tag = { shipsite_project_id: projectId, shipsite_tier_id: tierId, project_id: projectId, tier_id: tierId, order_id: orderId };
  const params = {
    mode: tier.period === "none" ? "payment" : "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: origin + "/api/pay/return?session={CHECKOUT_SESSION_ID}",
    cancel_url: origin + "/pricing/?checkout=cancelled",
    client_reference_id: orderId,
    customer_email: user.email || undefined,
    metadata: tag,
  };
  if (tier.period !== "none") params.subscription_data = { metadata: tag };
  let session = null;
  if (intro) {
    try {
      params.discounts = [{ promotion_code: await entryPromoId(env) }];
      session = await stripeFetch(env, "/v1/checkout/sessions", { method: "POST", body: stripeForm(params).join("&") });
    } catch (e) {
      console.warn("[pay] entry offer not applied", e && e.message);
      session = null;
    }
    if (!session) {
      // The provider refused the first-purchase discount: sell at the list price.
      intro = false;
      amountCents = Math.round(tier.priceUsd * 100);
      delete params.discounts;
      await env.DB.prepare("UPDATE pay_orders SET amount_cents = ?, intro_applied = 0, updated_at = ? WHERE id = ?")
        .bind(amountCents, new Date().toISOString(), orderId).run();
    }
  }
  if (!session) {
    try {
      session = await stripeFetch(env, "/v1/checkout/sessions", { method: "POST", body: stripeForm(params).join("&") });
    } catch (e) {
      console.warn("[pay] checkout failed", e && e.message);
      await env.DB.prepare("UPDATE pay_orders SET status = 'failed', updated_at = ? WHERE id = ?")
        .bind(new Date().toISOString(), orderId).run();
      return fail("checkout_unavailable", 502);
    }
  }
  await env.DB.prepare("UPDATE pay_orders SET provider_session_id = ?, updated_at = ? WHERE id = ?")
    .bind(session.id, new Date().toISOString(), orderId).run();
  return navigate
    ? redirect(303, session.url)
    : j(200, { url: session.url, sessionId: session.id, orderId, amountUsd: amountCents / 100, intro });
}

async function payStartPost(request, env) {
  let body = {};
  try { body = await request.json(); } catch { body = {}; }
  return payStart(request, env, body.tier || body.plan || "", false);
}

// The one grant, keyed by the provider's session so a return and a webhook for
// the same payment can never grant twice.  Every binding is checked first: the
// buyer's session, the tier, the amount actually paid and the currency.
async function grantOrder(env, args) {
  const now = new Date().toISOString();
  const sessionId = args.sessionId || null;
  let order = null;
  if (args.orderId) order = await env.DB.prepare("SELECT * FROM pay_orders WHERE id = ?").bind(args.orderId).first();
  if (!order && sessionId) order = await env.DB.prepare("SELECT * FROM pay_orders WHERE provider_session_id = ?").bind(sessionId).first();
  if (!order) return { granted: false, reason: "no_order" };
  if (order.status !== "pending") {
    return { granted: false, duplicate: order.status === "granted", reason: "order_" + order.status, tier: order.tier_id };
  }
  const tier = PAY_TIERS[order.tier_id];
  if (!tier || !tier.checkout) return { granted: false, reason: "unknown_tier" };
  if (args.buyerId && args.buyerId !== order.account_id) return { granted: false, reason: "wrong_buyer" };
  if (args.tierId && payTierId(args.tierId) !== order.tier_id) return { granted: false, reason: "tier_mismatch" };
  if (args.amountTotal != null && Number(args.amountTotal) !== Number(order.amount_cents)) return { granted: false, reason: "amount_mismatch" };
  if (args.currency && String(args.currency).toLowerCase() !== String(order.currency).toLowerCase()) return { granted: false, reason: "currency_mismatch" };
  if (args.mode && args.mode !== order.mode) return { granted: false, reason: "mode_mismatch" };
  // One atomic gate: only the first caller moves the order out of 'pending'.
  const gate = await env.DB.prepare(
    "UPDATE pay_orders SET status = 'granted', provider_customer_id = COALESCE(?, provider_customer_id), provider_subscription_id = COALESCE(?, provider_subscription_id), provider_payment_intent = COALESCE(?, provider_payment_intent), updated_at = ? WHERE id = ? AND status = 'pending'"
  ).bind(args.customerId || null, args.subscriptionId || null, args.paymentIntent || null, now, order.id).run();
  const changed = Number(gate && gate.meta && gate.meta.changes != null ? gate.meta.changes : (gate && gate.changes) || 0);
  if (changed !== 1) return { granted: false, duplicate: true, reason: "already_granted", tier: order.tier_id };
  if (order.tier_id === "pack-160") {
    await env.DB.prepare(
      "INSERT INTO ai_pack_balance (account_id, seconds_remaining, updated_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET seconds_remaining = seconds_remaining + excluded.seconds_remaining, updated_at = excluded.updated_at"
    ).bind(order.account_id, tier.seconds, now).run();
  } else {
    const renewsAt = new Date(Date.now() + (order.period === "year" ? 365 : 30) * 86400000).toISOString();
    await env.DB.prepare(
      "UPDATE users SET tier = ?, tier_status = 'active', credits_remaining = ?, plan_period = ?, plan_renews_at = ?, provider_customer_id = COALESCE(?, provider_customer_id), provider_subscription_id = COALESCE(?, provider_subscription_id)" + USER_TOUCH + " WHERE id = ?"
    ).bind(order.tier_id, tier.seconds, order.period, renewsAt, args.customerId || null, args.subscriptionId || null, ...(hasUpdatedAt ? [now] : []), order.account_id).run();
  }
  if (sessionId) {
    await env.DB.prepare("INSERT OR IGNORE INTO pay_events (id, order_id, kind, created_at) VALUES (?, ?, 'grant', ?)")
      .bind("grant:" + sessionId, order.id, now).run();
  }
  return { granted: true, tier: order.tier_id, seconds: tier.seconds };
}

async function verifyCheckoutSession(env, sessionId) {
  const session = await stripeFetch(env, "/v1/checkout/sessions/" + encodeURIComponent(sessionId));
  const paid = session.payment_status === "paid";
  const subscriptionId = typeof session.subscription === "string" ? session.subscription : null;
  let paymentIntent = typeof session.payment_intent === "string" ? session.payment_intent : null;
  if (!paymentIntent && subscriptionId) {
    try {
      const invoices = await stripeFetch(env, "/v1/invoices?subscription=" + encodeURIComponent(subscriptionId) + "&limit=1");
      const first = invoices.data && invoices.data[0];
      if (first && typeof first.payment_intent === "string") paymentIntent = first.payment_intent;
    } catch (e) {
      console.warn("[pay] invoice lookup failed", e && e.message);
    }
  }
  return { session, paid, paymentIntent, subscriptionId };
}

// GET /api/pay/return?session=... — retrieve that exact session with this
// environment's own key, verify it and its bindings, grant once, then back to
// the tool with the plan.  A failure goes to a human page, never raw JSON.
async function payReturn(request, env) {
  const url = new URL(request.url);
  const origin = siteOrigin(env, request.url);
  const sessionId = url.searchParams.get("session") || url.searchParams.get("session_id") || "";
  if (!sessionId || payMode(env) === "setup" || !env.DB) return redirect(303, origin + "/pricing/?pay=failed");
  let user;
  try { user = await sessionUser(env, request); } catch (e) { return redirect(303, origin + "/pricing/?pay=failed"); }
  if (!user) return redirect(303, origin + "/pricing/?pay=sign_in_required");
  let verified;
  try { verified = await verifyCheckoutSession(env, sessionId); } catch (e) {
    console.warn("[pay] return verify failed", e && e.message);
    return redirect(303, origin + "/pricing/?pay=failed");
  }
  if (!verified.paid) return redirect(303, origin + "/pricing/?pay=pending");
  const md = verified.session.metadata || {};
  const res = await grantOrder(env, {
    orderId: md.order_id || verified.session.client_reference_id || null,
    sessionId,
    customerId: verified.session.customer || null,
    subscriptionId: verified.subscriptionId,
    paymentIntent: verified.paymentIntent,
    tierId: md.tier_id || md.shipsite_tier_id || null,
    buyerId: user.id,
    amountTotal: verified.session.amount_total,
    currency: verified.session.currency,
  });
  if (!res.granted && !res.duplicate) {
    console.warn("[pay] return not granted", res.reason || "");
    return redirect(303, origin + "/pricing/?pay=" + (res.reason === "wrong_buyer" ? "wrong_account" : "failed"));
  }
  return redirect(303, origin + "/?pay=success&tier=" + encodeURIComponent(res.tier || md.tier_id || ""));
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function stripeSigCheck(payload, header, secret) {
  if (!header || !secret) return false;
  let t = null;
  const signatures = [];
  const pairs = header.split(",");
  for (let i = 0; i < pairs.length; i++) {
    const kv = pairs[i];
    const eq = kv.indexOf("=");
    if (eq < 0) continue;
    const key = kv.slice(0, eq).trim();
    const value = kv.slice(eq + 1).trim();
    if (key === "t") t = value;
    else if (key === "v1") signatures.push(value);
  }
  if (!t || !signatures.length) return false;
  const age = Math.floor(Date.now() / 1000) - Number(t);
  if (!Number.isFinite(age) || Math.abs(age) > 300) return false;
  try {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = await crypto.subtle.sign("HMAC", key, enc.encode(t + "." + payload));
    const bytes = new Uint8Array(mac);
    let hex = "";
    for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, "0");
    for (let i = 0; i < signatures.length; i++) if (safeEqual(signatures[i], hex)) return true;
    return false;
  } catch {
    return false;
  }
}

async function revokePlan(env, order, status, now) {
  await env.DB.prepare("UPDATE pay_orders SET status = ?, updated_at = ? WHERE id = ?").bind(status, now, order.id).run();
  if (order.tier_id === "pack-160") {
    const pack = PAY_TIERS["pack-160"];
    await env.DB.prepare("UPDATE ai_pack_balance SET seconds_remaining = MAX(0, seconds_remaining - ?), updated_at = ? WHERE account_id = ?")
      .bind(pack.seconds, now, order.account_id).run();
  } else {
    await env.DB.prepare(
      "UPDATE users SET tier = 'free', tier_status = ?, credits_remaining = 0, plan_period = NULL, plan_renews_at = NULL" + USER_TOUCH + " WHERE id = ?"
    ).bind(status === "refunded" ? "refunded" : "canceled", ...(hasUpdatedAt ? [now] : []), order.account_id).run();
  }
}

// POST /api/pay/webhook — signature verified, deduplicated by the provider's
// event id, one atomic grant; a notification for another project is
// acknowledged with no side effect.
async function payWebhook(request, env) {
  const payload = await request.text();
  const secret = env.STRIPE_WEBHOOK_SECRET || "";
  if (!secret) return j(409, { error: "webhook_secret_missing" });
  const header = request.headers.get("Stripe-Signature") || "";
  if (!(await stripeSigCheck(payload, header, secret))) return j(400, { error: "bad_signature" });
  let event = null;
  try { event = JSON.parse(payload); } catch { return j(400, { error: "bad_json" }); }
  if (!event || !event.id || !event.type || !env.DB) return j(400, { error: "bad_event" });
  const now = new Date().toISOString();
  const seen = await env.DB.prepare("SELECT id FROM pay_events WHERE id = ?").bind(event.id).first();
  if (seen) return j(200, { ok: true, duplicate: true });
  const obj = event.data && event.data.object ? event.data.object : {};
  const md = obj.metadata || {};
  const projectId = md.project_id || md.shipsite_project_id || null;
  if (projectId && projectId !== payProjectId(env)) {
    await env.DB.prepare("INSERT OR IGNORE INTO pay_events (id, order_id, kind, created_at) VALUES (?, NULL, ?, ?)")
      .bind(event.id, event.type, now).run();
    return j(200, { ok: true, ignored: "other_project" });
  }
  try {
    if (event.type === "checkout.session.completed") {
      if (obj.payment_status === "paid") {
        await grantOrder(env, {
          orderId: md.order_id || obj.client_reference_id || null,
          sessionId: obj.id,
          customerId: obj.customer || null,
          subscriptionId: typeof obj.subscription === "string" ? obj.subscription : null,
          paymentIntent: typeof obj.payment_intent === "string" ? obj.payment_intent : null,
          tierId: md.tier_id || md.shipsite_tier_id || null,
          amountTotal: obj.amount_total,
          currency: obj.currency,
        });
      }
    } else if (event.type === "invoice.paid" || event.type === "invoice.payment_succeeded") {
      const sub = typeof obj.subscription === "string" ? obj.subscription : (obj.subscription && obj.subscription.id) || null;
      const order = sub
        ? await env.DB.prepare("SELECT * FROM pay_orders WHERE provider_subscription_id = ? ORDER BY created_at DESC LIMIT 1").bind(sub).first()
        : null;
      if (order) {
        const tier = PAY_TIERS[order.tier_id];
        const intent = typeof obj.payment_intent === "string" ? obj.payment_intent : null;
        // The first invoice belongs to the checkout session's own grant.
        if (order.status === "pending" && intent) {
          await env.DB.prepare("UPDATE pay_orders SET provider_payment_intent = COALESCE(provider_payment_intent, ?), updated_at = ? WHERE id = ?")
            .bind(intent, now, order.id).run();
        } else if (order.status === "granted" && tier && Number(obj.amount_paid) === Math.round(tier.priceUsd * 100)) {
          // A renewal at the plan's own price refills the monthly allowance.
          const renewsAt = obj.lines && obj.lines.data && obj.lines.data[0] && obj.lines.data[0].period && obj.lines.data[0].period.end
            ? new Date(obj.lines.data[0].period.end * 1000).toISOString()
            : new Date(Date.now() + (order.period === "year" ? 365 : 30) * 86400000).toISOString();
          await env.DB.prepare(
            "UPDATE users SET tier = ?, tier_status = 'active', credits_remaining = ?, plan_renews_at = ?" + USER_TOUCH + " WHERE id = ?"
          ).bind(order.tier_id, tier.seconds, renewsAt, ...(hasUpdatedAt ? [now] : []), order.account_id).run();
          await env.DB.prepare("INSERT OR IGNORE INTO pay_events (id, order_id, kind, created_at) VALUES (?, ?, 'renewal', ?)")
            .bind("renewal:" + (obj.id || event.id), order.id, now).run();
        } else if (order.status === "granted") {
          console.warn("[pay] renewal amount not recognised", obj.id, obj.amount_paid);
        }
      }
    } else if (event.type === "customer.subscription.deleted") {
      const order = typeof obj.id === "string"
        ? await env.DB.prepare("SELECT * FROM pay_orders WHERE provider_subscription_id = ? ORDER BY created_at DESC LIMIT 1").bind(obj.id).first()
        : null;
      if (order && order.status === "granted") await revokePlan(env, order, "revoked", now);
    } else if (event.type === "invoice.payment_failed") {
      const sub = typeof obj.subscription === "string" ? obj.subscription : null;
      const order = sub
        ? await env.DB.prepare("SELECT * FROM pay_orders WHERE provider_subscription_id = ? ORDER BY created_at DESC LIMIT 1").bind(sub).first()
        : null;
      if (order && order.status === "granted") {
        await env.DB.prepare("UPDATE users SET tier_status = 'past_due'" + USER_TOUCH + " WHERE id = ?")
          .bind(...(hasUpdatedAt ? [now] : []), order.account_id).run();
      }
    } else if (event.type === "charge.refunded") {
      const intent = typeof obj.payment_intent === "string" ? obj.payment_intent : null;
      let target = md.order_id ? await env.DB.prepare("SELECT * FROM pay_orders WHERE id = ?").bind(md.order_id).first() : null;
      if (!target && intent) target = await env.DB.prepare("SELECT * FROM pay_orders WHERE provider_payment_intent = ? ORDER BY created_at DESC LIMIT 1").bind(intent).first();
      if (target && target.status === "granted") {
        await revokePlan(env, target, "refunded", now);
        await env.DB.prepare("INSERT OR IGNORE INTO pay_events (id, order_id, kind, created_at) VALUES (?, ?, 'refund', ?)")
          .bind("refund:" + event.id, target.id, now).run();
      }
    }
    await env.DB.prepare("INSERT OR IGNORE INTO pay_events (id, order_id, kind, created_at) VALUES (?, NULL, ?, ?)")
      .bind(event.id, event.type, now).run();
  } catch (e) {
    console.warn("[pay] webhook handler failed", event.type, e && e.message);
    return j(500, { error: "handler_failed" });
  }
  return j(200, { ok: true });
}

// The signed-in buyer's own Stripe billing portal: cancel, update the card,
// download invoices.
async function payPortal(request, env, navigate) {
  const origin = siteOrigin(env, request.url);
  const fail = (code, status) => (navigate
    ? redirect(303, origin + "/pricing/?billing=" + encodeURIComponent(code))
    : j(status, { error: code }));
  let user;
  try { user = await sessionUser(env, request); } catch (e) { return fail("storage_unavailable", 503); }
  if (!user) return navigate
    ? redirect(302, origin + "/pricing/?billing=sign_in_required")
    : j(401, { error: "unauthorized" });
  if (payMode(env) === "setup" || !env.DB) return fail("payments_not_connected", 503);
  let customerId = user.provider_customer_id || null;
  if (!customerId) {
    const order = await env.DB.prepare("SELECT provider_customer_id FROM pay_orders WHERE account_id = ? AND provider_customer_id IS NOT NULL ORDER BY created_at DESC LIMIT 1").bind(user.id).first();
    customerId = order && order.provider_customer_id ? order.provider_customer_id : null;
  }
  if (!customerId) return fail("no_subscription", 409);
  let session;
  try {
    session = await stripeFetch(env, "/v1/billing_portal/sessions", {
      method: "POST",
      body: stripeForm({ customer: customerId, return_url: origin + "/pricing/?billing=returned" }).join("&"),
    });
  } catch (e) {
    console.warn("[pay] portal failed", e && e.message);
    return fail("portal_unavailable", 502);
  }
  return navigate ? redirect(303, session.url) : j(200, { url: session.url });
}

// The dispatch, inlined identically so worker.mjs and backend/api.mjs never drift.
async function handleApiPay(request, env, path, method) {
  if (path === "/api/pay/status" && method === "GET") return payStatus(request, env);
  if (path === "/api/pay/plan" && method === "GET") return payPlan(request, env);
  if (path === "/api/pay/checkout" && method === "GET") {
    const q = new URL(request.url).searchParams;
    return payStart(request, env, q.get("plan") || q.get("tier") || "", isNavigation(request));
  }
  if (path === "/api/pay/checkout" && method === "POST") return payStartPost(request, env);
  if (path === "/api/pay/return" && method === "GET") return payReturn(request, env);
  if (path === "/api/pay/portal" && method === "GET") return payPortal(request, env, isNavigation(request));
  if (path === "/api/pay/portal" && method === "POST") return payPortal(request, env, false);
  if (path === "/api/pay/webhook" && method === "POST") return payWebhook(request, env);
  return null;
}
// --- end pay path ---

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

  // ---- Cloud AI jobs (backend-contract.md): the only metered routes. ----
  if (path === "/api/ai/jobs" && method === "POST") return withNoStore(await aiJobCreate(request, env));
  if (segments[0] === "api" && segments[1] === "ai" && segments[2] === "jobs" && segments.length === 4 && method === "GET") {
    return withNoStore(await aiJobStatus(request, env, segments[3]));
  }
  if (segments[0] === "api" && segments[1] === "ai" && segments[2] === "jobs" && segments.length === 6 && segments[4] === "source" && method === "GET") {
    return withNoStore(await aiJobSource(request, env, segments[3], segments[5]));
  }
  if (segments[0] === "api" && segments[1] === "ai" && segments[2] === "jobs" && segments.length === 5 && segments[4] === "output" && method === "GET") {
    return withNoStore(await aiJobOutput(request, env, segments[3]));
  }

  if (path === "/api/_site/contact" && method === "POST") return withNoStore(await contactPost(request, env));
  if (path === "/api/_site/events" && method === "POST") return withNoStore(await eventPost(request, env));

  // ---- The plan's paid path (PAY_TIERS): status, entitlements, checkout,
  // return, billing portal and the signed webhook. ----
  if (path === "/api/pay" || path.indexOf("/api/pay/") === 0) {
    try {
      const res = await handleApiPay(request, env, path, method);
      if (res) return res;
    } catch (e) {
      console.warn("[pay] route failed", path, e && e.message);
      if (method === "GET" && wantsHtml(request)) return redirect(303, siteOrigin(env, request.url) + "/pricing/?checkout=error");
      return j(500, { error: "pay_route_failed" });
    }
    if (method === "GET" && wantsHtml(request)) return redirect(303, siteOrigin(env, request.url) + "/pricing/");
    return j(404, { error: "not_found" });
  }


  return j(404, { error: "not_found" });
}

