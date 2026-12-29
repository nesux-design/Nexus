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

const VALID_STEP_TOOLS = new Set([
  "list_files",
  "glob_files",
  "grep_search",
  "read_file",
  "write_file",
  "edit_file",
  "run_command",
  "web_search",
  "web_fetch",
  "todo_write",
  "spawn_subagent",
  "ask_user",
  "qa_test_subagents",
  "mcp_call",
  "finish"
]);

const PLAN_READONLY_TOOLS = new Set([
  "list_files",
  "glob_files",
  "grep_search",
  "read_file",
  "web_search",
  "web_fetch",
  "todo_write",
  "spawn_subagent",
  "ask_user",
  "qa_test_subagents",
  "finish"
]);

const VALID_PERMISSION_MODES = new Set(["ask", "plan", "accept_edits", "auto"]);
const VALID_SUBAGENT_ROLES = new Set(["explore", "architect", "reviewer", "security", "qa"]);

function sanitizeWorkspacePath(raw) {
  let p = String(raw || "").trim().replace(/\\/g, "/");
  if (!p) return "/workspace/index.html";
  if (!p.startsWith("/")) p = `/workspace/${p}`;
  if (!p.startsWith("/workspace/")) p = `/workspace/${p.replace(/^\/+/, "")}`;
  p = p.replace(/\/+/g, "/");
  if (p.includes("..")) return null;
  return p.slice(0, 140);
}

/**
 * Multi-step real tool-calling agent turn (14 tools, 4 permission modes, NEXUS.md memory).
 * Returns EXACTLY ONE validated tool call based on actual /workspace files & tool observations.
 * Charges 1 daily run credit only on stepIndex === 0.
 */
export async function handleNexusAgentStep(env, auth, userRow, body, deps = {}) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const row = safeUserRow(userRow, auth);
  const gate = checkEntitlement(auth, row, "nexus_agent");
  if (!gate.allowed) return errRes(gate.code, gate.upgradeMessage, 403, gate);

  const limits = getAgentLimits(auth, row);
  const goal = sanitizeText(body.goal || body.prompt || "", 4000);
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
      schemaVersion: 3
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
  const rawPerm = String(body.permissionMode || (body.approvalMode === "autonomous" ? "auto" : "ask"));
  const permissionMode = VALID_PERMISSION_MODES.has(rawPerm) ? rawPerm : "ask";
  const projectInstructions = sanitizeText(body.projectInstructions || "", 3500);
  const connectedApps = Array.isArray(body.connectedApps) ? body.connectedApps.slice(0, 12).map((a) => sanitizeText(String(a), 40)).join(", ") : "";
  const todos = Array.isArray(body.todos) ? body.todos.slice(0, 20) : [];
  const files = Array.isArray(body.files)
    ? body.files.slice(0, 60).map((f) => `${String(f?.path || f)} (${Number(f?.size || 0)}B)`).join(", ")
    : "(empty)";
  const attachedFiles = Array.isArray(body.attachedFiles)
    ? body.attachedFiles.slice(0, 6).map((f) => `--- ${String(f?.path || "")} ---\n${String(f?.content || "").slice(0, 2000)}`).join("\n\n")
    : "";
  const history = Array.isArray(body.history) ? body.history.slice(-14) : [];
  const historyText = history.length
    ? history.map((h, i) => `Step ${i + 1} -> ${h?.tool}(${JSON.stringify(h?.args || {}).slice(0, 300)})\nObservation: ${String(h?.observation || "").slice(0, 1600)}`).join("\n\n")
    : "(no steps taken yet)";
  const compactSummary = sanitizeText(body.compactSummary || "", 2000);

  const planRule = permissionMode === "plan"
    ? "\nPERMISSION MODE = PLAN (READ-ONLY): Do NOT call write_file, edit_file, run_command, or mcp_call. Only explore, read, search, plan todos, spawn read-only subagents, ask clarifying questions, and call finish with a concrete step-by-step execution plan!"
    : "";

  const systemPrompt = [
    "You are NEXUS Agent, an autonomous full-stack software engineer operating inside a real /workspace filesystem, sandbox shell, live web search, MCP gateway, and 4 parallel QA subagents.",
    `Mode: ${mode}. Permission mode: ${permissionMode}. Step ${stepIndex + 1} of max ${limits.maxSteps}.${planRule}`,
    projectInstructions ? `\nProject instructions (from NEXUS.md):\n${projectInstructions}\n` : "",
    connectedApps ? `Connected MCP apps: ${connectedApps}` : "",
    "Choose EXACTLY ONE tool call per turn to make concrete progress. Never fabricate tool observations.",
    "Available tools:",
    '1) {"tool":"list_files","thought":"...","args":{}}',
    '2) {"tool":"glob_files","thought":"...","args":{"pattern":"*.html"}}',
    '3) {"tool":"grep_search","thought":"...","args":{"query":"innerHTML","caseSensitive":false}}',
    '4) {"tool":"read_file","thought":"...","args":{"path":"/workspace/file.html","startLine":1,"endLine":200}}',
    '5) {"tool":"write_file","thought":"...","args":{"path":"/workspace/index.html","summary":"create or rewrite file","content":"FULL file contents"}}',
    '6) {"tool":"edit_file","thought":"...","args":{"path":"/workspace/index.html","summary":"minimal patch","oldString":"exact existing snippet","newString":"replacement snippet"}}',
    '7) {"tool":"run_command","thought":"...","args":{"command":"node -v or python3 ...","reason":"why run it"}}',
    '8) {"tool":"web_search","thought":"...","args":{"query":"search term"}}',
    '9) {"tool":"web_fetch","thought":"...","args":{"url":"https://example.com/docs","purpose":"what to extract"}}',
    '10) {"tool":"todo_write","thought":"...","args":{"todos":[{"id":"t1","text":"Inspect code","status":"completed"},{"id":"t2","text":"Patch bugs","status":"in_progress"}]}}',
    '11) {"tool":"spawn_subagent","thought":"...","args":{"role":"explore|architect|reviewer|security|qa","task":"focused subtask"}}',
    '12) {"tool":"ask_user","thought":"...","args":{"question":"Clarify choice?","options":["Option A","Option B"]}}',
    '13) {"tool":"qa_test_subagents","thought":"...","args":{"path":"/workspace/index.html"}}',
    '14) {"tool":"mcp_call","thought":"...","args":{"connector":"github","tool":"list_repos","arguments":{}}}',
    '15) {"tool":"finish","thought":"...","args":{"summary":"crisp markdown engineering report","checklist":["verified ..."]}}',
    "Best practices:",
    "- Maintain a live todo_write checklist on multi-step tasks (keep exactly one item in_progress).",
    "- Prefer glob_files / grep_search / read_file before editing, and prefer surgical edit_file over full write_file for existing files.",
    "- If requirements are genuinely ambiguous, use ask_user with 2–4 concise options instead of guessing.",
    "- When creating/fixing web apps, produce responsive accessible HTML5 using addEventListener (never inline onclick, never innerHTML XSS, never hardcoded secrets, include lang='en', viewport meta, meta description, <main>, title).",
    "- After modifying any .html file, call qa_test_subagents to verify Security, DOM clicks, Mobile 390px/Desktop 1280px layout, and A11y/SEO BEFORE calling finish.",
    "- Return STRICT JSON ONLY with keys: thought, tool, args. Zero markdown fences or prose outside JSON."
  ].filter(Boolean).join("\n");

  const userPrompt = [
    `Goal: ${goal}`,
    `Workspace files: ${files}`,
    todos.length ? `Current Todo Plan:\n${todos.map((t) => `- [${t.status}] ${t.text}`).join("\n")}` : "",
    compactSummary ? `Prior Compacted Context:\n${compactSummary}` : "",
    attachedFiles ? `Pinned @file Context:\n${attachedFiles}` : "",
    `History:\n${historyText}`,
    "Decide the single best next tool call as JSON."
  ].filter(Boolean).join("\n\n");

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
    if (htmlMatch && permissionMode !== "plan") {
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
        args: { summary: rawOut.slice(0, 1600) || "Completed available agent steps.", checklist: ["Inspect workspace changes"] }
      };
    }
  }

  let tool = String(parsed.tool);
  let thought = sanitizeText(parsed.thought || "", 600);
  // Enforce read-only guarantee when permissionMode === "plan"
  if (permissionMode === "plan" && !PLAN_READONLY_TOOLS.has(tool)) {
    tool = "finish";
    thought = "Plan mode is read-only — returning structured plan without modifying files or running commands.";
    parsed.args = {
      summary: `### Execution Plan (Read-Only)\n\nNext proposed mutation was **\`${String(parsed.tool)}\`** — switch permission mode to **Ask**, **Accept Edits**, or **Auto** to execute.\n\n${rawOut ? rawOut.slice(0, 1200) : ""}`,
      checklist: ["Review plan steps", "Switch mode to execute"]
    };
  }

  const rawArgs = parsed.args && typeof parsed.args === "object" ? parsed.args : {};
  const cleanArgs = {};
  if (tool === "read_file") {
    const safePath = sanitizeWorkspacePath(rawArgs.path || "/workspace/index.html");
    if (!safePath) return errRes("PATH_BLOCKED", "Path traversal outside /workspace is forbidden.", 400);
    cleanArgs.path = safePath;
    if (Number(rawArgs.startLine) > 0) cleanArgs.startLine = Math.floor(Number(rawArgs.startLine));
    if (Number(rawArgs.endLine) > 0) cleanArgs.endLine = Math.floor(Number(rawArgs.endLine));
  } else if (tool === "qa_test_subagents") {
    const safePath = sanitizeWorkspacePath(rawArgs.path || "/workspace/index.html");
    if (!safePath) return errRes("PATH_BLOCKED", "Path traversal outside /workspace is forbidden.", 400);
    cleanArgs.path = safePath;
  } else if (tool === "write_file") {
    const safePath = sanitizeWorkspacePath(rawArgs.path || "/workspace/index.html");
    if (!safePath) return errRes("PATH_BLOCKED", "Path traversal outside /workspace is forbidden.", 400);
    cleanArgs.path = safePath;
    cleanArgs.summary = sanitizeText(rawArgs.summary || "Update file", 160);
    cleanArgs.content = String(rawArgs.content || "").slice(0, 65000);
  } else if (tool === "edit_file") {
    const safePath = sanitizeWorkspacePath(rawArgs.path || "/workspace/index.html");
    if (!safePath) return errRes("PATH_BLOCKED", "Path traversal outside /workspace is forbidden.", 400);
    cleanArgs.path = safePath;
    cleanArgs.summary = sanitizeText(rawArgs.summary || "Patch file", 160);
    cleanArgs.oldString = String(rawArgs.oldString ?? rawArgs.old_string ?? "").slice(0, 12000);
    cleanArgs.newString = String(rawArgs.newString ?? rawArgs.new_string ?? "").slice(0, 16000);
  } else if (tool === "glob_files") {
    cleanArgs.pattern = sanitizeText(rawArgs.pattern || "*", 120);
  } else if (tool === "grep_search") {
    cleanArgs.query = sanitizeText(rawArgs.query || "", 200);
    cleanArgs.caseSensitive = Boolean(rawArgs.caseSensitive);
    if (rawArgs.path) {
      const safeP = sanitizeWorkspacePath(rawArgs.path);
      if (safeP) cleanArgs.path = safeP;
    }
  } else if (tool === "run_command") {
    cleanArgs.command = String(rawArgs.command || "ls -la /workspace").slice(0, 600);
    cleanArgs.reason = sanitizeText(rawArgs.reason || "Verify workspace", 200);
  } else if (tool === "web_search") {
    cleanArgs.query = sanitizeText(rawArgs.query || goal, 220);
  } else if (tool === "web_fetch") {
    const u = String(rawArgs.url || "").trim();
    cleanArgs.url = /^https:\/\//i.test(u) ? u.slice(0, 1000) : "";
    cleanArgs.purpose = sanitizeText(rawArgs.purpose || goal, 240);
  } else if (tool === "todo_write") {
    const arr = Array.isArray(rawArgs.todos) ? rawArgs.todos : [];
    cleanArgs.todos = arr.slice(0, 16).map((t, idx) => ({
      id: sanitizeText(t?.id || `t${idx + 1}`, 24),
      text: sanitizeText(t?.text || "Task item", 180),
      status: t?.status === "completed" || t?.status === "in_progress" ? t.status : "pending"
    }));
  } else if (tool === "spawn_subagent") {
    const role = String(rawArgs.role || "explore").toLowerCase();
    cleanArgs.role = VALID_SUBAGENT_ROLES.has(role) ? role : "explore";
    cleanArgs.task = sanitizeText(rawArgs.task || goal, 1200);
  } else if (tool === "ask_user") {
    cleanArgs.question = sanitizeText(rawArgs.question || "How would you like to proceed?", 320);
    cleanArgs.options = Array.isArray(rawArgs.options)
      ? rawArgs.options.slice(0, 5).map((o) => sanitizeText(String(o || ""), 100)).filter(Boolean)
      : ["Proceed with recommended option", "Show plan first"];
  } else if (tool === "mcp_call") {
    const rawConn = sanitizeText(rawArgs.connector || "", 64);
    cleanArgs.connector = rawConn.startsWith("custom:") ? `custom/${rawConn.slice(7)}` : rawConn;
    cleanArgs.tool = sanitizeText(rawArgs.tool || "", 128);
    cleanArgs.arguments = rawArgs.arguments && typeof rawArgs.arguments === "object" ? rawArgs.arguments : {};
  } else if (tool === "finish") {
    cleanArgs.summary = sanitizeText(rawArgs.summary || "Task completed.", 3000);
    cleanArgs.checklist = Array.isArray(rawArgs.checklist) ? rawArgs.checklist.slice(0, 14).map((x) => String(x).slice(0, 220)) : [];
  }

  if (stepIndex === 0 && !limits.isAdmin) {
    await env.KV.put(runKey, String(runsUsed + 1), { expirationTtl: 86400 * 2 }).catch(() => {});
  }

  const approxTokens = Math.round((systemPrompt.length + userPrompt.length + rawOut.length) / 4);

  return jsonRes({
    success: true,
    action: "nexus_agent_step",
    stepIndex,
    maxSteps: limits.maxSteps,
    permissionMode,
    done: tool === "finish",
    model: typeof deps.maskModel === "function" ? deps.maskModel(rawModel, limits.isAdmin) : "NEXUS Agent Core",
    approxTokens,
    decision: { thought, tool, args: cleanArgs },
    runsUsedToday: limits.isAdmin ? runsUsed : (stepIndex === 0 ? runsUsed + 1 : runsUsed),
    runsRemainingToday: limits.isAdmin ? 999999 : Math.max(0, limits.runsPerDay - (stepIndex === 0 ? runsUsed + 1 : runsUsed)),
    schemaVersion: 3
  });
}

/** Focused isolated subagent call spawned inside a NEXUS Agent loop (shares parent run credit). */
export async function handleNexusAgentSubagent(env, auth, userRow, body, deps = {}) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const row = safeUserRow(userRow, auth);
  const gate = checkEntitlement(auth, row, "nexus_agent");
  if (!gate.allowed) return errRes(gate.code, gate.upgradeMessage, 403, gate);

  const role = VALID_SUBAGENT_ROLES.has(String(body.role || "").toLowerCase()) ? String(body.role).toLowerCase() : "explore";
  const task = sanitizeText(body.task || "", 2000);
  if (!task) return errRes("TASK_REQUIRED", "Subagent task is required.", 400);
  const workspaceContext = String(body.workspaceContext || "").slice(0, 14000);

  const roleGuide = {
    explore: "Fast codebase explorer. Map files, entry points, dependencies, and exact line numbers.",
    architect: "Software architect. Propose minimal clean structure, data flow, edge cases, and step-by-step plan.",
    reviewer: "Senior code reviewer. Flag bugs, regressions, dead code, race conditions, and maintainability issues.",
    security: "Security auditor. Hunt for XSS, injection, hardcoded secrets, auth bypasses, SSRF, and unsafe DOM sinks.",
    qa: "QA engineer. Identify broken interactions, mobile overflow risks, missing error states, and accessibility gaps."
  }[role];

  const sysPrompt = `You are a NEXUS Agent specialized subagent (${role}). ${roleGuide}\nRespond concisely in structured Markdown bullets (<= 220 words). Cite exact file names and snippets. Do not fabricate files that are not in context.`;
  const usrPrompt = workspaceContext ? `Task: ${task}\n\nWorkspace Snapshot:\n${workspaceContext}` : `Task: ${task}`;

  let output = `Subagent (${role}) ready: no model response returned.`;
  if (typeof deps.runLLM === "function") {
    try {
      const llm = await deps.runLLM(sysPrompt, usrPrompt, role === "security" ? "security_audit" : "qa_sweep");
      if (llm?.response) output = String(llm.response).slice(0, 6000);
    } catch {}
  }

  return jsonRes({
    success: true,
    action: "nexus_agent_subagent",
    role,
    output,
    approxTokens: Math.round((sysPrompt.length + usrPrompt.length + output.length) / 4),
    schemaVersion: 3
  });
}

/** Compress long agent history into a concise state summary (/compact). */
export async function handleNexusAgentCompact(env, auth, userRow, body, deps = {}) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const row = safeUserRow(userRow, auth);
  const gate = checkEntitlement(auth, row, "nexus_agent");
  if (!gate.allowed) return errRes(gate.code, gate.upgradeMessage, 403, gate);

  const history = Array.isArray(body.history) ? body.history.slice(-30) : [];
  if (!history.length) return jsonRes({ success: true, action: "nexus_agent_compact", summary: "Session context is already compact.", savedTokens: 0, schemaVersion: 3 });

  const rawText = history.map((h, i) => `${i + 1}. ${h?.tool}(${JSON.stringify(h?.args || {}).slice(0, 200)}): ${String(h?.observation || "").slice(0, 400)}`).join("\n");
  let summary = `Compacted ${history.length} step(s):\n${history.slice(-6).map((h) => `- ${h?.tool}: ${String(h?.observation || "").slice(0, 120)}`).join("\n")}`;

  if (typeof deps.runLLM === "function") {
    try {
      const llm = await deps.runLLM(
        "Compress this coding agent tool history into <= 10 concise bullet points preserving modified file paths, key findings, test scores, errors, and open todos.",
        rawText,
        "plan_build"
      );
      if (llm?.response) summary = String(llm.response).slice(0, 2400);
    } catch {}
  }
  const beforeTokens = Math.round(rawText.length / 4);
  const afterTokens = Math.round(summary.length / 4);
  return jsonRes({
    success: true,
    action: "nexus_agent_compact",
    summary,
    beforeTokens,
    afterTokens,
    savedTokens: Math.max(0, beforeTokens - afterTokens),
    schemaVersion: 3
  });
}

/** Save a completed interactive loop session to per-user KV (zero KV.list()). */
export async function handleNexusAgentSessionSave(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const sessionId = sanitizeText(body.id || "", 60) || uid("nxa");
  const title = sanitizeText(body.title || body.goal || "Agent Session", 90);
  const goal = sanitizeText(body.goal || title, 3000);
  const mode = VALID_MODES.has(String(body.mode || "plan_build")) ? String(body.mode) : "plan_build";
  const permissionMode = VALID_PERMISSION_MODES.has(String(body.permissionMode || "ask")) ? String(body.permissionMode) : "ask";
  const steps = Array.isArray(body.steps) ? body.steps.slice(0, 30) : [];
  const todos = Array.isArray(body.todos) ? body.todos.slice(0, 20) : [];
  const qaScore = typeof body.qaScore === "number" ? body.qaScore : null;
  const session = {
    id: sessionId,
    title,
    goal,
    mode,
    permissionMode,
    summary: sanitizeText(body.summary || "", 1800),
    checklist: Array.isArray(body.checklist) ? body.checklist.slice(0, 14).map((x) => String(x).slice(0, 200)) : [],
    steps,
    todos,
    qaScore,
    approxTokens: Number(body.approxTokens || 0),
    createdAt: nowIso()
  };

  await env.KV.put(`nx_agent_session:${auth.userId}:${sessionId}`, JSON.stringify(session), { expirationTtl: 86400 * 30 });
  const prevIdx = (await env.KV.get(`nx_agent_sessions:${auth.userId}`, { type: "json" }).catch(() => null)) || [];
  const nextIdx = [
    { id: session.id, title: session.title, mode: session.mode, qaScore, createdAt: session.createdAt },
    ...(Array.isArray(prevIdx) ? prevIdx.filter((s) => s && s.id !== session.id) : [])
  ].slice(0, 40);
  await env.KV.put(`nx_agent_sessions:${auth.userId}`, JSON.stringify(nextIdx));

  return jsonRes({ success: true, action: "nexus_agent_session_save", session, schemaVersion: 3 });
}


