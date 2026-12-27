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
  return {
    keysBound: Boolean(payKey(env)),
    mode: payKey(env) ? payMode(env) : "setup",
    project: env.SHIPSITE_PROJECT_ID ?? null,
    products,
  };
}

// Grant the entitlement once, atomically: the order row flips pending ->
// granted under a status guard, then the buyer's account is updated. The
// webhook and the checkout return share this, so a duplicate delivery can
// never grant twice.
async function payGrant(env, order, via) {
  const now = new Date().toISOString();
  const claim = await env.DB.prepare(
    "UPDATE pay_orders SET status = 'granted', granted_at = ?, updated_at = ?, provider_order = ? WHERE id = ? AND status = 'pending'"
  ).bind(now, now, via, order.id).run();
  if (!claim.meta || claim.meta.changes !== 1) return false;
  const plan = PAY_PLANS[order.plan_id];
  if (plan.period === "once") {
    // Starter Pack: credits on top, tier unchanged; never expire.
    await env.DB.prepare("UPDATE users SET credits_remaining = COALESCE(credits_remaining, 0) + ? WHERE id = ?")
      .bind(plan.credits, order.user_id).run();
  } else {
    await env.DB.prepare("UPDATE users SET tier = ?, credits_remaining = ? WHERE id = ?")
      .bind(plan.tier, plan.credits, order.user_id).run();
  }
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
  const seen = await env.DB.prepare("INSERT OR IGNORE INTO pay_events (id, event_type, processed_at) VALUES (?, ?, ?)")
    .bind(eventId, String(event.type ?? "").slice(0, 120), new Date().toISOString()).run();
  if (seen.meta && seen.meta.changes === 0) return j(200, { received: true, duplicate: true });
  await fulfillStripeEvent(env, event);
  return j(200, { received: true });
}
// ---- END inline backend/payments.mjs ----
