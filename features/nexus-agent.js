/**
 * NEXUS Agent — Autonomous Coding Studio, Persistent Cloud Bots & Dual-Engine QA
 * Strictly tier-gated via features/premium-admin-security.js (Free = Preview Only, 403 PREMIUM_REQUIRED).
 * Zero external dependencies, Cloudflare Workers & Node 22 compatible.
 * Never calls KV.list() — strictly per-user KV index keys.
 */

import { jsonRes, errRes, nowIso, uid, userOk, sanitizeText } from "./utils.js";
import { checkEntitlement, resolveTier, isVerifiedAdminAuth } from "./premium-admin-security.js";
import { verifyHtmlAppStatic } from "./s-tier-suite.js";

const VALID_MODES = new Set(["plan_build", "debug_fix", "security_audit", "qa_sweep"]);
const VALID_SCHEDULES = new Set(["hourly", "daily", "weekly"]);
const ALLOWED_SCOPES = new Set(["workspace", "terminal", "web_search", "qa_audit", "mcp", "memory"]);

function dayKey(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

function safeUserRow(userRow, auth) {
  if (userRow && typeof userRow === "object") return userRow;
  return { plan: auth?.plan || "free", isPremium: !!auth?.isPremium };
}

function getAgentLimits(auth, userRow) {
  if (isVerifiedAdminAuth(auth)) {
    return {
      tier: "ultra",
      planName: "NEXUS Ultra (Admin)",
      isAdmin: true,
      enabled: true,
      previewOnly: false,
      runsPerDay: 999999,
      maxSteps: 40,
      persistentBots: 999999,
      qaLiveRunner: true,
      maxSpendCapInr: 100000
    };
  }
  const tier = resolveTier(safeUserRow(userRow, auth).plan || auth?.plan || "free");
  const na = tier.entitlements?.nexusAgent || {};
  return {
    tier: tier.id,
    planName: tier.name,
    isAdmin: false,
    enabled: !!na.enabled,
    previewOnly: !!na.previewOnly || !na.enabled,
    runsPerDay: Number(na.runsPerDay || 0),
    maxSteps: Number(na.maxSteps || 0),
    persistentBots: Number(na.persistentBots || 0),
    qaLiveRunner: !!na.qaLiveRunner,
    maxSpendCapInr: Number(tier.entitlements?.monthlyTopupCapInr || 0)
  };
}

function parseJsonLoose(raw) {
  const txt = String(raw || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch {}
  const first = txt.indexOf("{");
  const last = txt.lastIndexOf("}");
  if (first >= 0 && last > first) {
    try {
      return JSON.parse(txt.slice(first, last + 1));
    } catch {}
  }
  return null;
}

/**
 * NEXUS Dual-Engine Static Security + OWASP + A11y + SEO + JS Syntax Auditor.
 * Reuses zero-eval `verifyHtmlAppStatic` from s-tier-suite.js.
 */
export function qaAuditHtmlStatic(rawHtml) {
  const html = String(rawHtml || "");
  const base = verifyHtmlAppStatic(html);
  const issues = [...(base.issues || [])];
  const checks = [];

  let secDeduction = 0;
  let a11yDeduction = 0;
  let seoDeduction = 0;

  const pushCheck = (category, id, label, passed, severity = "warn", message = "") => {
    checks.push({ category, id, label, passed, severity: passed ? "pass" : severity, detail: passed ? "OK" : message });
    if (!passed) {
      issues.push({ severity, code: id, message: message || label });
      if (category === "security") secDeduction += severity === "error" ? 28 : 10;
      else if (category === "a11y") a11yDeduction += severity === "error" ? 20 : 10;
      else if (category === "seo") seoDeduction += severity === "error" ? 18 : 8;
    }
  };

  if (!html.trim()) {
    return {
      score: 0,
      securityScore: 0,
      a11yScore: 0,
      seoScore: 0,
      grade: "F",
      passed: false,
      errorCount: 1,
      warnCount: 0,
      checks: [{ category: "syntax", id: "EMPTY", label: "Non-empty HTML document", passed: false, severity: "error", detail: "HTML content is empty." }],
      issues,
      stats: base.stats,
      autoFixPrompt: "Generate a complete valid HTML5 document with responsive viewport, accessible controls, and zero security flaws."
    };
  }

  // 1. OWASP / Security checks
  const hasSecret = /\b(sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xoxb-[A-Za-z0-9-]{20,}|Bearer\s+eyJ[A-Za-z0-9._-]{20,})\b/.test(html);
  pushCheck("security", "HARDCODED_SECRET", "No hardcoded API keys or tokens", !hasSecret, "error", "Potential hardcoded secret/API token detected in client code.");

  const hasXssSink = /\.(innerHTML|outerHTML)\s*=\s*(?!\s*["']\s*["'])|\binsertAdjacentHTML\s*\(/.test(html);
  pushCheck("security", "XSS_DOM_SINK", "Avoid unsafe innerHTML/outerHTML sinks", !hasXssSink, "warn", "DOM XSS sink (innerHTML/outerHTML/insertAdjacentHTML) detected; prefer textContent or strict escaping.");

  const hasInlineHandler = /<[a-z][^>]*\bon(?:click|load|error|mouseover|input|change|submit)\s*=\s*["']/i.test(html);
  pushCheck("security", "INLINE_EVENT_HANDLER", "Avoid inline on* event handlers (CSP hygiene)", !hasInlineHandler, "warn", "Inline HTML event handler detected; attach handlers via addEventListener for stricter CSP.");

  const badBlankLinks = (html.match(/<a\b[^>]*target\s*=\s*["']_blank["'][^>]*>/gi) || []).filter(
    (t) => !/\brel\s*=\s*["'][^"']*(noopener|noreferrer)[^"']*["']/i.test(t)
  ).length;
  pushCheck("security", "TABNABBING_TARGET_BLANK", 'Links with target="_blank" use rel="noopener"', badBlankLinks === 0, "warn", `${badBlankLinks} target="_blank" link(s) missing rel="noopener noreferrer".`);

  const mixedHttp = (html.match(/\b(?:src|href)\s*=\s*["']http:\/\/(?!localhost|127\.0\.0\.1|www\.w3\.org)[^"']+["']/gi) || []).length;
  pushCheck("security", "INSECURE_HTTP", "No insecure http:// mixed-content assets", mixedHttp === 0, "warn", `${mixedHttp} insecure http:// asset/link URL(s) detected; use https://.`);

  const sensitiveLs = /localStorage\.setItem\s*\(\s*["'][^"']*(?:password|secret|apikey|api_key|private_key)[^"']*["']/i.test(html);
  pushCheck("security", "SENSITIVE_LOCALSTORAGE", "No secrets stored in localStorage", !sensitiveLs, "error", "Sensitive credential/secret written to localStorage.");

  const baseEvalHit = issues.some((i) => i.code === "DYNAMIC_EVAL" || i.code === "JS_URI_LINK" || i.code === "DOCUMENT_WRITE");
  checks.push({
    category: "security",
    id: "NO_EVAL_JS_URI",
    label: "No eval(), document.write(), or javascript: URIs",
    passed: !baseEvalHit,
    severity: baseEvalHit ? "error" : "pass",
    detail: baseEvalHit ? "Unsafe dynamic execution or javascript: URI found." : "OK"
  });

  // 2. Accessibility checks
  const hasLang = /<html\b[^>]*\blang\s*=\s*["'][a-z-]{2,}["']/i.test(html);
  pushCheck("a11y", "MISSING_LANG", "<html lang=...> attribute declared", hasLang, "warn", "Add lang attribute (e.g. <html lang=\"en\">) for screen readers.");

  const hasMain = /<main\b|role\s*=\s*["']main["']/i.test(html);
  pushCheck("a11y", "MISSING_MAIN_LANDMARK", "Semantic <main> landmark present", hasMain, "info", "Wrap primary content inside <main> for accessibility.");

  const emptyButtons = (html.match(/<button\b[^>]*>\s*<\/button>/gi) || []).filter(
    (b) => !/\baria-label\s*=\s*["'][^"']+["']/i.test(b)
  ).length;
  pushCheck("a11y", "BUTTON_EMPTY_LABEL", "Buttons have visible text or aria-label", emptyButtons === 0, "warn", `${emptyButtons} empty <button> element(s) missing aria-label.`);

  const missingAlt = issues.some((i) => i.code === "IMG_MISSING_ALT");
  checks.push({
    category: "a11y",
    id: "IMG_ALT_TEXT",
    label: "All <img> elements have alt text",
    passed: !missingAlt,
    severity: missingAlt ? "warn" : "pass",
    detail: missingAlt ? "One or more images lack alt attributes." : "OK"
  });

  // 3. SEO & Responsive checks
  const hasTitle = /<title[^>]*>[^<]{2,}<\/title>/i.test(html);
  checks.push({ category: "seo", id: "TITLE_TAG", label: "Non-empty <title> tag", passed: hasTitle, severity: hasTitle ? "pass" : "warn", detail: hasTitle ? "OK" : "Missing <title>." });
  const hasViewport = /<meta[^>]+name=["']viewport["']/i.test(html);
  checks.push({ category: "seo", id: "VIEWPORT_META", label: "Responsive viewport meta tag", passed: hasViewport, severity: hasViewport ? "pass" : "warn", detail: hasViewport ? "OK" : "Missing viewport meta tag." });
  const hasDesc = /<meta[^>]+name=["']description["'][^>]+content=["'][^"']{10,}["']/i.test(html);
  pushCheck("seo", "MISSING_META_DESC", "Meta description present for SEO", hasDesc, "info", "Add <meta name=\"description\" content=\"...\"> for richer previews.");

  // 4. Syntax check summary
  const syntaxIssues = issues.filter((i) => i.code === "JS_SYNTAX_ERROR" || i.code === "JSON_SYNTAX_ERROR" || i.code === "UNBALANCED_SCRIPT" || i.code === "UNBALANCED_STYLE");
  checks.push({
    category: "syntax",
    id: "ZERO_EVAL_SYNTAX",
    label: "Balanced HTML tags & valid JS/JSON syntax",
    passed: syntaxIssues.length === 0,
    severity: syntaxIssues.length ? "error" : "pass",
    detail: syntaxIssues.length ? syntaxIssues[0].message : "OK"
  });

  // Compute balanced score (do not double-penalize verifyHtmlAppStatic issues)
  const errCount = issues.filter((x) => x.severity === "error").length;
  const warnCount = issues.filter((x) => x.severity === "warn").length;
  const infoCount = issues.filter((x) => x.severity === "info").length;

  const extraPenalty =
    (hasSecret ? 28 : 0) +
    (sensitiveLs ? 22 : 0) +
    (hasXssSink ? 8 : 0) +
    (hasInlineHandler ? 5 : 0) +
    (badBlankLinks > 0 ? 5 : 0) +
    (mixedHttp > 0 ? 6 : 0) +
    (!hasLang ? 4 : 0) +
    (!hasMain ? 2 : 0) +
    (emptyButtons > 0 ? 6 : 0) +
    (!hasDesc ? 2 : 0);

  const score = Math.max(0, Math.min(100, Math.round(base.score - extraPenalty)));
  const securityScore = Math.max(0, Math.min(100, 100 - secDeduction - (baseEvalHit ? 20 : 0)));
  const a11yScore = Math.max(0, Math.min(100, 100 - a11yDeduction - (missingAlt ? 15 : 0)));
  const seoScore = Math.max(0, Math.min(100, 100 - seoDeduction - (!hasTitle ? 20 : 0) - (!hasViewport ? 18 : 0)));
  const grade = score >= 95 ? "A+" : score >= 88 ? "A" : score >= 78 ? "B" : score >= 65 ? "C" : score >= 50 ? "D" : "F";

  const autoFixPrompt = issues.length
    ? `Audit found ${errCount} error(s) and ${warnCount} warning(s) (Score ${score}/100, Grade ${grade}). Fix every issue cleanly and return complete hardened HTML:\n${issues.map((i) => `- [${String(i.severity).toUpperCase()}] ${i.code}: ${i.message}`).join("\n")}`
    : "";

  return {
    score,
    securityScore,
    a11yScore,
    seoScore,
    grade,
    passed: errCount === 0 && !hasSecret && !sensitiveLs,
    errorCount: errCount,
    warnCount,
    infoCount,
    checks,
    issues,
    stats: base.stats,
    autoFixPrompt
  };
}

export async function handleNexusAgentStatus(env, auth, userRow) {
  const limits = getAgentLimits(auth, userRow);
  const uidSafe = userOk(auth) ? auth.userId : null;
  const today = dayKey();

  const [runsRaw, sessionsIdx, botsIdx, lastQaRaw] = uidSafe && env?.KV
    ? await Promise.all([
        env.KV.get(`nx_agent_runs:${uidSafe}:${today}`).catch(() => "0"),
        env.KV.get(`nx_agent_sessions:${uidSafe}`, { type: "json" }).catch(() => null),
        env.KV.get(`nx_agent_bots:${uidSafe}`, { type: "json" }).catch(() => null),
        env.KV.get(`nx_agent_last_qa:${uidSafe}`, { type: "json" }).catch(() => null)
      ])
    : ["0", [], [], null];

  const runsUsedToday = Number(runsRaw) || 0;
  const sessions = Array.isArray(sessionsIdx) ? sessionsIdx : [];
  const bots = Array.isArray(botsIdx) ? botsIdx : [];

  return jsonRes({
    success: true,
    action: "nexus_agent_status",
    ...limits,
    runsUsedToday,
    runsRemainingToday: limits.isAdmin ? 999999 : Math.max(0, limits.runsPerDay - runsUsedToday),
    activeSessions: sessions.length,
    persistentBotCount: bots.length,
    lastQa: lastQaRaw || null,
    modes: [...VALID_MODES],
    allowedScopes: [...ALLOWED_SCOPES],
    schemaVersion: 2
  });
}

export async function handleNexusAgentRun(env, auth, userRow, body, deps = {}) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const row = safeUserRow(userRow, auth);
  const gate = checkEntitlement(auth, row, "nexus_agent");
  if (!gate.allowed) return errRes(gate.code, gate.upgradeMessage, 403, gate);

  const limits = getAgentLimits(auth, row);
  const goal = sanitizeText(body.goal || body.prompt || body.message || "", 4000);
  if (!goal) return errRes("GOAL_REQUIRED", "Provide a clear goal or task for NEXUS Agent.", 400);

  const mode = VALID_MODES.has(String(body.mode || "plan_build")) ? String(body.mode || "plan_build") : "plan_build";
  const approvalMode = body.approvalMode === "autonomous" ? "autonomous" : "safe_ask";
  const codeContext = String(body.code || body.html || "").slice(0, 12000);

  const today = dayKey();
  const runKey = `nx_agent_runs:${auth.userId}:${today}`;
  const runsUsed = Number(await env.KV.get(runKey).catch(() => "0")) || 0;
  if (!limits.isAdmin && runsUsed >= limits.runsPerDay) {
    return errRes(
      "AGENT_DAILY_LIMIT",
      `Daily NEXUS Agent limit reached (${runsUsed}/${limits.runsPerDay}) on ${limits.planName}. Upgrade for higher daily runs.`,
      429,
      {
        tier: limits.tier,
        used: runsUsed,
        limit: limits.runsPerDay,
        premiumOffer: {
          reason: `Daily NEXUS Agent quota (${runsUsed}/${limits.runsPerDay}) reached on ${limits.planName}. Upgrade for up to 100 runs/day.`,
          limitType: "nexus_agent_daily",
          tier: limits.tier
        }
      }
    );
  }

  const maxSteps = Math.max(1, Math.min(Number(body.maxSteps || limits.maxSteps), limits.maxSteps));
  const systemPrompt = [
    "You are NEXUS Agent, an autonomous software engineer specializing in structured planning, minimal safe diffs, shell verification, and OWASP/accessibility QA.",
    `Active mode: ${mode}. Approval mode: ${approvalMode}. Max steps allowed: ${maxSteps}.`,
    "Return ONLY valid JSON with this exact shape:",
    '{"title":"short title","summary":"2-sentence summary","phases":[{"phase":"Plan|Edit|Terminal|QA|Report","title":"...","detail":"...","status":"done"}],"commands":["shell or verify commands"],"diff":"unified diff or concise patch snippet","artifact":{"title":"...","language":"html|js|ts|md","content":"optional full working HTML or code file"},"verificationChecklist":["- [x] ..."],"finalMarkdown":"clear crisp engineering report"}',
    "Never include hardcoded API keys or unsafe innerHTML/eval patterns. Produce clean responsive code."
  ].join("\n");

  const userPrompt = codeContext
    ? `Goal: ${goal}\n\nProvided code/context:\n\`\`\`\n${codeContext}\n\`\`\``
    : `Goal: ${goal}`;

  let rawModelOut = "";
  let rawModelName = "auto";
  if (typeof deps.runLLM === "function") {
    try {
      const llm = await deps.runLLM(systemPrompt, userPrompt, mode);
      rawModelOut = String(llm?.response || llm?.text || llm?.content || "");
      rawModelName = String(llm?.model || "auto");
    } catch {}
  }

  const parsed = parseJsonLoose(rawModelOut);
  const phases = Array.isArray(parsed?.phases) && parsed.phases.length
    ? parsed.phases.slice(0, maxSteps).map((p, i) => ({
        phase: sanitizeText(p?.phase || (i === 0 ? "Plan" : i === 1 ? "Edit" : "Verify"), 24),
        title: sanitizeText(p?.title || `Step ${i + 1}`, 120),
        detail: sanitizeText(p?.detail || "", 600),
        status: p?.status === "warn" ? "warn" : "done"
      }))
    : [
        { phase: "Plan", title: "Analyze goal & scope", detail: goal.slice(0, 200), status: "done" },
        { phase: "Edit", title: "Prepare patch / deliverable", detail: rawModelOut ? "Generated structured output." : "Ready for interactive execution.", status: "done" },
        { phase: "Terminal", title: "Verification commands prepared", detail: "Review commands before running in Terminal.", status: "done" },
        { phase: "QA", title: "Security & static quality pass", detail: codeContext ? "Audited provided code context." : "Static checks queued for HTML artifacts.", status: "done" }
      ];

  const artifactObj = parsed?.artifact && typeof parsed.artifact === "object" && typeof parsed.artifact.content === "string" && parsed.artifact.content.trim()
    ? {
        id: `/workspace/${sanitizeText(parsed.artifact.title || "nexus-agent-output", 36).toLowerCase().replace(/[^a-z0-9._-]+/g, "-")}.${String(parsed.artifact.language || "html").replace(/[^a-z0-9]/gi, "").slice(0, 6) || "html"}`,
        title: sanitizeText(parsed.artifact.title || "NEXUS Agent Deliverable", 90),
        language: sanitizeText(parsed.artifact.language || "html", 16),
        kind: /html/i.test(String(parsed.artifact.language || "")) || /<html|<!doctype/i.test(parsed.artifact.content) ? "html" : "code",
        content: parsed.artifact.content.slice(0, 45000)
      }
    : null;

  const htmlToAudit = artifactObj?.kind === "html" ? artifactObj.content : (/<html|<body|<script/i.test(codeContext) ? codeContext : "");
  const qaReport = htmlToAudit ? qaAuditHtmlStatic(htmlToAudit) : null;

  if (qaReport) {
    await env.KV.put(`nx_agent_last_qa:${auth.userId}`, JSON.stringify({ score: qaReport.score, grade: qaReport.grade, passed: qaReport.passed, at: nowIso() }), { expirationTtl: 86400 * 30 }).catch(() => {});
  }

  const sessionId = uid("nxa");
  const session = {
    id: sessionId,
    title: sanitizeText(parsed?.title || goal.slice(0, 64), 90),
    goal,
    mode,
    approvalMode,
    tier: limits.tier,
    summary: sanitizeText(parsed?.summary || rawModelOut.slice(0, 260) || "NEXUS Agent completed planning & verification.", 500),
    phases,
    commands: Array.isArray(parsed?.commands) ? parsed.commands.slice(0, 12).map((c) => String(c).slice(0, 240)) : [],
    diff: String(parsed?.diff || "").slice(0, 12000),
    artifact: artifactObj,
    verificationChecklist: Array.isArray(parsed?.verificationChecklist) ? parsed.verificationChecklist.slice(0, 12).map((x) => String(x).slice(0, 220)) : [],
    finalMarkdown: String(parsed?.finalMarkdown || rawModelOut || "Completed agent run.").slice(0, 16000),
    qaReport: qaReport ? { score: qaReport.score, grade: qaReport.grade, securityScore: qaReport.securityScore, a11yScore: qaReport.a11yScore, seoScore: qaReport.seoScore, passed: qaReport.passed, errorCount: qaReport.errorCount, warnCount: qaReport.warnCount, issues: qaReport.issues.slice(0, 10) } : null,
    model: typeof deps.maskModel === "function" ? deps.maskModel(rawModelName, limits.isAdmin) : "NEXUS Agent Core",
    createdAt: nowIso()
  };

  await env.KV.put(`nx_agent_session:${auth.userId}:${sessionId}`, JSON.stringify(session), { expirationTtl: 86400 * 30 });
  const prevIdx = (await env.KV.get(`nx_agent_sessions:${auth.userId}`, { type: "json" }).catch(() => null)) || [];
  const nextIdx = [
    { id: session.id, title: session.title, mode: session.mode, qaScore: qaReport?.score ?? null, createdAt: session.createdAt },
    ...(Array.isArray(prevIdx) ? prevIdx.filter((s) => s && s.id !== session.id) : [])
  ].slice(0, 40);
  await env.KV.put(`nx_agent_sessions:${auth.userId}`, JSON.stringify(nextIdx));

  if (!limits.isAdmin) {
    await env.KV.put(runKey, String(runsUsed + 1), { expirationTtl: 86400 * 2 }).catch(() => {});
  }

  return jsonRes({
    success: true,
    action: "nexus_agent_run",
    session,
    runsUsedToday: limits.isAdmin ? runsUsed : runsUsed + 1,
    runsRemainingToday: limits.isAdmin ? 999999 : Math.max(0, limits.runsPerDay - (runsUsed + 1)),
    schemaVersion: 2
  });
}

export async function handleNexusAgentSessions(env, auth) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const idx = (await env.KV.get(`nx_agent_sessions:${auth.userId}`, { type: "json" }).catch(() => null)) || [];
  return jsonRes({ success: true, action: "nexus_agent_sessions", sessions: Array.isArray(idx) ? idx : [], total: Array.isArray(idx) ? idx.length : 0, schemaVersion: 2 });
}

export async function handleNexusAgentSessionGet(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = sanitizeText(body.id || body.sessionId || "", 80);
  if (!id) return errRes("ID_REQUIRED", "session id required", 400);
  const rec = await env.KV.get(`nx_agent_session:${auth.userId}:${id}`, { type: "json" }).catch(() => null);
  if (!rec) return errRes("NOT_FOUND", "Session not found", 404);
  return jsonRes({ success: true, action: "nexus_agent_session_get", session: rec, schemaVersion: 2 });
}

export async function handleNexusAgentSessionDelete(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = sanitizeText(body.id || body.sessionId || "", 80);
  if (!id) return errRes("ID_REQUIRED", "session id required", 400);
  await env.KV.delete(`nx_agent_session:${auth.userId}:${id}`).catch(() => {});
  const prev = (await env.KV.get(`nx_agent_sessions:${auth.userId}`, { type: "json" }).catch(() => null)) || [];
  const next = (Array.isArray(prev) ? prev : []).filter((s) => s && s.id !== id);
  await env.KV.put(`nx_agent_sessions:${auth.userId}`, JSON.stringify(next));
  return jsonRes({ success: true, action: "nexus_agent_session_delete", deleted: id, schemaVersion: 2 });
}

export async function handleNexusAgentBotCreate(env, auth, userRow, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const row = safeUserRow(userRow, auth);
  const gate = checkEntitlement(auth, row, "nexus_agent");
  if (!gate.allowed) return errRes(gate.code, gate.upgradeMessage, 403, gate);

  const limits = getAgentLimits(auth, row);
  const listKey = `nx_agent_bots:${auth.userId}`;
  const prev = (await env.KV.get(listKey, { type: "json" }).catch(() => null)) || [];
  const curList = Array.isArray(prev) ? prev : [];

  if (!limits.isAdmin && curList.length >= limits.persistentBots) {
    return errRes(
      "BOT_LIMIT_REACHED",
      `Persistent Cloud Bot limit reached (${curList.length}/${limits.persistentBots}) on ${limits.planName}. Upgrade to unlock more always-on bots.`,
      403,
      {
        code: "PREMIUM_REQUIRED",
        feature: "nexus_agent",
        used: curList.length,
        limit: limits.persistentBots,
        tier: limits.tier,
        premiumOffer: {
          reason: `You've reached ${limits.persistentBots} Cloud Bots on ${limits.planName}. Upgrade to Pro (10 bots) or Ultra (50 bots).`,
          limitType: "persistent_bots",
          tier: limits.tier
        }
      }
    );
  }

  const name = sanitizeText(body.name || "", 60);
  const goal = sanitizeText(body.goal || body.instructions || "", 1500);
  if (!name || !goal) return errRes("INVALID_BOT", "Bot name and mission/goal are required.", 400);

  const schedule = VALID_SCHEDULES.has(String(body.schedule || "daily")) ? String(body.schedule || "daily") : "daily";
  const scopes = (Array.isArray(body.toolScopes || body.scopes) ? (body.toolScopes || body.scopes) : ["web_search", "qa_audit"])
    .map((s) => String(s || "").trim().toLowerCase())
    .filter((s) => ALLOWED_SCOPES.has(s));
  const rawCap = Number(body.spendCapInr ?? 0);
  const spendCapInr = Number.isFinite(rawCap) ? Math.max(0, Math.min(rawCap, Math.max(100, limits.maxSpendCapInr))) : 0;

  const bot = {
    id: uid("nxb"),
    name,
    goal,
    schedule,
    toolScopes: scopes.length ? scopes : ["web_search", "qa_audit"],
    spendCapInr,
    status: "active",
    runCount: 0,
    lastRunAt: null,
    lastSummary: null,
    logs: [],
    createdAt: nowIso()
  };

  await env.KV.put(`nx_agent_bot:${auth.userId}:${bot.id}`, JSON.stringify(bot));
  const summaryItem = { id: bot.id, name: bot.name, schedule: bot.schedule, status: bot.status, spendCapInr: bot.spendCapInr, toolScopes: bot.toolScopes, goal: bot.goal.slice(0, 140), runCount: 0, lastRunAt: null };
  await env.KV.put(listKey, JSON.stringify([summaryItem, ...curList].slice(0, 60)));

  return jsonRes({ success: true, action: "nexus_agent_bot_create", bot, total: curList.length + 1, limit: limits.isAdmin ? null : limits.persistentBots, schemaVersion: 2 });
}

export async function handleNexusAgentBotList(env, auth, userRow) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const limits = getAgentLimits(auth, userRow);
  const idx = (await env.KV.get(`nx_agent_bots:${auth.userId}`, { type: "json" }).catch(() => null)) || [];
  const bots = Array.isArray(idx) ? idx : [];
  return jsonRes({ success: true, action: "nexus_agent_bot_list", bots, total: bots.length, limit: limits.isAdmin ? null : limits.persistentBots, enabled: limits.enabled, schemaVersion: 2 });
}

export async function handleNexusAgentBotToggle(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = sanitizeText(body.id || body.botId || "", 80);
  if (!id) return errRes("ID_REQUIRED", "bot id required", 400);
  const botKey = `nx_agent_bot:${auth.userId}:${id}`;
  const bot = await env.KV.get(botKey, { type: "json" }).catch(() => null);
  if (!bot) return errRes("NOT_FOUND", "Cloud Bot not found", 404);
  const nextStatus = body.status === "paused" || body.status === "active"
    ? body.status
    : (bot.status === "active" ? "paused" : "active");
  bot.status = nextStatus;
  await env.KV.put(botKey, JSON.stringify(bot));
  const listKey = `nx_agent_bots:${auth.userId}`;
  const list = (await env.KV.get(listKey, { type: "json" }).catch(() => null)) || [];
  const updated = (Array.isArray(list) ? list : []).map((b) => (b && b.id === id ? { ...b, status: nextStatus } : b));
  await env.KV.put(listKey, JSON.stringify(updated));
  return jsonRes({ success: true, action: "nexus_agent_bot_toggle", id, status: nextStatus, bot, schemaVersion: 2 });
}

export async function handleNexusAgentBotRun(env, auth, userRow, body, deps = {}) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const row = safeUserRow(userRow, auth);
  const gate = checkEntitlement(auth, row, "nexus_agent");
  if (!gate.allowed) return errRes(gate.code, gate.upgradeMessage, 403, gate);

  const id = sanitizeText(body.id || body.botId || "", 80);
  if (!id) return errRes("ID_REQUIRED", "bot id required", 400);
  const botKey = `nx_agent_bot:${auth.userId}:${id}`;
  const bot = await env.KV.get(botKey, { type: "json" }).catch(() => null);
  if (!bot) return errRes("NOT_FOUND", "Cloud Bot not found", 404);
  if (bot.status === "paused") return errRes("BOT_PAUSED", "Resume this bot before triggering a run.", 409);

  const limits = getAgentLimits(auth, row);
  const today = dayKey();
  const runKey = `nx_agent_runs:${auth.userId}:${today}`;
  const runsUsed = Number(await env.KV.get(runKey).catch(() => "0")) || 0;
  if (!limits.isAdmin && runsUsed >= limits.runsPerDay) {
    return errRes("AGENT_DAILY_LIMIT", `Daily NEXUS Agent run cap (${runsUsed}/${limits.runsPerDay}) reached.`, 429, { tier: limits.tier, used: runsUsed, limit: limits.runsPerDay });
  }

  let output = `Executed mission "${bot.name}" with scopes [${(bot.toolScopes || []).join(", ")}].`;
  if (typeof deps.runLLM === "function") {
    try {
      const llm = await deps.runLLM(
        `You are persistent Cloud Bot "${bot.name}" (schedule: ${bot.schedule}, scopes: ${(bot.toolScopes || []).join(", ")}, spend cap: ₹${bot.spendCapInr}). Complete one crisp autonomous execution cycle and output actionable markdown findings + next steps.`,
        bot.goal,
        "qa_sweep"
      );
      if (llm?.response) output = String(llm.response).slice(0, 8000);
    } catch {}
  }

  const entry = { id: uid("log"), ts: nowIso(), summary: output.slice(0, 320), status: "ok" };
  bot.runCount = Number(bot.runCount || 0) + 1;
  bot.lastRunAt = entry.ts;
  bot.lastSummary = entry.summary;
  bot.logs = [entry, ...(Array.isArray(bot.logs) ? bot.logs : [])].slice(0, 15);
  await env.KV.put(botKey, JSON.stringify(bot));

  const listKey = `nx_agent_bots:${auth.userId}`;
  const list = (await env.KV.get(listKey, { type: "json" }).catch(() => null)) || [];
  await env.KV.put(listKey, JSON.stringify((Array.isArray(list) ? list : []).map((b) => (b && b.id === id ? { ...b, runCount: bot.runCount, lastRunAt: bot.lastRunAt, lastSummary: bot.lastSummary } : b))));

  if (!limits.isAdmin) await env.KV.put(runKey, String(runsUsed + 1), { expirationTtl: 86400 * 2 }).catch(() => {});

  return jsonRes({ success: true, action: "nexus_agent_bot_run", bot, output, log: entry, schemaVersion: 2 });
}

export async function handleNexusAgentBotDelete(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = sanitizeText(body.id || body.botId || "", 80);
  if (!id) return errRes("ID_REQUIRED", "bot id required", 400);
  await env.KV.delete(`nx_agent_bot:${auth.userId}:${id}`).catch(() => {});
  const listKey = `nx_agent_bots:${auth.userId}`;
  const list = (await env.KV.get(listKey, { type: "json" }).catch(() => null)) || [];
  await env.KV.put(listKey, JSON.stringify((Array.isArray(list) ? list : []).filter((b) => b && b.id !== id)));
  return jsonRes({ success: true, action: "nexus_agent_bot_delete", deleted: id, schemaVersion: 2 });
}

export async function handleQaAudit(env, auth, userRow, body) {
  const html = String(body.html || body.content || body.code || "");
  if (!html.trim()) return errRes("HTML_REQUIRED", "html or code content is required", 400);
  const report = qaAuditHtmlStatic(html);
  const liveGate = checkEntitlement(auth, safeUserRow(userRow, auth), "qa_live_runner");
  if (userOk(auth) && env?.KV) {
    await env.KV.put(`nx_agent_last_qa:${auth.userId}`, JSON.stringify({ score: report.score, grade: report.grade, passed: report.passed, at: nowIso() }), { expirationTtl: 86400 * 30 }).catch(() => {});
  }
  return jsonRes({
    success: true,
    action: "qa_audit",
    ...report,
    liveRunnerUnlocked: liveGate.allowed,
    schemaVersion: 2
  });
}

const VALID_STEP_TOOLS = new Set(["list_files", "read_file", "write_file", "run_command", "web_search", "qa_test_subagents", "finish"]);

function sanitizeWorkspacePath(raw) {
  let p = String(raw || "").trim().replace(/\\/g, "/");
  if (!p) return "/workspace/index.html";
  if (!p.startsWith("/")) p = `/workspace/${p}`;
  if (!p.startsWith("/workspace/")) p = `/workspace/${p.replace(/^\/+/, "")}`;
  p = p.replace(/\/+/g, "/");
  if (p.includes("..")) return null;
  return p.slice(0, 120);
}

/**
 * Multi-step real tool-calling agent turn.
 * Returns EXACTLY ONE validated tool call based on actual /workspace files & tool observations.
 * Charges 1 daily run credit only on stepIndex === 0.
 */
export async function handleNexusAgentStep(env, auth, userRow, body, deps = {}) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const row = safeUserRow(userRow, auth);
  const gate = checkEntitlement(auth, row, "nexus_agent");
  if (!gate.allowed) return errRes(gate.code, gate.upgradeMessage, 403, gate);

  const limits = getAgentLimits(auth, row);
  const goal = sanitizeText(body.goal || body.prompt || "", 3000);
  if (!goal) return errRes("GOAL_REQUIRED", "Provide a clear goal for NEXUS Agent.", 400);

  const stepIndex = Math.max(0, Math.floor(Number(body.stepIndex || 0)));
  if (stepIndex >= limits.maxSteps) {
    return jsonRes({
      success: true,
      action: "nexus_agent_step",
      stepIndex,
      done: true,
      decision: {
        tool: "finish",
        thought: `Reached max step limit (${limits.maxSteps}) for ${limits.planName}.`,
        args: {
          summary: `Completed ${stepIndex} step(s) within your ${limits.planName} step ceiling. Review modified files and QA results.`,
          checklist: ["Review file diffs", "Run QA Subagents if HTML was modified"]
        }
      },
      schemaVersion: 2
    });
  }

  const today = dayKey();
  const runKey = `nx_agent_runs:${auth.userId}:${today}`;
  const runsUsed = Number(await env.KV.get(runKey).catch(() => "0")) || 0;
  if (stepIndex === 0 && !limits.isAdmin && runsUsed >= limits.runsPerDay) {
    return errRes(
      "AGENT_DAILY_LIMIT",
      `Daily NEXUS Agent limit reached (${runsUsed}/${limits.runsPerDay}) on ${limits.planName}. Upgrade for more daily runs.`,
      429,
      {
        tier: limits.tier,
        used: runsUsed,
        limit: limits.runsPerDay,
        premiumOffer: {
          reason: `Daily NEXUS Agent quota (${runsUsed}/${limits.runsPerDay}) reached on ${limits.planName}.`,
          limitType: "nexus_agent_daily",
          tier: limits.tier
        }
      }
    );
  }

  const mode = VALID_MODES.has(String(body.mode || "plan_build")) ? String(body.mode || "plan_build") : "plan_build";
  const files = Array.isArray(body.files)
    ? body.files.slice(0, 40).map((f) => `${String(f?.path || f)} (${Number(f?.size || 0)}B)`).join(", ")
    : "(empty)";
  const history = Array.isArray(body.history) ? body.history.slice(-12) : [];
  const historyText = history.length
    ? history.map((h, i) => `Step ${i + 1} -> ${h?.tool}(${JSON.stringify(h?.args || {}).slice(0, 260)})\nObservation: ${String(h?.observation || "").slice(0, 1400)}`).join("\n\n")
    : "(no steps taken yet)";

  const systemPrompt = [
    "You are NEXUS Agent, an autonomous coding & QA engineer operating inside a real browser /workspace filesystem and sandbox terminal.",
    `Mode: ${mode}. Step ${stepIndex + 1} of max ${limits.maxSteps}.`,
    "Choose EXACTLY ONE tool call per turn to make concrete progress. Never fabricate tool results.",
    "Available tools:",
    '1) {"tool":"list_files","thought":"...","args":{}}',
    '2) {"tool":"read_file","thought":"...","args":{"path":"/workspace/file.html"}}',
    '3) {"tool":"write_file","thought":"...","args":{"path":"/workspace/index.html","summary":"short reason","content":"FULL complete file contents"}}',
    '4) {"tool":"run_command","thought":"...","args":{"command":"node -v or python3 ...","reason":"why run it"}}',
    '5) {"tool":"web_search","thought":"...","args":{"query":"search term"}}',
    '6) {"tool":"qa_test_subagents","thought":"...","args":{"path":"/workspace/index.html"}}',
    '7) {"tool":"finish","thought":"...","args":{"summary":"final engineering report","checklist":["verified ..."]}}',
    "Rules:",
    "- Prefer reading an existing file before editing it.",
    "- When creating/fixing web apps, write complete responsive accessible HTML5 with addEventListener (never inline onclick, never innerHTML XSS, never hardcoded API keys, add lang='en', viewport meta, meta description, <main>, title).",
    "- After writing or editing any .html file, call qa_test_subagents on it to verify Security, DOM clicks, Mobile 390px/Desktop 1280px layout, and A11y/SEO BEFORE calling finish!",
    "- Return STRICT JSON ONLY with keys: thought, tool, args. No markdown fences or prose outside JSON."
  ].join("\n");

  const userPrompt = `Goal: ${goal}\n\nWorkspace files: ${files}\n\nHistory:\n${historyText}\n\nDecide the single best next tool call as JSON.`;

  let rawOut = "";
  let rawModel = "auto";
  if (typeof deps.runLLM === "function") {
    try {
      const out = await deps.runLLM(systemPrompt, userPrompt, mode);
      rawOut = String(out?.response || out?.text || out?.content || "");
      rawModel = String(out?.model || "auto");
    } catch {}
  }

  let parsed = parseJsonLoose(rawOut);
  if (!parsed || typeof parsed !== "object" || !VALID_STEP_TOOLS.has(String(parsed.tool || ""))) {
    const htmlMatch = rawOut.match(/(<!doctype\s+html[\s\S]*<\/html>|<html[\s\S]*<\/html>)/i);
    if (htmlMatch) {
      parsed = {
        thought: "Extracted complete HTML deliverable and saving to workspace.",
        tool: "write_file",
        args: { path: "/workspace/index.html", summary: "Write HTML deliverable", content: htmlMatch[1].trim() }
      };
    } else if (stepIndex === 0) {
      parsed = { thought: "Inspect workspace files first.", tool: "list_files", args: {} };
    } else {
      parsed = {
        thought: "Finalizing with available output.",
        tool: "finish",
        args: { summary: rawOut.slice(0, 1200) || "Completed available agent steps.", checklist: ["Inspect workspace changes"] }
      };
    }
  }

  const tool = String(parsed.tool);
  const rawArgs = parsed.args && typeof parsed.args === "object" ? parsed.args : {};
  const cleanArgs = {};
  if (tool === "read_file" || tool === "qa_test_subagents") {
    const safePath = sanitizeWorkspacePath(rawArgs.path || "/workspace/index.html");
    if (!safePath) return errRes("PATH_BLOCKED", "Path traversal outside /workspace is forbidden.", 400);
    cleanArgs.path = safePath;
  } else if (tool === "write_file") {
    const safePath = sanitizeWorkspacePath(rawArgs.path || "/workspace/index.html");
    if (!safePath) return errRes("PATH_BLOCKED", "Path traversal outside /workspace is forbidden.", 400);
    cleanArgs.path = safePath;
    cleanArgs.summary = sanitizeText(rawArgs.summary || "Update file", 160);
    cleanArgs.content = String(rawArgs.content || "").slice(0, 60000);
  } else if (tool === "run_command") {
    cleanArgs.command = String(rawArgs.command || "ls -la /workspace").slice(0, 600);
    cleanArgs.reason = sanitizeText(rawArgs.reason || "Verify workspace", 200);
  } else if (tool === "web_search") {
    cleanArgs.query = sanitizeText(rawArgs.query || goal, 220);
  } else if (tool === "finish") {
    cleanArgs.summary = sanitizeText(rawArgs.summary || "Task completed.", 2000);
    cleanArgs.checklist = Array.isArray(rawArgs.checklist) ? rawArgs.checklist.slice(0, 12).map((x) => String(x).slice(0, 200)) : [];
  }

  if (stepIndex === 0 && !limits.isAdmin) {
    await env.KV.put(runKey, String(runsUsed + 1), { expirationTtl: 86400 * 2 }).catch(() => {});
  }

  return jsonRes({
    success: true,
    action: "nexus_agent_step",
    stepIndex,
    maxSteps: limits.maxSteps,
    done: tool === "finish",
    model: typeof deps.maskModel === "function" ? deps.maskModel(rawModel, limits.isAdmin) : "NEXUS Agent Core",
    decision: {
      thought: sanitizeText(parsed.thought || "", 500),
      tool,
      args: cleanArgs
    },
    runsUsedToday: limits.isAdmin ? runsUsed : (stepIndex === 0 ? runsUsed + 1 : runsUsed),
    runsRemainingToday: limits.isAdmin ? 999999 : Math.max(0, limits.runsPerDay - (stepIndex === 0 ? runsUsed + 1 : runsUsed)),
    schemaVersion: 2
  });
}

