/**
 * NEXUS v2: Cryptographic admin verification + rolling quota and credit wallet.
 * Admin never relies on spoofable X-User-ID headers alone.
 */

import {
  nowIso, uid, userOk, jsonRes, errRes, sanitizeText,
  upsertIndex, readIndex, hmacSignHex, hmacVerifyHex, constantTimeEqual
} from "./utils.js";

export const PREMIUM_TIERS_V2 = {
  free: {
    id: "free",
    name: "NEXUS Free",
    price: 0,
    priceYearly: 0,
    currency: "INR",
    marketBenchmark: "Free tiers (INR 0)",
    savingsPercent: 0,
    messages: 150,
    images: 8,
    vision: 8,
    voice: 10,
    search: 30,
    fileAnalysis: 5,
    rolling5hMessages: 20,
    weeklyMessages: 200,
    monthlyCredits: 60,
    softFallbackModel: "groq",
    contextWindows: { gemini: 64000, groq: 32000, mimo: 16000, cerebras: 16000, sambanova: 32000, glm: 16000 },
    availableModels: ["gemini", "groq", "mimo", "cerebras", "sambanova", "glm"],
    entitlements: {
      memories: 30, bots: 2, wikis: 1, skills: 3, liveArtifacts: 2, ragDocs: 4,
      briefings: 1, sharedProjects: 0, dispatches: 0, outcomesPerMonth: 2,
      councilPerDay: 1, audioOverviewPerMonth: 2, docExportsPerDay: 5,
      dreaming: "manual", pulse: false, multiRefImage: false, priorityRouting: false,
      speedModes: ["standard"], thinkingLevels: ["low", "medium"],
      orchestrator: false, parallelTasks: 1, monthlyTopupCapInr: 0,
      crossProjectMemory: false, autoVerifyApps: false, byokEnabled: false, bankedResets: 0,
      nexusAgent: { enabled: false, previewOnly: true, runsPerDay: 0, maxSteps: 0, persistentBots: 0, qaLiveRunner: false }
    },
    history: "7 days",
    support: "community"
  },
  go: {
    id: "go",
    name: "NEXUS Go",
    aliases: ["plus"],
    price: 319,
    priceYearly: 3190,
    currency: "INR",
    marketBenchmark: "Entry plans (INR 399/mo)",
    savingsPercent: 20,
    messages: 600,
    images: 35,
    vision: 30,
    voice: 30,
    search: 150,
    fileAnalysis: 25,
    rolling5hMessages: 65,
    weeklyMessages: 650,
    monthlyCredits: 450,
    softFallbackModel: "groq",
    contextWindows: { gemini: 128000, groq: 65536, mimo: 35000, cerebras: 32000, sambanova: 65536, glm: 32000 },
    availableModels: ["gemini", "groq", "mimo", "cerebras", "sambanova", "glm"],
    entitlements: {
      memories: 150, bots: 6, wikis: 6, skills: 15, liveArtifacts: 6, ragDocs: 20,
      briefings: 5, sharedProjects: 2, dispatches: 2, outcomesPerMonth: 10,
      councilPerDay: 5, audioOverviewPerMonth: 8, docExportsPerDay: 25,
      dreaming: "weekly", pulse: true, multiRefImage: true, priorityRouting: false,
      speedModes: ["standard", "fast"], thinkingLevels: ["low", "medium", "high"],
      orchestrator: true, parallelTasks: 2, monthlyTopupCapInr: 1000,
      crossProjectMemory: false, autoVerifyApps: true, byokEnabled: true, bankedResets: 1,
      nexusAgent: { enabled: true, previewOnly: false, runsPerDay: 5, maxSteps: 5, persistentBots: 2, qaLiveRunner: true }
    },
    history: "30 days",
    support: "standard"
  },
  plus: null,
  pro: {
    id: "pro",
    name: "NEXUS Pro",
    price: 1599,
    priceYearly: 15990,
    currency: "INR",
    marketBenchmark: "Standard pro plans (INR 1,950-2,399/mo)",
    savingsPercent: 20,
    messages: 2500,
    images: 150,
    vision: 120,
    voice: 120,
    search: 600,
    fileAnalysis: 100,
    rolling5hMessages: 180,
    weeklyMessages: 2000,
    monthlyCredits: 2200,
    softFallbackModel: "gemini",
    contextWindows: { gemini: 500000, groq: 131072, mimo: 65000, cerebras: 65536, sambanova: 128000, glm: 64000 },
    availableModels: ["gemini", "groq", "mimo", "cerebras", "sambanova", "glm"],
    entitlements: {
      memories: 600, bots: 30, wikis: 30, skills: 100, liveArtifacts: 30, ragDocs: 120,
      briefings: 25, sharedProjects: 12, dispatches: 10, outcomesPerMonth: 40,
      councilPerDay: 25, audioOverviewPerMonth: 40, docExportsPerDay: 150,
      dreaming: "daily", pulse: true, multiRefImage: true, priorityRouting: true,
      speedModes: ["standard", "fast", "ultrafast"], thinkingLevels: ["low", "medium", "high", "xhigh"],
      orchestrator: true, parallelTasks: 5, monthlyTopupCapInr: 5000,
      crossProjectMemory: true, autoVerifyApps: true, byokEnabled: true, bankedResets: 2,
      nexusAgent: { enabled: true, previewOnly: false, runsPerDay: 25, maxSteps: 12, persistentBots: 10, qaLiveRunner: true }
    },
    history: "180 days",
    support: "priority-24x7"
  },
  ultra: {
    id: "ultra",
    name: "NEXUS Ultra",
    aliases: ["enterprise"],
    price: 4999,
    priceYearly: 49990,
    currency: "INR",
    marketBenchmark: "Max/Ultra plans (INR 6,500-11,999+/mo)",
    savingsPercent: 23,
    messages: Infinity,
    images: 600,
    vision: 500,
    voice: 400,
    search: Infinity,
    fileAnalysis: Infinity,
    rolling5hMessages: 600,
    weeklyMessages: 10000,
    monthlyCredits: 8500,
    softFallbackModel: "gemini",
    contextWindows: { gemini: 1000000, groq: 131072, mimo: 100000, cerebras: 131072, sambanova: 128000, glm: 64000 },
    availableModels: ["gemini", "groq", "mimo", "cerebras", "sambanova", "glm"],
    entitlements: {
      memories: 5000, bots: 200, wikis: 200, skills: 500, liveArtifacts: 200, ragDocs: 1000,
      briefings: 100, sharedProjects: 50, dispatches: 50, outcomesPerMonth: 250,
      councilPerDay: 200, audioOverviewPerMonth: 200, docExportsPerDay: 1000,
      dreaming: "twice-daily", pulse: true, multiRefImage: true, priorityRouting: true,
      speedModes: ["standard", "fast", "ultrafast"], thinkingLevels: ["low", "medium", "high", "xhigh"],
      orchestrator: true, parallelTasks: 12, monthlyTopupCapInr: 25000,
      crossProjectMemory: true, autoVerifyApps: true, byokEnabled: true, bankedResets: 5,
      nexusAgent: { enabled: true, previewOnly: false, runsPerDay: 100, maxSteps: 25, persistentBots: 50, qaLiveRunner: true }
    },
    history: "unlimited",
    support: "dedicated-24x7"
  },
  enterprise: null
};
PREMIUM_TIERS_V2.plus = { ...PREMIUM_TIERS_V2.go, id: "plus", name: "NEXUS Go (Plus)", aliasOf: "go" };
PREMIUM_TIERS_V2.enterprise = { ...PREMIUM_TIERS_V2.ultra, id: "enterprise", name: "NEXUS Ultra (Enterprise)", aliasOf: "ultra" };

export const SPEED_MULTIPLIERS = {
  standard: 1,
  fast: 2,
  ultrafast: 4
};

export const CREDIT_COSTS = {
  chat: 0,
  chat_heavy: 1,
  chat_fast: 2,
  chat_ultrafast: 4,
  orchestrator: 3,
  deep_research: 3,
  deeper_search: 5,
  big_brain: 4,
  council: 8,
  outcome_run: 6,
  dispatch_create: 5,
  wiki_create: 4,
  wiki_update: 2,
  pulse_generate: 2,
  image_generate: 2,
  image_edit_v2: 4,
  audio_overview: 5,
  tts_speak: 1,
  doc_export: 2,
  action_card: 1,
  rag_index: 1,
  app_verify: 0,
  nexus_agent_run: 4,
  nexus_agent_bot_run: 2,
  qa_audit: 0
};

export function resolveTier(planName) {
  const k = String(planName || "free").toLowerCase().trim();
  return PREMIUM_TIERS_V2[k] || PREMIUM_TIERS_V2.free;
}

const FEATURE_MIN_TIER = {
  fast_speed: "go",
  ultrafast_speed: "pro",
  thinking_high: "go",
  thinking_xhigh: "pro",
  orchestrator: "go",
  cross_project_memory: "pro",
  auto_verify_apps: "go",
  byok: "go",
  banked_reset: "go",
  spend_cap: "go",
  pulse: "go",
  multi_ref_image: "go",
  priority_routing: "pro",
  nexus_agent: "go",
  qa_live_runner: "go"
};

const TIER_LABEL = {
  go: "NEXUS Go (₹319/mo)",
  pro: "NEXUS Pro (₹1,599/mo)",
  ultra: "NEXUS Ultra (₹4,999/mo)"
};

export function checkEntitlement(auth, userRow, feature) {
  if (isVerifiedAdminAuth(auth)) {
    return { allowed: true, unlimited: true, tier: "ultra", role: "admin", feature };
  }
  const tier = resolveTier((userRow && userRow.plan) || auth?.plan || "free");
  const ent = tier.entitlements || {};
  const minTier = FEATURE_MIN_TIER[feature] || "go";
  let ok = true;
  if (feature === "fast_speed") ok = Array.isArray(ent.speedModes) && ent.speedModes.includes("fast");
  else if (feature === "ultrafast_speed") ok = Array.isArray(ent.speedModes) && ent.speedModes.includes("ultrafast");
  else if (feature === "thinking_high") ok = Array.isArray(ent.thinkingLevels) && ent.thinkingLevels.includes("high");
  else if (feature === "thinking_xhigh") ok = Array.isArray(ent.thinkingLevels) && ent.thinkingLevels.includes("xhigh");
  else if (feature === "orchestrator") ok = !!ent.orchestrator;
  else if (feature === "cross_project_memory") ok = !!ent.crossProjectMemory;
  else if (feature === "auto_verify_apps") ok = !!ent.autoVerifyApps;
  else if (feature === "byok") ok = !!ent.byokEnabled;
  else if (feature === "banked_reset") ok = Number(ent.bankedResets || 0) > 0;
  else if (feature === "spend_cap") ok = Number(ent.monthlyTopupCapInr || 0) > 0;
  else if (feature === "pulse") ok = !!ent.pulse;
  else if (feature === "multi_ref_image") ok = !!ent.multiRefImage;
  else if (feature === "priority_routing") ok = !!ent.priorityRouting;
  else if (feature === "nexus_agent") ok = !!(ent.nexusAgent && ent.nexusAgent.enabled);
  else if (feature === "qa_live_runner") ok = !!(ent.nexusAgent && ent.nexusAgent.qaLiveRunner);

  if (ok) return { allowed: true, unlimited: false, tier: tier.id, feature, entitlements: ent };

  const requiredLabel = TIER_LABEL[minTier] || "NEXUS Go (₹319/mo)";
  const featureName = String(feature || "feature").replace(/_/g, " ");
  const reason = `Unlock ${featureName} with ${requiredLabel} (20–23% lower than competing AI suites).`;
  return {
    allowed: false,
    code: "PREMIUM_REQUIRED",
    feature,
    tier: tier.id,
    requiredTier: minTier,
    nextTier: requiredLabel,
    upgradeMessage: reason,
    premiumOffer: { reason, limitType: "feature_lock", feature, tier: tier.id, requiredTier: minTier, nextTier: requiredLabel }
  };
}

export function listCanonicalPlans() {
  return [PREMIUM_TIERS_V2.free, PREMIUM_TIERS_V2.go, PREMIUM_TIERS_V2.pro, PREMIUM_TIERS_V2.ultra].map((t) => ({
    id: t.id,
    name: t.name,
    priceMonthlyInr: t.price,
    priceYearlyInr: t.priceYearly,
    currency: t.currency,
    marketBenchmark: t.marketBenchmark,
    savingsPercent: t.savingsPercent,
    rolling5hMessages: t.rolling5hMessages,
    weeklyMessages: t.weeklyMessages,
    monthlyCredits: t.monthlyCredits,
    softFallbackModel: t.softFallbackModel,
    entitlements: t.entitlements,
    history: t.history,
    support: t.support,
    aliases: t.aliases || []
  }));
}

function signingSecret(env) {
  return String(env?.NEXUS_ADMIN_SECRET || env?.NEXUS_INTERNAL_AUTH_SECRET || env?.ENCRYPTION_KEY || "").trim();
}

function configuredAdminSecret(env) {
  const d = String(env?.NEXUS_ADMIN_SECRET || "").trim();
  if (d.length >= 16) return d;
  const i = String(env?.NEXUS_INTERNAL_AUTH_SECRET || "").trim();
  if (i.length >= 16) return i;
  return "";
}

function adminAllowlist(env, fallbackIds = []) {
  const extra = String(env?.NEXUS_ADMIN_IDS || env?.ADMIN_IDS || "")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const base = Array.isArray(fallbackIds) ? fallbackIds.map((s) => String(s).trim().toLowerCase()) : [];
  return new Set([...extra, ...base]);
}

async function checkLockout(env, ip) {
  if (!env?.KV || !ip) return { locked: false };
  const rec = await env.KV.get(`admin_rl:${ip}`, { type: "json" }).catch(() => null);
  if (rec?.lockedUntil && Number(rec.lockedUntil) > Date.now()) {
    return { locked: true, retryAfter: Math.ceil((Number(rec.lockedUntil) - Date.now()) / 1000) };
  }
  return { locked: false };
}

async function logAdminFailure(env, ip, reason) {
  if (!env?.KV || !ip) return;
  const key = `admin_rl:${ip}`;
  const prev = (await env.KV.get(key, { type: "json" }).catch(() => null)) || { attempts: 0 };
  const attempts = Number(prev.attempts || 0) + 1;
  const lockedUntil = attempts >= 5 ? Date.now() + 900000 : null;
  await env.KV.put(key, JSON.stringify({ attempts, lockedUntil, lastFailAt: nowIso() }), { expirationTtl: 1800 });
  await upsertIndex(env.KV, "admin_security_events", {
    id: uid("sec"), type: "admin_auth_fail", ip: String(ip).slice(0, 40), reason, attempts, locked: !!lockedUntil, ts: nowIso()
  }, "id", 100);
}

async function clearLockout(env, ip) {
  if (env?.KV && ip) await env.KV.delete(`admin_rl:${ip}`).catch(() => {});
}

export async function mintAdminToken(env, subject, ttlHours = 12) {
  const sec = signingSecret(env);
  if (sec.length < 16) throw new Error("Admin signing secret missing");
  const exp = Math.floor(Date.now() / 1000) + Math.min(Math.max(Number(ttlHours) || 12, 1), 72) * 3600;
  const jti = uid("adm");
  const sig = await hmacSignHex(sec, `${subject}|admin|${exp}|${jti}`);
  return { token: `adm.${btoa(subject).replace(/=+$/g, "")}.${exp}.${jti}.${sig}`, expiresAt: new Date(exp * 1000).toISOString(), jti };
}

export async function verifyAdminToken(env, token) {
  const sec = signingSecret(env);
  if (!sec || !token) return { ok: false };
  const parts = String(token).trim().split(".");
  if (parts.length !== 5 || parts[0] !== "adm") return { ok: false };
  const [, subB64, expStr, jti, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return { ok: false, reason: "expired" };
  let subject = "";
  try { subject = atob(subB64); } catch { return { ok: false, reason: "bad_subject" }; }
  if (env?.KV && await env.KV.get(`admin_revoked:${jti}`).catch(() => null)) return { ok: false, reason: "revoked" };
  const ok = await hmacVerifyHex(sec, `${subject}|admin|${exp}|${jti}`, sig);
  return ok ? { ok: true, subject, jti, exp } : { ok: false, reason: "bad_sig" };
}

export async function resolveVerifiedAdmin(request, env, authResult, fallbackIds = []) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const secretHdr = request.headers.get("X-Admin-Secret") || "";
  if (secretHdr) {
    const lk = await checkLockout(env, ip);
    if (lk.locked) return { isVerifiedAdmin: false, locked: true, retryAfter: lk.retryAfter };
    const cfg = configuredAdminSecret(env);
    if (cfg && constantTimeEqual(cfg, secretHdr)) {
      await clearLockout(env, ip);
      return { isVerifiedAdmin: true, method: "admin_secret" };
    }
    await logAdminFailure(env, ip, "invalid_admin_secret");
    return { isVerifiedAdmin: false, failedAttempt: true };
  }
  const tokHdr = request.headers.get("X-Admin-Token") || "";
  if (tokHdr) {
    const lk = await checkLockout(env, ip);
    if (lk.locked) return { isVerifiedAdmin: false, locked: true, retryAfter: lk.retryAfter };
    const vt = await verifyAdminToken(env, tokHdr);
    if (vt.ok) return { isVerifiedAdmin: true, method: "admin_token", tokenJti: vt.jti, adminSubject: vt.subject };
    await logAdminFailure(env, ip, vt.reason || "invalid_admin_token");
    return { isVerifiedAdmin: false, failedAttempt: true };
  }
  if (authResult?.method === "supabase_jwt" && authResult.authenticated) {
    const allow = adminAllowlist(env, fallbackIds);
    const idOk = authResult.userId && allow.has(String(authResult.userId).toLowerCase());
    const emOk = authResult.email && allow.has(String(authResult.email).toLowerCase());
    if (idOk || emOk) return { isVerifiedAdmin: true, method: "supabase_jwt_admin" };
  }
  if (authResult?.method === "nexus_session" && authResult.authenticated && authResult.verifiedOAuth === true && authResult.emailVerified === true) {
    const allow = adminAllowlist(env, fallbackIds);
    const emOk = authResult.email && allow.has(String(authResult.email).toLowerCase());
    if (emOk) return { isVerifiedAdmin: true, method: "nexus_oauth_admin" };
  }
  return { isVerifiedAdmin: false, method: null };
}

export function isVerifiedAdminAuth(auth) {
  return !!(auth && auth.isVerifiedAdmin === true);
}

export async function handleAdminTokenIssue(request, env, auth, body) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const lk = await checkLockout(env, ip);
  if (lk.locked) return errRes("ADMIN_LOCKED", `Locked out. Retry in ${lk.retryAfter}s.`, 429, { retryAfter: lk.retryAfter });
  if (!isVerifiedAdminAuth(auth)) {
    const presented = String(body.adminSecret || request.headers.get("X-Admin-Secret") || "").trim();
    const cfg = configuredAdminSecret(env);
    if (!cfg || !presented || !constantTimeEqual(cfg, presented)) {
      await logAdminFailure(env, ip, "token_issue_denied");
      return errRes("ADMIN_REQUIRED", "Verified admin proof required (X-Admin-Secret or Supabase admin JWT).", 403);
    }
    await clearLockout(env, ip);
  }
  const subject = sanitizeText(auth?.userId || body.subject || "owner", 64);
  const minted = await mintAdminToken(env, subject, body.ttlHours || 12);
  await upsertIndex(env.KV, "admin_security_events", { id: uid("sec"), type: "admin_token_issued", subject, jti: minted.jti, ip: String(ip).slice(0, 40), ts: nowIso() }, "id", 100);
  return jsonRes({ success: true, action: "admin_token_issue", ...minted, schemaVersion: 2 });
}

export async function handleAdminTokenRevoke(env, auth, body) {
  if (!isVerifiedAdminAuth(auth)) return errRes("ADMIN_REQUIRED", "Verified admin access required", 403);
  const jti = String(body.jti || auth.tokenJti || "").trim();
  if (!jti) return errRes("JTI_REQUIRED", "jti required", 400);
  await env.KV.put(`admin_revoked:${jti}`, "1", { expirationTtl: 86400 * 4 });
  return jsonRes({ success: true, action: "admin_token_revoke", revoked: jti, schemaVersion: 2 });
}

export async function handleAdminSecurityEvents(env, auth) {
  if (!isVerifiedAdminAuth(auth)) return errRes("ADMIN_REQUIRED", "Verified admin access required", 403);
  const events = await readIndex(env.KV, "admin_security_events");
  return jsonRes({ success: true, action: "admin_security_events", events, total: events.length, schemaVersion: 2 });
}

export async function handleAdminGrantCredits(env, auth, body) {
  if (!isVerifiedAdminAuth(auth)) return errRes("ADMIN_REQUIRED", "Verified admin access required", 403);
  const target = sanitizeText(body.userId || body.targetUserId || "", 80);
  const amount = Math.round(Number(body.credits || body.amount || 0));
  if (!target || !Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
    return errRes("INVALID_GRANT", "userId and positive credits required", 400);
  }
  const prev = Number(await env.KV.get(`credits_bonus:${target}`).catch(() => "0")) || 0;
  await env.KV.put(`credits_bonus:${target}`, String(prev + amount));
  await upsertIndex(env.KV, "admin_security_events", { id: uid("sec"), type: "admin_grant_credits", actor: auth.userId, target, amount, ts: nowIso() }, "id", 100);
  return jsonRes({ success: true, action: "admin_grant_credits", userId: target, added: amount, bonusTotal: prev + amount, schemaVersion: 2 });
}

function monthKey(d = new Date()) { return d.toISOString().slice(0, 7); }

function weekKey(d = new Date()) {
  const dt = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - day);
  const start = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  return `${dt.getUTCFullYear()}-W${String(Math.ceil((((dt - start) / 86400000) + 1) / 7)).padStart(2, "0")}`;
}

async function read5h(kv, userId, type = "messages") {
  const key = `roll5h:${userId}:${type}`;
  const raw = await kv.get(key, { type: "json" }).catch(() => null);
  const nowHour = Math.floor(Date.now() / 3600000);
  const buckets = raw && typeof raw === "object" ? raw : {};
  let total = 0;
  let oldest = nowHour;
  for (const [h, c] of Object.entries(buckets)) {
    const hr = Number(h);
    if (nowHour - hr < 5 && nowHour >= hr) {
      total += Number(c) || 0;
      if (hr < oldest) oldest = hr;
    }
  }
  return { key, buckets, nowHour, total, resetAt: new Date((oldest + 5) * 3600000).toISOString() };
}

async function bump5h(kv, state) {
  const next = {};
  for (const [h, c] of Object.entries(state.buckets || {})) {
    const hr = Number(h);
    if (state.nowHour - hr < 5 && state.nowHour >= hr) next[h] = Number(c) || 0;
  }
  const k = String(state.nowHour);
  next[k] = (next[k] || 0) + 1;
  await kv.put(state.key, JSON.stringify(next), { expirationTtl: 6 * 3600 });
}

export async function getCreditWallet(env, userId, planName) {
  const tier = resolveTier(planName);
  const month = monthKey();
  const used = Number(await env.KV.get(`credits_used:${userId}:${month}`).catch(() => "0")) || 0;
  const bonus = Number(await env.KV.get(`credits_bonus:${userId}`).catch(() => "0")) || 0;
  const monthlyAllowance = Number(tier.monthlyCredits || 0);
  const totalAvailable = monthlyAllowance + bonus;
  return { month, monthlyAllowance, bonusCredits: bonus, used, remaining: Math.max(0, totalAvailable - used), totalAvailable };
}

export async function consumeCredits(env, auth, actionKey, customCost = null) {
  if (isVerifiedAdminAuth(auth)) return { allowed: true, cost: 0, remaining: Infinity, unlimited: true };
  if (!userOk(auth)) return { allowed: true, cost: 0, remaining: 0, anonymous: true };
  const cost = customCost !== null ? Number(customCost) : Number(CREDIT_COSTS[actionKey] || 0);
  if (cost <= 0) return { allowed: true, cost: 0 };
  const plan = auth.plan || "free";
  const wallet = await getCreditWallet(env, auth.userId, plan);
  if (wallet.remaining < cost) {
    return {
      allowed: false,
      code: "CREDITS_EXHAUSTED",
      cost,
      remaining: wallet.remaining,
      wallet,
      upgradeMessage: `Need ${cost} credits (${wallet.remaining} left). Upgrade to Go (INR 319/mo), Pro (INR 1,599/mo), or Ultra (INR 4,999/mo).`
    };
  }
  const nextUsed = wallet.used + cost;
  await env.KV.put(`credits_used:${auth.userId}:${wallet.month}`, String(nextUsed), { expirationTtl: 40 * 86400 }).catch(() => {});
  return { allowed: true, cost, remaining: Math.max(0, wallet.totalAvailable - nextUsed) };
}

export async function checkRollingMessageQuota(env, auth, userRow) {
  if (isVerifiedAdminAuth(auth)) return { allowed: true, unlimited: true, degraded: false, nearLimit: false, limitReached: false, tier: "ultra", role: "admin" };
  const tier = resolveTier((userRow && userRow.plan) || auth?.plan || "free");
  const nextTier = tier.id === "free"
    ? "NEXUS Go (₹319/mo)"
    : (tier.id === "go" || tier.id === "plus")
      ? "NEXUS Pro (₹1,599/mo)"
      : tier.id === "pro"
        ? "NEXUS Ultra (₹4,999/mo)"
        : null;
  const r5 = await read5h(env.KV, auth.userId, "messages");
  const wkKey = `wkq:${auth.userId}:messages:${weekKey()}`;
  const wkUsed = Number(await env.KV.get(wkKey).catch(() => "0")) || 0;

  if (tier.rolling5hMessages !== Infinity && r5.total >= tier.rolling5hMessages) {
    const reason = nextTier
      ? `You've hit your ${tier.name} 5-hour cap (${r5.total}/${tier.rolling5hMessages}). Continuing on fast fallback — upgrade to ${nextTier} for higher limits.`
      : `You've reached your ${tier.name} 5-hour message window (${r5.total}/${tier.rolling5hMessages}). Continuing on fast fallback until reset.`;
    return {
      allowed: true, degraded: true, limitReached: true, nearLimit: true, reason: "rolling_5h_window_reached",
      fallbackModel: tier.softFallbackModel,
      rolling5h: { used: r5.total, limit: tier.rolling5hMessages, remaining: 0, percentUsed: 100, resetAt: r5.resetAt },
      weekly: { used: wkUsed, limit: tier.weeklyMessages, remaining: Math.max(0, tier.weeklyMessages - wkUsed), percentUsed: tier.weeklyMessages === Infinity ? 0 : Math.min(100, Math.round((wkUsed / tier.weeklyMessages) * 100)) },
      tier: tier.id,
      nextTier,
      premiumOffer: nextTier ? { reason, limitType: "rolling_5h", tier: tier.id, nextTier, used: r5.total, limit: tier.rolling5hMessages, resetAt: r5.resetAt } : null
    };
  }
  if (tier.weeklyMessages !== Infinity && wkUsed >= tier.weeklyMessages) {
    const reason = nextTier
      ? `You've hit your ${tier.name} weekly cap (${wkUsed}/${tier.weeklyMessages}). Continuing on fast fallback — upgrade to ${nextTier} for more messages & credits.`
      : `You've reached your ${tier.name} weekly allowance (${wkUsed}/${tier.weeklyMessages}).`;
    return {
      allowed: true, degraded: true, limitReached: true, nearLimit: true, reason: "weekly_allowance_reached",
      fallbackModel: tier.softFallbackModel,
      rolling5h: { used: r5.total, limit: tier.rolling5hMessages, remaining: Math.max(0, tier.rolling5hMessages - r5.total), percentUsed: tier.rolling5hMessages === Infinity ? 0 : Math.min(100, Math.round((r5.total / tier.rolling5hMessages) * 100)), resetAt: r5.resetAt },
      weekly: { used: wkUsed, limit: tier.weeklyMessages, remaining: 0, percentUsed: 100 },
      tier: tier.id,
      nextTier,
      premiumOffer: nextTier ? { reason, limitType: "weekly", tier: tier.id, nextTier, used: wkUsed, limit: tier.weeklyMessages } : null
    };
  }
  await bump5h(env.KV, r5).catch(() => {});
  await env.KV.put(wkKey, String(wkUsed + 1), { expirationTtl: 8 * 86400 }).catch(() => {});
  const nextR5 = r5.total + 1;
  const nextWk = wkUsed + 1;
  const r5Pct = tier.rolling5hMessages === Infinity ? 0 : Math.min(100, Math.round((nextR5 / tier.rolling5hMessages) * 100));
  const wkPct = tier.weeklyMessages === Infinity ? 0 : Math.min(100, Math.round((nextWk / tier.weeklyMessages) * 100));
  const nearLimit = Boolean(nextTier && (r5Pct >= 80 || wkPct >= 85));
  const nearReason = nearLimit
    ? (r5Pct >= 80
      ? `Only ${Math.max(0, tier.rolling5hMessages - nextR5)} messages left in your 5-hour ${tier.name} window (${nextR5}/${tier.rolling5hMessages}). Upgrade to ${nextTier} for higher limits.`
      : `You've used ${wkPct}% of your weekly ${tier.name} allowance (${nextWk}/${tier.weeklyMessages}). Upgrade to ${nextTier} to stay uninterrupted.`)
    : null;
  return {
    allowed: true, degraded: false, limitReached: false, nearLimit, tier: tier.id, nextTier,
    rolling5h: { used: nextR5, limit: tier.rolling5hMessages, remaining: Math.max(0, tier.rolling5hMessages - nextR5), percentUsed: r5Pct, resetAt: r5.resetAt },
    weekly: { used: nextWk, limit: tier.weeklyMessages, remaining: Math.max(0, tier.weeklyMessages - nextWk), percentUsed: wkPct },
    premiumOffer: nearReason ? { reason: nearReason, limitType: r5Pct >= 80 ? "rolling_5h_near" : "weekly_near", tier: tier.id, nextTier, used: r5Pct >= 80 ? nextR5 : nextWk, limit: r5Pct >= 80 ? tier.rolling5hMessages : tier.weeklyMessages, resetAt: r5.resetAt } : null
  };
}

export async function getRollingQuotaSnapshot(env, auth, userRow) {
  if (isVerifiedAdminAuth(auth)) {
    return {
      plan: "ultra", role: "admin", isVerifiedAdmin: true, unlimited: true,
      rolling5h: { used: 0, limit: null, remaining: null, unlimited: true },
      weekly: { used: 0, limit: null, remaining: null, unlimited: true },
      credits: { monthlyAllowance: null, bonusCredits: 0, used: 0, remaining: null, unlimited: true },
      entitlements: PREMIUM_TIERS_V2.ultra.entitlements, creditCosts: CREDIT_COSTS
    };
  }
  const tier = resolveTier((userRow && userRow.plan) || auth?.plan || "free");
  const r5 = await read5h(env.KV, auth.userId, "messages");
  const wkUsed = Number(await env.KV.get(`wkq:${auth.userId}:messages:${weekKey()}`).catch(() => "0")) || 0;
  const credits = await getCreditWallet(env, auth.userId, tier.id);
  return {
    plan: tier.id, role: userRow?.isPremium ? "premium" : "free", isVerifiedAdmin: false, unlimited: false,
    rolling5h: { used: r5.total, limit: tier.rolling5hMessages, remaining: Math.max(0, tier.rolling5hMessages - r5.total), percentUsed: Math.min(100, Math.round((r5.total / tier.rolling5hMessages) * 100)), resetAt: r5.resetAt },
    weekly: { used: wkUsed, limit: tier.weeklyMessages, remaining: Math.max(0, tier.weeklyMessages - wkUsed), percentUsed: Math.min(100, Math.round((wkUsed / tier.weeklyMessages) * 100)) },
    credits, entitlements: tier.entitlements, creditCosts: CREDIT_COSTS
  };
}

export async function verifyRazorpaySignature(secret, orderId, paymentId, signature) {
  if (!secret || !orderId || !paymentId || !signature) return false;
  return await hmacVerifyHex(secret, `${orderId}|${paymentId}`, signature);
}

export async function verifyRazorpayWebhookSignature(secret, rawBody, signature) {
  if (!secret || !rawBody || !signature) return false;
  return await hmacVerifyHex(secret, rawBody, signature);
}

export async function handleCreditsBalance(env, auth, userRow) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const snap = await getRollingQuotaSnapshot(env, auth, userRow);
  return jsonRes({ success: true, action: "credits_balance", ...snap, plans: listCanonicalPlans(), schemaVersion: 2 });
}
