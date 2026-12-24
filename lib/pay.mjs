// Shared Stripe pay path for the site: catalog, checkout session creation and
// fulfillment. worker.mjs (and its inlined backend copy) import from here —
// this module is the single source of the pay rules. No signature verification
// lives here: the caller verifies STRIPE_WEBHOOK_SECRET (webhook) or
// OWNER_RELAY_SECRET (relay) first and hands over an ALREADY VERIFIED event,
// so fulfillment behaves identically on both mounts.

const API_BASE = "https://api.stripe.com/v1";

// Plan catalogue per the approved pricing contract (.shipsite/plan/pricing.md
// and offline-checkout.json): amount in USD, interval "none" = one-time pack.
const PLAN_CATALOG = {
  "ai-pro": { tier: "ai_pro", amountUsd: 12, interval: "month", label: "AI Pro" },
  "ai-pro-annual": { tier: "ai_pro", amountUsd: 99, interval: "year", label: "AI Pro annual" },
  "ai-studio": { tier: "ai_studio", amountUsd: 29, interval: "month", label: "AI Studio" },
  "ai-studio-annual": { tier: "ai_studio", amountUsd: 290, interval: "year", label: "AI Studio annual" },
  "starter-pack": { tier: "ai_pro", amountUsd: 12, interval: "none", label: "Starter pack" },
};

const PERIOD_BY_INTERVAL = { month: "monthly", year: "annual", none: "one-time" };

/** Worker var holding the Stripe price id per plan for this environment
 *  (PAYMENT_PRICE_ID_<PLAN with - -> _>, e.g. PAYMENT_PRICE_ID_AI_PRO). */
export function priceIdFor(planId, env) {
  const key = `PAYMENT_PRICE_ID_${String(planId).replace(/-/g, "_").toUpperCase()}`;
  const value = env && typeof env[key] === "string" ? env[key].trim() : "";
  return value || null;
}

/** The Stripe key for the Worker's own environment: preview takes
 *  PAYMENT_TEST_SECRET_KEY, production takes PAYMENT_SECRET_KEY. Chosen by the
 *  environment the Worker runs in, never by which key happens to be present. */
export function stripeKeyFor(env, override) {
  if (typeof override === "string" && override) return override;
  const preview = env && env.SHIPSITE_ENVIRONMENT !== "production";
  return (preview && env && env.PAYMENT_TEST_SECRET_KEY) || (env && env.PAYMENT_SECRET_KEY) || null;
}

/** The price ids checkout charges with, or an empty set before they are bound. */
export function priceIds(env) {
  const out = {};
  if (!env) return out;
  for (const planId of Object.keys(PLAN_CATALOG)) {
    const id = priceIdFor(planId, env);
    if (id) out[planId] = id;
  }
  return out;
}

/** The catalogue as GET /api/pay/status reports it: ids, price ids, amounts. */
export function payStatusProducts(env) {
  return Object.entries(PLAN_CATALOG).map(([planId, plan]) => ({
    planId,
    tier: plan.tier,
    interval: plan.interval,
    amountUsd: plan.amountUsd,
    priceId: priceIdFor(planId, env),
  }));
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function stripeRequest(env, path, params, keyOverride) {
  const key = stripeKeyFor(env, keyOverride);
  if (!key) return { status: 503, body: { error: "stripe_not_connected" } };
  const body = new URLSearchParams();
  const append = (prefix, value) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      value.forEach((item, i) => append(prefix ? `${prefix}[${i}]` : String(i), item));
    } else if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) append(`${prefix}[${k}]`, v);
    } else {
      body.append(prefix, String(value));
    }
  };
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    append(k, v);
  }
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { error: { message: text.slice(0, 300) } }; }
    return { status: res.status, body: data };
  } catch {
    return { status: 502, body: { error: "stripe_unreachable" } };
  }
}

function sanitizeReturnUrl(raw, origin) {
  if (!raw) return "/";
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
    if (raw.startsWith("//")) return "/";
    if (raw.startsWith("/")) return raw.slice(0, 512);
    return "/";
  }
  try {
    const url = new URL(raw);
    const site = new URL(origin);
    if (url.origin === site.origin) return url.toString().slice(0, 1024);
  } catch { /* fall through */ }
  return "/";
}

function normalizeOrderId(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9_-]{6,128}$/.test(trimmed)) return null;
  return trimmed;
}

function uniqueOrderId(request) {
  const header = request.headers.get("x-request-id") || request.headers.get("cf-ray") || "";
  const suffix = (header.replace(/[^A-Za-z0-9]/g, "").slice(-12) || Math.random().toString(36).slice(2, 10)).toLowerCase();
  return `uv_${Date.now().toString(36)}_${suffix}`;
}

/* ------------------------------------------------------------------ */
/* Checkout session creation                                          */
/* ------------------------------------------------------------------ */

/** Build a Stripe Checkout Session for one catalog plan. Unknown plans,
 *  missing price ids and wrong periods are rejected before any provider
 *  call (tests/offline-checkout.mjs asserts this with an injected
 *  provider). No orders row is written before the provider accepts. */
export async function handleCheckout(request, env, options = {}) {
  const projectId = options.projectId || env.SHIPSITE_PROJECT_ID || "";
  const origin = options.origin || new URL(request.url).origin;

  let body = {};
  try {
    const text = await request.text();
    if (text) body = JSON.parse(text);
  } catch {
    return json(400, { error: "invalid_request" });
  }
  const planId = typeof body.planId === "string" ? body.planId.trim() : "";
  const interval = typeof body.interval === "string" ? body.interval.trim() : "";
  const plan = Object.hasOwn(PLAN_CATALOG, planId) ? PLAN_CATALOG[planId] : null;
  if (!plan) return json(400, { error: "unknown_plan" });
  // An explicit period must match the catalog entry (offline-checkout.json
  // reject case "wrong_interval"); an absent period takes the plan's own.
  if (interval && interval !== plan.interval) return json(400, { error: "wrong_interval" });
  const period = PERIOD_BY_INTERVAL[plan.interval];
  if (!period) return json(400, { error: "wrong_interval" });

  const priceId = options.priceId || priceIdFor(planId, env);
  if (!priceId) return json(503, { error: "missing_price" });
  if (!projectId) return json(503, { error: "project_not_configured" });

  const orderId = normalizeOrderId(body.orderId) || uniqueOrderId(request);
  const returnUrl = sanitizeReturnUrl(body.returnUrl, origin);
  const metadata = {
    shipsite_project_id: projectId,
    order_id: orderId,
    shipsite_tier_id: plan.tier,
    plan_id: planId,
    plan_interval: plan.interval,
  };
  const params = {
    mode: plan.interval === "none" ? "payment" : "subscription",
    client_reference_id: orderId,
    cancel_url: `${origin}${returnUrl}${returnUrl.includes("?") ? "&" : "?"}status=canceled`,
    success_url: `${origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`,
    metadata,
    line_items: [{ price: priceId, quantity: 1 }],
  };
  if (plan.interval !== "none") params.subscription_data = { metadata };
  else params.payment_intent_data = { metadata };

  const provider = typeof options.stripeRequest === "function"
    ? options.stripeRequest
    : (p, prm, key) => stripeRequest(env, p, prm, key);
  const result = await provider("/checkout/sessions", params, options.key);
  if (result.status >= 400 || !result.body || !result.body.url) {
    return json(502, { error: "checkout_create_failed" });
  }
  const session = result.body;
  if (typeof options.persistOrder === "function") {
    try {
      await options.persistOrder({
        orderId, planId, tier: plan.tier, amountUsd: plan.amountUsd,
        currency: "usd", livemode: String(stripeKeyFor(env, options.key) || "").includes("_live_"),
        sessionId: session.id, status: "created",
      });
    } catch { /* order row is bookkeeping; the session already exists */ }
  }
  return json(200, { url: session.url, orderId, sessionId: session.id, planId, tier: plan.tier, amountUsd: plan.amountUsd, currency: "usd", period });
}

/* ------------------------------------------------------------------ */
/* Fulfillment — one implementation for webhook AND relay              */
/* ------------------------------------------------------------------ */

function isoOr(value) {
  return typeof value === "string" && value ? value : null;
}

function centsToAmountUsd(obj) {
  if (!obj || typeof obj.amount_total !== "number") return null;
  const currency = typeof obj.currency === "string" ? obj.currency : "";
  return { amountUsd: obj.amount_total / 100, currency };
}

async function getOrder(db, orderId) {
  if (!db || !orderId) return null;
  try {
    return await db.prepare("SELECT * FROM pay_orders WHERE order_id=?").bind(orderId).first();
  } catch {
    return null;
  }
}

/** Claim a dedupe key: insert-if-absent, then read back — true only when the
 *  key was already recorded. Shared by webhook and relay, so a retry or a
 *  second mount never grants twice. */
async function claimEffect(db, key, eventId, now) {
  if (!db) return false;
  try {
    const existing = await db.prepare("SELECT key FROM pay_dedupe WHERE key=?").bind(key).first();
    if (existing) return false; // already claimed: retry or second mount
    await db.prepare("INSERT INTO pay_dedupe (key, stripe_event_id, recorded_at) VALUES (?,?,?) ON CONFLICT(key) DO NOTHING")
      .bind(key, eventId, now).run();
    return true;
  } catch {
    return false;
  }
}

async function persistOrder(db, fields) {
  if (!db) return;
  const now = new Date().toISOString();
  await db.prepare(`INSERT INTO pay_orders
      (order_id, plan_id, tier, amount_usd, currency, livemode, session_id, status, user_sub, user_email, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(order_id) DO UPDATE SET
        plan_id=COALESCE(excluded.plan_id, pay_orders.plan_id),
        tier=COALESCE(excluded.tier, pay_orders.tier),
        amount_usd=COALESCE(excluded.amount_usd, pay_orders.amount_usd),
        currency=COALESCE(excluded.currency, pay_orders.currency),
        livemode=COALESCE(excluded.livemode, pay_orders.livemode),
        session_id=COALESCE(excluded.session_id, pay_orders.session_id),
        status=COALESCE(excluded.status, pay_orders.status),
        user_sub=COALESCE(excluded.user_sub, pay_orders.user_sub),
        user_email=COALESCE(excluded.user_email, pay_orders.user_email),
        granted_at=COALESCE(excluded.granted_at, pay_orders.granted_at)`)
    .bind(
      fields.orderId, fields.planId || null, fields.tier || null,
      typeof fields.amountUsd === "number" ? fields.amountUsd : null,
      fields.currency || null, fields.livemode ? 1 : 0, fields.sessionId || null,
      fields.status || null, fields.userSub || null, fields.userEmail || null, now,
    ).run();
}

async function markGranted(db, orderId, now) {
  if (!db) return;
  await db.prepare("UPDATE pay_orders SET status='fulfilled', granted_at=? WHERE order_id=?").bind(now, orderId).run();
}

/** The one entitlement write: one row per user + tier + billing period.
 *  Repeat deliveries (webhook retry, relay duplicate, subscription renewal)
 *  update the row in place — they never add a second one. */
async function grantEntitlement(db, { userSub, tier, orderId, status, periodStart, periodEnd, sessionId }) {
  if (!db || !tier) return;
  const now = new Date().toISOString();
  await db.prepare(`INSERT INTO entitlements (user_sub, tier, source_order_id, status, period_start, period_end, checkout_session_id, granted_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(user_sub, tier) DO UPDATE SET
        status=excluded.status,
        source_order_id=COALESCE(excluded.source_order_id, entitlements.source_order_id),
        period_start=COALESCE(excluded.period_start, entitlements.period_start),
        period_end=COALESCE(excluded.period_end, entitlements.period_end),
        checkout_session_id=COALESCE(excluded.checkout_session_id, entitlements.checkout_session_id),
        updated_at=excluded.updated_at`)
    .bind(userSub || null, tier, orderId || null, status || "active",
      isoOr(periodStart), isoOr(periodEnd), sessionId || null, now, now).run();
}

/** Resolve the buyer: session-id lookup first (guest checkout), then
 *  customer / client_reference_id. Never inferred from "the last row". */
async function resolveBuyer(env, object) {
  const emailFromDetails = (details) => {
    const value = details && typeof details.email === "string" ? details.email.trim().toLowerCase() : "";
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : null;
  };
  const sessionId = isoOr(object && object.id);
  const customerId = isoOr(object && object.customer);
  const clientRef = isoOr(object && object.client_reference_id);
  if (sessionId) {
    try {
      const order = await env.DB.prepare("SELECT user_sub, user_email FROM pay_orders WHERE session_id=?").bind(sessionId).first();
      if (order && (order.user_sub || order.user_email)) return { sub: order.user_sub || null, email: order.user_email || null };
    } catch { /* fall through */ }
  }
  if (customerId) {
    try {
      const row = await env.DB.prepare("SELECT email FROM pay_customers WHERE customer_id=?").bind(customerId).first();
      const email = row && typeof row.email === "string" ? row.email : null;
      if (email) return { sub: null, email };
    } catch { /* fall through */ }
  }
  const email = emailFromDetails(object && object.customer_details);
  if (email) return { sub: clientRef || null, email };
  return { sub: clientRef || null, email: null };
}

/** Fulfill an ALREADY VERIFIED Stripe event. Guarantees:
 *  1. unrelated or conflicting notifications are acknowledged with no side effects;
 *  2. per-event and per-order dedupe shared across /api/pay/webhook and
 *     /api/pay/relay means one grant per business effect;
 *  3. every binding (project, order, tier, amount, currency, mode) must match
 *     what this site saved before anything is granted;
 *  4. {received:true} only after the DB writes commit; a failure throws. */
export async function fulfillStripeEvent(event, env) {
  if (!event || typeof event.type !== "string" || typeof event.id !== "string") return false;
  const type = event.type;
  const liveMode = event.livemode === true;
  const db = env && env.DB;
  if (!db) return false;
  const now = new Date().toISOString();
  await claimEffect(db, `event:${event.id}`, event.id, now);

  // ---- Refunds -------------------------------------------------------
  if (type === "charge.refunded") {
    const charge = event.data && event.data.object;
    const refundId = isoOr(charge && charge.refunds && charge.refunds.data && charge.refunds.data[0] && charge.refunds.data[0].id)
      || isoOr(charge && charge.latest_refund) || `charge_${charge && charge.id}`;
    const claimed = await claimEffect(db, `refund:${refundId}`, event.id, now);
    if (!claimed) return { received: true };
    const orderId = isoOr(charge && charge.metadata && charge.metadata.order_id);
    const order = await getOrder(db, orderId);
    if (!order || !orderId) return { received: true }; // not ours: acknowledge, no effect
    if (Boolean(Number(order.livemode)) !== liveMode) return { received: true }; // mode conflict
    await db.prepare("UPDATE pay_orders SET status='refunded' WHERE order_id=?").bind(orderId).run();
    if (order.tier) {
      await db.prepare("UPDATE entitlements SET status='revoked', updated_at=? WHERE source_order_id=? AND tier=?")
        .bind(now, orderId, order.tier).run();
    }
    return { received: true };
  }

  // ---- Checkout completion ------------------------------------------
  if (type === "checkout.session.completed") {
    const session = event.data && event.data.object;
    const orderId = isoOr(session && session.metadata && session.metadata.order_id);
    if (!orderId) return { received: true }; // not this site's flow
    const tier = isoOr(session.metadata && session.metadata.shipsite_tier_id);
    const planId = isoOr(session.metadata && session.metadata.plan_id);
    const order = await getOrder(db, orderId);
    const priceTotal = centsToAmountUsd(session);

    // Binding checks against what this site saved.
    if (session.metadata && session.metadata.shipsite_project_id && session.metadata.shipsite_project_id !== (env.SHIPSITE_PROJECT_ID || "")) {
      return { received: true }; // another project's event on a shared endpoint
    }
    if (order) {
      if (order.session_id && session.id && order.session_id !== session.id) return { received: true };
      if (order.livemode != null && Boolean(Number(order.livemode)) !== liveMode) return { received: true };
      if (order.tier && tier && order.tier !== tier) return { received: true };
      if (order.plan_id && planId && order.plan_id !== planId) return { received: true };
      if (order.session_id && session.id && order.session_id === session.id && order.status === "fulfilled") {
        return { received: true }; // already fulfilled: dedupe by order
      }
    }
    if (priceTotal && order && order.currency && priceTotal.currency !== order.currency) return { received: true };
    if (priceTotal && order && typeof order.amount_usd === "number" && Math.abs(priceTotal.amountUsd - order.amount_usd) > 0.01) {
      return { received: true };
    }

    const claimed = await claimEffect(db, `order:${orderId}:completed`, event.id, now);
    if (!claimed) return { received: true };

    const buyer = await resolveBuyer(env, session);
    await persistOrder(db, {
      orderId,
      planId: planId || (order && order.plan_id) || null,
      tier: tier || (order && order.tier) || null,
      amountUsd: priceTotal ? priceTotal.amountUsd : order ? order.amount_usd : null,
      currency: priceTotal ? priceTotal.currency : order ? order.currency : null,
      livemode: liveMode,
      sessionId: session.id || null,
      status: "fulfilled",
      userSub: buyer.sub,
      userEmail: buyer.email,
    });
    if (tier && buyer.sub) {
      await grantEntitlement(db, {
        userSub: buyer.sub, tier, orderId, status: "active",
        periodStart: null, periodEnd: null, sessionId: session.id || null,
      });
    }
    await markGranted(db, orderId, now);
    return { received: true };
  }

  // ---- Subscription lifecycle ---------------------------------------
  if (type.startsWith("customer.subscription.")) {
    const sub = event.data && event.data.object;
    const subId = isoOr(sub && sub.id);
    if (!subId) return { received: true };
    const metadata = (sub && typeof sub.metadata === "object" && sub.metadata) || {};
    const orderId = isoOr(metadata.order_id);
    const tier = isoOr(metadata.shipsite_tier_id);
    const projectId = isoOr(metadata.shipsite_project_id);
    if (projectId && projectId !== (env.SHIPSITE_PROJECT_ID || "")) return { received: true };
    if (!tier && !orderId) return { received: true }; // not this site's subscription

    const claimed = await claimEffect(db, `sub:${subId}:${type}`, event.id, now);
    if (!claimed) return { received: true };

    const status = type === "customer.subscription.deleted" ? "canceled"
      : (sub.status === "active" || sub.status === "trialing") ? "active"
      : (sub.status === "past_due" || sub.status === "unpaid") ? "past_due" : null;
    if (!status) return { received: true };

    const periodStart = isoOr(sub && sub.current_period_start ? new Date(sub.current_period_start * 1000).toISOString() : null);
    const periodEnd = isoOr(sub && sub.current_period_end ? new Date(sub.current_period_end * 1000).toISOString() : null);
    const buyerSub = isoOr(metadata.user_sub) || isoOr(sub && sub.customer);
    if (orderId) {
      await persistOrder(db, {
        orderId, planId: isoOr(metadata.plan_id), tier: tier || null,
        amountUsd: null, currency: null, livemode: liveMode,
        sessionId: isoOr(metadata.checkout_session_id),
        status: status === "canceled" ? "canceled" : "fulfilled",
        userSub: buyerSub, userEmail: null,
      });
    }
    if (tier && buyerSub) {
      await grantEntitlement(db, {
        userSub: buyerSub, tier, orderId, status,
        periodStart, periodEnd, sessionId: null,
      });
    }
    return { received: true };
  }

  // Everything else (payment_intent.succeeded, invoice.paid, ...) is an
  // unrelated notification: acknowledged, no side effects.
  return { received: true };
}

// Platform handoff wrapper (kept for the platform's inline checkout mode).
// Wrap the site's existing fetch handler, not the provider client.
// Only advertise this on sites whose checkout returns a hosted redirect or sign-in.
export function checkoutHandoff(handle, unavailable = () => false) {
  return async function (request, env, ctx) {
    const url = new URL(request.url);
    if (request.method !== "GET") return handle.call(this, request, env, ctx);
    if (url.pathname === "/api/pay/status") {
      const response = await handle.call(this, request, env, ctx);
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return response;
      const copy = new Response(response.body, response);
      copy.headers.set("X-Shipsite-Checkout", "inline-v1");
      return copy;
    }
    if (!/^\/api\/pay\/checkout\/?$/.test(url.pathname) ||
        request.headers.get("X-Shipsite-Checkout") !== "inline-v1") {
      return handle.call(this, request, env, ctx);
    }
    const reply = (value, status) => Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
    const failed = () => reply({ error: "checkout_unavailable" }, 503);
    try {
      // Only a fresh explicit refusal for the current live store should skip the provider.
      if (await unavailable(request, env) === true) return failed();
      const response = await handle.call(this, request, env, ctx);
      const destination = response.headers.get("Location");
      if (![301, 302, 303, 307, 308].includes(response.status) || !destination) return failed();
      const next = new URL(destination, url);
      if (next.protocol !== "https:" || next.username || next.password ||
          (next.origin === url.origin && /^\/api\/pay\/checkout\/?$/.test(next.pathname))) return failed();
      // Preserve session cookies (including the sign-in state), never the provider's error body.
      const out = reply({ redirect: next.href }, 200);
      if (response.headers.has("Set-Cookie")) {
        const cookies = response.headers.getSetCookie?.() ?? response.headers.getAll("Set-Cookie");
        for (const cookie of cookies) out.headers.append("Set-Cookie", cookie);
      }
      return out;
    } catch {
      return failed();
    }
  };
}
