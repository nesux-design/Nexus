/**
 * NEXUS S-Tier Capabilities Suite (BYOK Vault, Spend Guard, Instant Resets, Static Verify)
 * Zero-dependency, Cloudflare Workers & Node 22 compatible.
 * Never calls KV.list() — strictly per-user KV keys.
 * Secrets (BYOK keys) are encrypted via injected AES-GCM encryptSecret and NEVER returned raw or logged.
 */

import { jsonRes, errRes, nowIso, userOk, sanitizeText } from "./utils.js";
import {
  checkEntitlement,
  resolveTier,
  isVerifiedAdminAuth,
  SPEED_MULTIPLIERS,
  listCanonicalPlans
} from "./premium-admin-security.js";

const ALLOWED_BYOK_PROVIDERS = new Set(["gemini", "groq", "openrouter", "sambanova", "anthropic", "openai"]);

function monthKey(d = new Date()) {
  return d.toISOString().slice(0, 7);
}

function maskKey(raw) {
  const s = String(raw || "").trim();
  if (s.length <= 8) return "••••";
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

function safeUserRow(userRow, auth) {
  if (userRow && typeof userRow === "object") return userRow;
  return { plan: auth?.plan || "free", isPremium: !!auth?.isPremium };
}

export async function handleSTierStatus(env, auth, userRow) {
  const row = safeUserRow(userRow, auth);
  const admin = isVerifiedAdminAuth(auth);
  const tier = admin ? resolveTier("ultra") : resolveTier(row.plan || auth?.plan || "free");
  const ent = tier.entitlements || {};
  const userId = userOk(auth) ? auth.userId : null;
  const month = monthKey();

  const [spendCapRaw, bankedUsedRaw, byokIndexRaw] = userId && env?.KV
    ? await Promise.all([
        env.KV.get(`spend_cap:${userId}`, { type: "json" }).catch(() => null),
        env.KV.get(`banked_reset_used:${userId}:${month}`).catch(() => "0"),
        env.KV.get(`byok_index:${userId}`, { type: "json" }).catch(() => null)
      ])
    : [null, "0", null];

  const bankedTotal = admin ? 99 : Number(ent.bankedResets || 0);
  const bankedUsed = Number(bankedUsedRaw) || 0;
  const spendCapInr = spendCapRaw && typeof spendCapRaw.capInr === "number" ? spendCapRaw.capInr : 0;
  const byokProviders = Array.isArray(byokIndexRaw?.providers) ? byokIndexRaw.providers : [];

  return jsonRes({
    success: true,
    action: "s_tier_status",
    plan: tier.id,
    planName: tier.name,
    isVerifiedAdmin: admin,
    entitlements: ent,
    speedMultipliers: SPEED_MULTIPLIERS,
    spendCapInr,
    maxSpendCapInr: Number(ent.monthlyTopupCapInr || 0),
    bankedResets: {
      total: bankedTotal,
      used: bankedUsed,
      remaining: admin ? 99 : Math.max(0, bankedTotal - bankedUsed),
      month
    },
    byok: {
      enabled: admin || !!ent.byokEnabled,
      configuredCount: byokProviders.length,
      providers: byokProviders.map((p) => ({ provider: p.provider, masked: p.masked, updatedAt: p.updatedAt }))
    },
    plans: listCanonicalPlans(),
    schemaVersion: 2
  });
}

export async function handleByokSave(env, auth, userRow, body, cryptoDeps = {}) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const gate = checkEntitlement(auth, safeUserRow(userRow, auth), "byok");
  if (!gate.allowed) return errRes(gate.code, gate.upgradeMessage, 403, gate);

  const provider = String(body.provider || "").trim().toLowerCase();
  const apiKey = String(body.apiKey || body.key || "").trim();
  if (!ALLOWED_BYOK_PROVIDERS.has(provider)) {
    return errRes("INVALID_PROVIDER", `provider must be one of: ${[...ALLOWED_BYOK_PROVIDERS].join(", ")}`, 400);
  }
  if (apiKey.length < 16 || apiKey.length > 256 || /\s/.test(apiKey)) {
    return errRes("INVALID_API_KEY", "Provide a valid API key (16–256 non-whitespace chars).", 400);
  }
  if (typeof cryptoDeps.encryptSecret !== "function") {
    return errRes("CRYPTO_UNAVAILABLE", "Server encryption is unavailable.", 500);
  }

  const encrypted = await cryptoDeps.encryptSecret(env, apiKey);
  if (!encrypted) return errRes("ENCRYPTION_FAILED", "Failed to encrypt API key.", 500);

  const masked = maskKey(apiKey);
  const updatedAt = nowIso();
  await env.KV.put(`byok:${auth.userId}:${provider}`, JSON.stringify({ provider, encrypted, masked, updatedAt }));

  const prev = (await env.KV.get(`byok_index:${auth.userId}`, { type: "json" }).catch(() => null)) || { providers: [] };
  const others = (Array.isArray(prev.providers) ? prev.providers : []).filter((p) => p.provider !== provider);
  others.push({ provider, masked, updatedAt });
  await env.KV.put(`byok_index:${auth.userId}`, JSON.stringify({ providers: others, updatedAt }));

  return jsonRes({ success: true, action: "byok_save", provider, masked, updatedAt, schemaVersion: 2 });
}

export async function handleByokStatus(env, auth, userRow) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const gate = checkEntitlement(auth, safeUserRow(userRow, auth), "byok");
  const idx = (await env.KV.get(`byok_index:${auth.userId}`, { type: "json" }).catch(() => null)) || { providers: [] };
  const providers = (Array.isArray(idx.providers) ? idx.providers : []).map((p) => ({
    provider: p.provider, masked: p.masked, updatedAt: p.updatedAt
  }));
  return jsonRes({
    success: true,
    action: "byok_status",
    enabled: gate.allowed,
    requiredTier: gate.allowed ? null : gate.requiredTier,
    providers,
    allowedProviders: [...ALLOWED_BYOK_PROVIDERS],
    schemaVersion: 2
  });
}

export async function handleByokDelete(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const provider = String(body.provider || "").trim().toLowerCase();
  if (!ALLOWED_BYOK_PROVIDERS.has(provider)) {
    return errRes("INVALID_PROVIDER", `provider must be one of: ${[...ALLOWED_BYOK_PROVIDERS].join(", ")}`, 400);
  }
  await env.KV.delete(`byok:${auth.userId}:${provider}`).catch(() => {});
  const prev = (await env.KV.get(`byok_index:${auth.userId}`, { type: "json" }).catch(() => null)) || { providers: [] };
  const next = (Array.isArray(prev.providers) ? prev.providers : []).filter((p) => p.provider !== provider);
  await env.KV.put(`byok_index:${auth.userId}`, JSON.stringify({ providers: next, updatedAt: nowIso() }));
  return jsonRes({ success: true, action: "byok_delete", removed: provider, providers: next, schemaVersion: 2 });
}

export async function handleQuotaSpendCap(env, auth, userRow, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const row = safeUserRow(userRow, auth);
  const tier = isVerifiedAdminAuth(auth) ? resolveTier("ultra") : resolveTier(row.plan || auth?.plan || "free");
  const maxCap = Number(tier.entitlements?.monthlyTopupCapInr || 0);

  if (body.capInr === undefined && body.cap === undefined) {
    const cur = (await env.KV.get(`spend_cap:${auth.userId}`, { type: "json" }).catch(() => null)) || { capInr: 0, updatedAt: null };
    return jsonRes({ success: true, action: "quota_spend_cap", capInr: cur.capInr || 0, maxCapInr: maxCap, currency: "INR", updatedAt: cur.updatedAt, schemaVersion: 2 });
  }

  const gate = checkEntitlement(auth, row, "spend_cap");
  if (!gate.allowed) return errRes(gate.code, gate.upgradeMessage, 403, gate);

  const requested = Math.round(Number(body.capInr ?? body.cap));
  if (!Number.isFinite(requested) || requested < 0 || requested > maxCap) {
    return errRes("INVALID_SPEND_CAP", `Spend cap must be between ₹0 and ₹${maxCap.toLocaleString("en-IN")} on ${tier.name}.`, 400, { maxCapInr: maxCap });
  }
  const rec = { capInr: requested, currency: "INR", updatedAt: nowIso() };
  await env.KV.put(`spend_cap:${auth.userId}`, JSON.stringify(rec));
  return jsonRes({ success: true, action: "quota_spend_cap", ...rec, maxCapInr: maxCap, schemaVersion: 2 });
}

export async function handleBankedResetUse(env, auth, userRow) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const row = safeUserRow(userRow, auth);
  const gate = checkEntitlement(auth, row, "banked_reset");
  if (!gate.allowed) return errRes(gate.code, gate.upgradeMessage, 403, gate);

  const admin = isVerifiedAdminAuth(auth);
  const tier = admin ? resolveTier("ultra") : resolveTier(row.plan || auth?.plan || "free");
  const total = admin ? 99 : Number(tier.entitlements?.bankedResets || 0);
  const month = monthKey();
  const key = `banked_reset_used:${auth.userId}:${month}`;
  const used = Number(await env.KV.get(key).catch(() => "0")) || 0;

  if (!admin && used >= total) {
    return errRes("RESETS_EXHAUSTED", `All ${total} banked 5-hour resets used for ${month}. Upgrade for more instant resets.`, 403, {
      feature: "banked_reset",
      used,
      total,
      premiumOffer: {
        reason: `You've used all ${total} instant 5h resets on ${tier.name} this month.`,
        limitType: "banked_reset",
        tier: tier.id
      }
    });
  }
  await env.KV.delete(`roll5h:${auth.userId}:messages`).catch(() => {});
  if (!admin) {
    await env.KV.put(key, String(used + 1), { expirationTtl: 40 * 86400 });
  }
  return jsonRes({
    success: true,
    action: "quota_banked_reset",
    resetApplied: true,
    rolling5hCleared: true,
    used: admin ? used : used + 1,
    total,
    remaining: admin ? 99 : Math.max(0, total - (used + 1)),
    schemaVersion: 2
  });
}

export async function handleSessionUsageCost(env, auth, userRow, body) {
  const row = safeUserRow(userRow, auth);
  const admin = isVerifiedAdminAuth(auth);
  const tier = admin ? resolveTier("ultra") : resolveTier(row.plan || auth?.plan || "free");
  const messages = Array.isArray(body.messages) ? body.messages : [];
  let inputChars = 0;
  let outputChars = 0;
  let turns = 0;
  for (const m of messages) {
    const txt = String(m?.content || m?.text || "");
    if (m?.role === "user") { inputChars += txt.length; turns++; }
    else outputChars += txt.length;
  }
  const inputTokens = Math.round(inputChars / 3.8);
  const outputTokens = Math.round(outputChars / 3.8);
  const totalTokens = inputTokens + outputTokens;
  const speedMode = ["standard", "fast", "ultrafast"].includes(String(body.speedMode || "standard").toLowerCase())
    ? String(body.speedMode || "standard").toLowerCase()
    : "standard";
  const mult = SPEED_MULTIPLIERS[speedMode] || 1;
  const estCreditsPerNextTurn = speedMode === "standard" ? 0 : mult;
  const ctxWindow = Number(tier.contextWindows?.gemini || 64000);
  const contextUsedPct = Math.min(100, Number(((totalTokens / ctxWindow) * 100).toFixed(2)));
  return jsonRes({
    success: true,
    action: "session_usage_cost",
    plan: tier.id,
    turns,
    inputTokens,
    outputTokens,
    totalTokens,
    contextWindow: ctxWindow,
    contextUsedPct,
    speedMode,
    speedMultiplier: mult,
    estCreditsPerNextTurn,
    schemaVersion: 2
  });
}

function checkJsSyntaxZeroEval(code) {
  const s = String(code || "");
  const stack = [];
  const match = { ")": "(", "]": "[", "}": "{" };
  let quote = null;
  let line = 1;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const next = s[i + 1];
    if (ch === "\n") line++;
    if (quote) {
      if (ch === "\\") { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < s.length && s[i] !== "\n") i++;
      line++;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = s.indexOf("*/", i + 2);
      if (end === -1) return `Unclosed block comment starting near line ${line}`;
      i = end + 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") {
      stack.push({ ch, line });
    } else if (ch === ")" || ch === "]" || ch === "}") {
      const top = stack.pop();
      if (!top || top.ch !== match[ch]) {
        return `Unexpected '${ch}' near line ${line}`;
      }
    }
  }
  if (quote) return `Unclosed string literal (${quote})`;
  if (stack.length) {
    const un = stack[stack.length - 1];
    return `Unclosed '${un.ch}' opened near line ${un.line}`;
  }
  return null;
}

/** Deterministic Antigravity-style HTML/JS/Accessibility/Safety verifier for Artifacts & Preview Apps. */
export function verifyHtmlAppStatic(rawHtml) {
  const html = String(rawHtml || "");
  const issues = [];
  let score = 100;
  const add = (severity, code, message) => {
    issues.push({ severity, code, message });
    score -= severity === "error" ? 18 : severity === "warn" ? 8 : 3;
  };

  if (!html.trim()) {
    return { score: 0, passed: false, issues: [{ severity: "error", code: "EMPTY", message: "HTML document is empty." }], stats: { bytes: 0, lines: 0, scripts: 0, images: 0, links: 0 } };
  }
  if (!/<title[^>]*>[^<]{2,}<\/title>/i.test(html)) {
    add("warn", "MISSING_TITLE", "Missing non-empty <title> tag for browser tab & SEO.");
  }
  if (!/<meta[^>]+name=["']viewport["']/i.test(html)) {
    add("warn", "MISSING_VIEWPORT", "Missing responsive viewport meta tag for mobile rendering.");
  }
  if (!/<!doctype\s+html>/i.test(html.trim())) {
    add("info", "NO_DOCTYPE", "Add <!doctype html> to avoid browser quirks mode.");
  }

  const openScripts = (html.match(/<script\b[^>]*>/gi) || []).length;
  const closeScripts = (html.match(/<\/script>/gi) || []).length;
  if (openScripts !== closeScripts) {
    add("error", "UNBALANCED_SCRIPT", `Unbalanced <script> tags (${openScripts} open, ${closeScripts} close).`);
  }
  const openStyles = (html.match(/<style\b[^>]*>/gi) || []).length;
  const closeStyles = (html.match(/<\/style>/gi) || []).length;
  if (openStyles !== closeStyles) {
    add("error", "UNBALANCED_STYLE", `Unbalanced <style> tags (${openStyles} open, ${closeStyles} close).`);
  }

  const imgTags = html.match(/<img\b[^>]*>/gi) || [];
  let missingAlt = 0;
  let brokenSrc = 0;
  for (const tag of imgTags) {
    if (!/\balt\s*=\s*["'][^"']*["']/i.test(tag)) missingAlt++;
    if (/\bsrc\s*=\s*["']\s*["']/i.test(tag)) brokenSrc++;
  }
  if (missingAlt > 0) add("warn", "IMG_MISSING_ALT", `${missingAlt} <img> element(s) missing alt attribute.`);
  if (brokenSrc > 0) add("error", "EMPTY_IMG_SRC", `${brokenSrc} <img> element(s) have an empty src.`);

  const linkTags = html.match(/<a\b[^>]*>/gi) || [];
  let deadLinks = 0;
  for (const tag of linkTags) {
    if (/\bhref\s*=\s*["']\s*["']/i.test(tag)) deadLinks++;
    if (/\bhref\s*=\s*["']javascript:/i.test(tag)) {
      add("error", "JS_URI_LINK", "Unsafe javascript: URI found in <a> tag.");
    }
  }
  if (deadLinks > 0) add("warn", "EMPTY_LINK_HREF", `${deadLinks} <a> link(s) have empty href.`);

  if (/\beval\s*\(/.test(html) || /\bnew\s+Function\s*\(/.test(html)) {
    add("warn", "DYNAMIC_EVAL", "Avoid eval()/new Function() for security & CSP compatibility.");
  }
  if (/\bdocument\.write\s*\(/.test(html)) {
    add("warn", "DOCUMENT_WRITE", "Avoid document.write(); use DOM APIs instead.");
  }
  if (/https?:\/\/(?:localhost|127\.0\.0\.1)/i.test(html)) {
    add("warn", "LOCALHOST_URL", "Hardcoded localhost URL detected — may break when deployed.");
  }
  if (/lorem ipsum/i.test(html)) {
    add("info", "PLACEHOLDER_TEXT", "Placeholder 'Lorem ipsum' copy detected.");
  }

  // Zero-eval JS syntax check (Cloudflare Workers disallow `new Function()` / `eval()` at runtime)
  const scriptBlocks = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  for (let i = 0; i < scriptBlocks.length; i++) {
    const code = scriptBlocks[i][1] || "";
    if (!code.trim()) continue;
    const fullOpen = scriptBlocks[i][0].slice(0, scriptBlocks[i][0].indexOf(">") + 1);
    if (/type\s*=\s*["'](?:application\/(?:ld\+)?json)["']/i.test(fullOpen)) {
      try { JSON.parse(code); } catch (e) {
        add("error", "JSON_SYNTAX_ERROR", `Inline JSON script #${i + 1} invalid: ${String(e?.message || e).slice(0, 120)}`);
      }
      continue;
    }
    const syntaxErr = checkJsSyntaxZeroEval(code);
    if (syntaxErr) {
      add("error", "JS_SYNTAX_ERROR", `Inline script #${i + 1} syntax error: ${syntaxErr}`);
    }
  }

  const finalScore = Math.max(0, Math.min(100, score));
  const errCount = issues.filter((x) => x.severity === "error").length;
  return {
    score: finalScore,
    passed: errCount === 0,
    errorCount: errCount,
    warnCount: issues.filter((x) => x.severity === "warn").length,
    issues,
    stats: {
      bytes: html.length,
      lines: html.split("\n").length,
      scripts: openScripts,
      images: imgTags.length,
      links: linkTags.length
    }
  };
}

export async function handleAppVerify(env, auth, userRow, body) {
  const html = String(body.html || body.content || body.code || "");
  if (!html.trim()) return errRes("HTML_REQUIRED", "html content is required", 400);
  const report = verifyHtmlAppStatic(html);
  const entGate = checkEntitlement(auth, safeUserRow(userRow, auth), "auto_verify_apps");
  return jsonRes({
    success: true,
    action: "app_verify",
    ...report,
    deepAutoFixUnlocked: entGate.allowed,
    schemaVersion: 2
  });
}

export async function handleCrossProjectContext(env, auth, userRow, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const gate = checkEntitlement(auth, safeUserRow(userRow, auth), "cross_project_memory");
  if (!gate.allowed) return errRes(gate.code, gate.upgradeMessage, 403, gate);

  const ids = (await env.KV.get(`projects:user:${auth.userId}`, { type: "json" }).catch(() => null)) || [];
  const list = Array.isArray(ids) ? ids.slice(0, 12) : [];
  const query = sanitizeText(body.query || "", 120).toLowerCase();
  const projects = [];
  for (const rawId of list) {
    const id = typeof rawId === "string" ? rawId : rawId?.id;
    if (!id) continue;
    const p = await env.KV.get(`project:${auth.userId}:${id}`, { type: "json" }).catch(() => null);
    if (!p) continue;
    const hay = `${p.name || ""} ${p.instructions || ""} ${(Array.isArray(p.docs) ? p.docs.map((d) => d.title).join(" ") : "")}`.toLowerCase();
    if (query && !hay.includes(query)) continue;
    projects.push({
      id,
      name: p.name || id,
      summary: String(p.instructions || "").slice(0, 260),
      docCount: Array.isArray(p.docs) ? p.docs.length : 0,
      docTitles: (Array.isArray(p.docs) ? p.docs : []).slice(0, 5).map((d) => d.title || "Untitled")
    });
  }
  return jsonRes({ success: true, action: "project_cross_context", projects, total: projects.length, schemaVersion: 2 });
}
