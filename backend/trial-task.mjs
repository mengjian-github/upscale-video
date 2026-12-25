// Server-only trial_task settlement (production measurement for
// prj_e949b7c4-d34). One row per logical job lands in shipsite_events when
// the job's final state is observed from server evidence only — never from a
// browser report (POST /api/_site/events rejects the name "trial_task").
// Unknowns are stored as null; nothing is inferred from lane, page copy,
// price or plan tables.
export const TRIAL_PROJECT_ID = "prj_e949b7c4-d34";

// evs_ + first 16 lowercase hex of SHA-256 of UTF-8 ["trial_task",projectId,stableJobId]
export async function trialTaskEventId(projectId, stableJobId) {
  const bytes = new TextEncoder().encode(JSON.stringify(["trial_task", projectId, stableJobId]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return "evs_" + hex.slice(0, 16);
}

function trialTierAllowance(tier) {
  if (tier === "ai_pro") return 30;
  if (tier === "ai_studio") return 100;
  return null;
}

// Settle one logical job. access/outcome come only from server-reserved
// entitlement and delivered output; cost_micros stays null because no actual
// USD cost is recorded per job (credits are not USD); allowance is the paid
// tier's per-period limit (the free tier runs in the browser and is unmetered
// server-side, so allowance is null there); hit marks the one settlement at
// which the account is first observed at/over its allowance; covered_from
// stays null because continuous complete measurement begins with this policy.
export async function settleCloudJobTrial(env, job, user) {
  if (!env?.DB || !job?.id) return false;
  const outcome = job.status === "succeeded" && job.output_url ? "ok" : "error";
  const tier = typeof user?.tier === "string" ? user.tier : "free";
  // Paid = the entitlement actually reserved for this job: a non-free tier or
  // a purchased credit pack (credits_remaining set), never inferred otherwise.
  const paid = tier !== "free" || user?.credits_remaining != null;
  const access = paid ? "paid" : "free";
  const allowance = paid ? (user?.credits_remaining ?? trialTierAllowance(tier)) : null;
  let hit = 0;
  let subject = null;
  if (user?.id) {
    // Hashed account key only — no personal data in the event record.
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
