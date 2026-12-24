// Offline checkout harness. Local test only: no network, no credentials.
// Injects a mock Stripe fetch and a mock D1 database, then asserts the exact
// plan -> price mapping, the checkout metadata (shipsite_project_id, order_id,
// shipsite_tier_id, subscription_data / payment_intent_data), fulfillment and
// dedupe, and the rejection cases from .shipsite/plan/offline-checkout.json
// (missing_price, unknown_plan, wrong_interval).
//   node tests/offline-checkout.mjs
import assert from "node:assert/strict";
import { handleCheckout, fulfillStripeEvent, priceIdFor, stripeKeyFor } from "../lib/pay.mjs";

const PLANS = [
  { planId: "ai-pro", interval: "month", amountUsd: 12, envPrice: "price_test_ai_pro", tier: "ai_pro" },
  { planId: "ai-pro-annual", interval: "year", amountUsd: 99, envPrice: "price_test_ai_pro_annual", tier: "ai_pro" },
  { planId: "ai-studio", interval: "month", amountUsd: 29, envPrice: "price_test_ai_studio", tier: "ai_studio" },
  { planId: "ai-studio-annual", interval: "year", amountUsd: 290, envPrice: "price_test_ai_studio_annual", tier: "ai_studio" },
  { planId: "starter-pack", interval: "none", amountUsd: 12, envPrice: "price_test_starter_pack", tier: "ai_pro" },
];
const PROJECT = "prj_test";

function mockEnv(extra = {}) {
  return {
    SHIPSITE_PROJECT_ID: PROJECT,
    PAYMENT_TEST_SECRET_KEY: "sk_test_offline",
    ...Object.fromEntries(PLANS.map((p) => [`PAYMENT_PRICE_ID_${p.planId.replaceAll("-", "_").toUpperCase()}`, p.envPrice])),
    ...extra,
  };
}

// Mock D1: records every statement, answers getOrder lookups from a table.
function mockDb() {
  const rows = { orders: new Map(), effects: new Map(), statements: [] };
  const first = (sql, bind) => {
    statements(sql, bind);
    const m = sql.match(/FROM\s+(\w+)/i);
    if (m && /pay_dedupe/i.test(m[1])) {
      const key = bind && bind[0];
      return Promise.resolve(rows.effects.has(key) ? { key } : null);
    }
    if (m && /pay_orders/i.test(m[1])) {
      const id = bind && bind[0];
      return Promise.resolve(rows.orders.get(id) ?? null);
    }
    return Promise.resolve(null);
  };
  const statements = (sql, bind) => rows.statements.push({ sql: sql.replace(/\s+/g, " ").trim(), bind });
  const run = (sql, bind) => {
    statements(sql, bind);
    const m = sql.match(/INTO\s+pay_dedupe/i);
    if (m) {
      const key = bind && bind[0];
      if (rows.effects.has(key)) return Promise.resolve({ success: false, meta: { changes: 0 } });
      rows.effects.set(key, true);
      return Promise.resolve({ success: true, meta: { changes: 1 } });
    }
    return Promise.resolve({ success: true });
  };
  const db = {
    prepare: (sql) => ({
      bind: (...bind) => ({
        first: () => first(sql, bind),
        run: () => run(sql, bind),
        all: async () => ({ results: [] }),
      }),
    }),
    _rows: rows,
  };
  return db;
}

let captured = [];
const withMockFetch = async (fn) => {
  captured = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    captured.push({ url: String(url), init });
    return new Response(JSON.stringify({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try { return await fn(); } finally { globalThis.fetch = real; }
};

const post = (body, env) =>
  new Request("https://site.test/api/pay/checkout", { method: "POST", body: JSON.stringify(body) });

// ---- 1. Exact mapping for every approved plan ----------------------------
for (const plan of PLANS) {
  const env = mockEnv();
  await withMockFetch(async () => {
    const res = await handleCheckout(post({ planId: plan.planId, orderId: `ord_${plan.planId}` }), env);
    assert.equal(res.status, 200, `${plan.planId}: expected 200, got ${res.status}`);
    const body = await res.json();
    assert.equal(typeof body.url, "string", `${plan.planId}: response carries the hosted checkout url`);
    assert.equal(body.orderId, `ord_${plan.planId}`);
    assert.equal(body.planId, plan.planId);
    assert.equal(body.amountUsd, plan.amountUsd);
    assert.equal(body.currency, "usd");
    const call = captured.find((c) => c.url.includes("checkout/sessions"));
    assert.ok(call, `${plan.planId}: no Stripe checkout/sessions call captured`);
    const form = new URLSearchParams(call.init.body);
    assert.equal(form.get("mode"), plan.interval === "none" ? "payment" : "subscription");
    assert.equal(form.get("line_items[0][price]"), plan.envPrice);
    assert.equal(form.get("metadata[shipsite_project_id]"), PROJECT);
    assert.equal(form.get("metadata[order_id]"), `ord_${plan.planId}`);
    assert.equal(form.get("metadata[shipsite_tier_id]"), plan.tier);
    const metaNs = plan.interval === "none" ? "payment_intent_data" : "subscription_data";
    assert.equal(form.get(`${metaNs}[metadata][order_id]`), `ord_${plan.planId}`, `${plan.planId}: ${metaNs} metadata order_id`);
    assert.equal(form.get(`${metaNs}[metadata][shipsite_tier_id]`), plan.tier, `${plan.planId}: ${metaNs} metadata tier`);
    assert.equal(form.get(`${metaNs}[metadata][shipsite_project_id]`), PROJECT);
  });
}

// ---- 2. Rejections --------------------------------------------------------
{
  const env = mockEnv();
  // unknown_plan
  let res = await withMockFetch(() => handleCheckout(post({ planId: "not-a-plan" }), env));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "unknown_plan");
  // wrong_interval
  res = await withMockFetch(() => handleCheckout(post({ planId: "ai-pro", interval: "year" }), env));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "wrong_interval");
  // missing_price: env without the plan's price id
  const noPrice = mockEnv();
  delete noPrice.PAYMENT_PRICE_ID_AI_PRO;
  assert.equal(priceIdFor("ai-pro", noPrice), null);
  res = await withMockFetch(() => handleCheckout(post({ planId: "ai-pro" }), noPrice));
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, "missing_price");
}

// ---- 3. Key selection by environment, never by whichever key exists -------
assert.equal(stripeKeyFor(mockEnv({ SHIPSITE_ENVIRONMENT: "production", PAYMENT_SECRET_KEY: "sk_live_x" })), "sk_live_x");
assert.equal(stripeKeyFor(mockEnv({ SHIPSITE_ENVIRONMENT: "preview" })), "sk_test_offline");

// ---- 4. Fulfillment: grant, then dedupe by order and by event id ----------
{
  const env = mockEnv();
  env.DB = mockDb();
  const event = {
    id: "evt_1",
    type: "checkout.session.completed",
    livemode: false,
    data: { object: {
      id: "cs_test_1",
      amount_total: 1200, currency: "usd",
      customer_details: { email: "buyer@test.example" },
      client_reference_id: "user_test_1",
      metadata: { shipsite_project_id: PROJECT, order_id: "ord_ai-pro", shipsite_tier_id: "ai_pro", plan_id: "ai-pro" },
    } },
  };
  let out = await fulfillStripeEvent(event, env);
  assert.equal(out.received, true);
  const granted = env.DB._rows.statements.filter((s) => /entitlements/i.test(s.sql));
  assert.ok(granted.length >= 1, "expected an entitlement grant");
  // Same event replayed: no second grant (dedupe by event id).
  await fulfillStripeEvent(event, env);
  const grantedAfterReplay = env.DB._rows.statements.filter((s) => /entitlements/i.test(s.sql));
  assert.equal(grantedAfterReplay.length, granted.length, "duplicate event granted twice");
  // A different Stripe event id for the same order: no second grant (dedupe by order).
  await fulfillStripeEvent({ ...event, id: "evt_2" }, env);
  const grantedAfterSecondEvent = env.DB._rows.statements.filter((s) => /entitlements/i.test(s.sql));
  assert.equal(grantedAfterSecondEvent.length, granted.length, "duplicate order granted twice");
  // Another project's event: acknowledged, no side effects.
  const other = structuredClone(event);
  other.id = "evt_3";
  other.data.object.metadata.shipsite_project_id = "prj_other";
  out = await fulfillStripeEvent(other, env);
  assert.equal(out.received, true);
  const grantCount = env.DB._rows.statements.filter((s) => /INSERT INTO entitlements/i.test(s.sql)).length;
  assert.equal(grantCount, granted.length, "foreign project event granted");
  // Unknown event type: acknowledged, no side effects.
  out = await fulfillStripeEvent({ id: "evt_4", type: "payment_link.created", livemode: false, data: { object: {} } }, env);
  assert.equal(out.received, true);
  // Garbage: false, not a throw.
  assert.equal(await fulfillStripeEvent(null, env), false);
  assert.equal(await fulfillStripeEvent({ id: "evt_5" }, env), false);
}

console.log("offline-checkout: all assertions passed");
