/**
 * NEXUS Apex v3.0 Superpowers Pack:
 *   1. Adaptive Quality Feedback & Model Telemetry (answer_feedback, router_insights)
 *   2. Prompt Enhancer & 12 India-First Pro Templates (prompt_enhance, prompt_templates)
 *   3. Zero-Hallucination India Finance Calculators (smart_calc: EMI, SIP, GST, Tax FY26-27, FD, Goal, Live Currency)
 *   4. Developer Utility Belt (dev_tools: JSON, Base64, JWT decode, Regex, Cron+IST runs, SHA-256, Timestamp, URL)
 *   5. 3-Tone Regenerate Variants (regenerate_variants)
 *   6. Deep-Work Focus Timer & Streak Tracker (focus_session)
 *   7. Smart Contextual Next-Action Chips (buildSmartNextActions)
 *
 * Strictly zero KV.list() and zero external paid API keys required.
 */

import {
  nowIso, uid, userOk, jsonRes, errRes, safeParseJson,
  sanitizeText, upsertIndex, readIndex
} from "./utils.js";

// ═══════════════════════════════════════════════════════════════════════════
// 1. ADAPTIVE QUALITY FEEDBACK & MODEL TELEMETRY
// ═══════════════════════════════════════════════════════════════════════════

function feedbackDayKey(dateStr = null) {
  return `router_fb:${dateStr || new Date().toISOString().slice(0, 10)}`;
}

export async function handleAnswerFeedback(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const rawRating = String(body.rating || body.vote || "").toLowerCase();
  const rating = ["up", "like", "positive", "1", "true", "good"].includes(rawRating)
    ? "up"
    : ["down", "dislike", "negative", "-1", "false", "bad"].includes(rawRating)
      ? "down"
      : "";
  if (!rating) return errRes("RATING_REQUIRED", "rating must be 'up' or 'down'", 400);

  const model = sanitizeText(body.model || "auto", 80).toLowerCase();
  const provider = model.includes("gemini") ? "gemini"
    : model.includes("groq") || model.includes("llama") || model.includes("gpt-oss") ? "groq"
      : model.includes("sambanova") ? "sambanova"
        : model.includes("openrouter") || model.includes("nemotron") || model.includes("deepseek") ? "openrouter"
          : model.includes("mimo") ? "mimo"
            : model.split("/")[0] || "auto";
  const taskType = sanitizeText(body.taskType || body.intent || "chat", 40).toLowerCase();
  const latencyMs = Math.max(0, Math.min(Number(body.latencyMs) || 0, 120000));
  const reason = sanitizeText(body.reason || "", 240);
  const day = new Date().toISOString().slice(0, 10);

  const statsKey = feedbackDayKey(day);
  const stats = (await env.KV.get(statsKey, { type: "json" }).catch(() => null)) || { day, totalUp: 0, totalDown: 0, byProvider: {}, byTask: {} };
  if (rating === "up") stats.totalUp += 1;
  else stats.totalDown += 1;

  const pStat = stats.byProvider[provider] || { up: 0, down: 0, latencySum: 0, samples: 0 };
  pStat[rating] += 1;
  if (latencyMs > 0) { pStat.latencySum += latencyMs; pStat.samples += 1; }
  stats.byProvider[provider] = pStat;

  const tStat = stats.byTask[taskType] || { up: 0, down: 0 };
  tStat[rating] += 1;
  stats.byTask[taskType] = tStat;
  let persisted = true;
  try {
    await env.KV.put(statsKey, JSON.stringify(stats), { expirationTtl: 86400 * 35 });
  } catch {
    persisted = false;
  }

  const entry = {
    id: uid("fb"),
    rating,
    model,
    provider,
    taskType,
    latencyMs,
    reason,
    messagePreview: sanitizeText(body.messagePreview || "", 120),
    createdAt: nowIso()
  };
  await upsertIndex(env.KV, `feedback_idx:${auth.userId}`, entry, "id", 50).catch(() => { persisted = false; });

  return jsonRes({
    success: true,
    action: "answer_feedback",
    persisted,
    feedback: entry,
    daySummary: { totalUp: stats.totalUp, totalDown: stats.totalDown },
    schemaVersion: 2
  });
}

export async function handleRouterInsights(env, auth, body) {
  const days = Math.min(Math.max(Number(body?.days) || 7, 1), 14);
  const byProvider = {};
  const byTask = {};
  let totalUp = 0;
  let totalDown = 0;

  const dayList = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    dayList.push(d);
  }
  const snapshots = await Promise.all(dayList.map((d) => env.KV.get(feedbackDayKey(d), { type: "json" }).catch(() => null)));

  for (const snap of snapshots) {
    if (!snap) continue;
    totalUp += snap.totalUp || 0;
    totalDown += snap.totalDown || 0;
    for (const [p, v] of Object.entries(snap.byProvider || {})) {
      const cur = byProvider[p] || { up: 0, down: 0, latencySum: 0, samples: 0 };
      cur.up += v.up || 0;
      cur.down += v.down || 0;
      cur.latencySum += v.latencySum || 0;
      cur.samples += v.samples || 0;
      byProvider[p] = cur;
    }
    for (const [t, v] of Object.entries(snap.byTask || {})) {
      const cur = byTask[t] || { up: 0, down: 0 };
      cur.up += v.up || 0;
      cur.down += v.down || 0;
      byTask[t] = cur;
    }
  }

  const isAdmin = !!auth?.isVerifiedAdmin;
  const brandOf = (raw) => {
    if (isAdmin) return raw;
    const s = String(raw || "").toLowerCase();
    if (s.includes("groq") || s.includes("cerebras") || s.includes("flash")) return "NEXUS Fast";
    if (s.includes("council") || s.includes("pro") || s.includes("think")) return "NEXUS Pro";
    if (s.includes("flux") || s.includes("sdxl") || s.includes("lucid") || s.includes("phoenix") || s.includes("agnes")) return "NEXUS Studio";
    if (s.includes("vision") || s.includes("vl")) return "NEXUS Vision";
    return "NEXUS Core";
  };

  const mergedProviders = {};
  for (const [rawP, s] of Object.entries(byProvider)) {
    const label = brandOf(rawP);
    const cur = mergedProviders[label] || { up: 0, down: 0, latencySum: 0, samples: 0 };
    cur.up += s.up; cur.down += s.down; cur.latencySum += s.latencySum; cur.samples += s.samples;
    mergedProviders[label] = cur;
  }

  const providers = Object.entries(mergedProviders).map(([provider, s]) => {
    const total = s.up + s.down;
    return {
      provider,
      up: s.up,
      down: s.down,
      total,
      winRate: total ? Math.round((s.up / total) * 100) : null,
      avgLatencyMs: s.samples ? Math.round(s.latencySum / s.samples) : null
    };
  }).sort((a, b) => (b.winRate ?? -1) - (a.winRate ?? -1));

  const tasks = Object.entries(byTask).map(([task, s]) => {
    const total = s.up + s.down;
    return { task, up: s.up, down: s.down, total, winRate: total ? Math.round((s.up / total) * 100) : null };
  }).sort((a, b) => b.total - a.total);

  const totalVotes = totalUp + totalDown;
  return jsonRes({
    success: true,
    action: "router_insights",
    windowDays: days,
    totalVotes,
    overallSatisfaction: totalVotes ? Math.round((totalUp / totalVotes) * 100) : null,
    providers,
    tasks,
    recommendedProvider: providers[0]?.provider || (isAdmin ? "gemini" : "NEXUS Core"),
    schemaVersion: 2
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. SMART PROMPT ENHANCER & 12 INDIA-FIRST TEMPLATES
// ═══════════════════════════════════════════════════════════════════════════

export const PROMPT_TEMPLATES = [
  { id: "startup_pitch", category: "business", title: "Startup Pitch Deck", prompt: "Create a 10-slide investor pitch deck outline for [idea] targeting India. Include Problem, Solution, Market Size (TAM/SAM/SOM in INR), Monetization, GTM, Competition, Unit Economics, Traction Milestones, Team, and Ask." },
  { id: "resume_ats", category: "career", title: "Resume ATS Upgrade", prompt: "Audit my resume against this Job Description. Score ATS match (0-100), list missing keywords, rewrite weak bullets using Action + Metric + Impact, and flag formatting risks." },
  { id: "pr_review", category: "coding", title: "Principal Code Review", prompt: "Review this code as a Staff Engineer. Identify bugs, security holes (injection/auth/SSRF), performance bottlenecks, edge cases, and provide minimal production-ready patches with reasons." },
  { id: "upsc_jee_plan", category: "study", title: "Exam Study Roadmap", prompt: "Build a realistic weekly study plan for [exam] with [months] months left and [hours]/day. Include high-weightage topics, revision cycles (SM-2), mock test cadence, and weak-area strategy." },
  { id: "freelance_proposal", category: "business", title: "Freelance Proposal (INR)", prompt: "Draft a crisp client proposal for [project]. Include deliverables, milestone schedule, INR pricing tiers (Basic/Pro/Full), exclusions, and payment terms (40/40/20)." },
  { id: "cold_email", category: "writing", title: "High-Reply Cold Email", prompt: "Write a punchy under-90-word cold email to [target role] about [offer]. Include 3 curiosity subject lines, 1 specific proof point, zero fluff, and a low-friction CTA." },
  { id: "sql_opt", category: "coding", title: "SQL Query Optimizer", prompt: "Analyze this SQL query and schema. Identify full table scans, missing composite indexes, N+1 patterns, rewrite an optimized query, and explain expected speedup." },
  { id: "contract_flags", category: "legal", title: "Contract Red-Flag Scan", prompt: "Scan this contract for freelancer/founder risks: IP ownership, non-compete, indemnity, termination notice, late-payment penalties, jurisdiction, and auto-renewal traps. Suggest safer redlines." },
  { id: "reels_script", category: "creator", title: "Viral Reel / YT Script", prompt: "Write a high-retention 45-second Hinglish Reel/Shorts script on [topic]: 3 hook options (0-3s), pattern interrupts every 7s, visual B-roll cues, crisp payoff, and CTA." },
  { id: "diet_inr", category: "health", title: "Budget Diet Plan (INR)", prompt: "Create a 7-day Indian [veg/non-veg] meal plan hitting [calories] kcal and [protein]g protein under ₹[daily budget]/day using easy home ingredients." },
  { id: "budget_sheet", category: "finance", title: "50/30/20 INR Budget", prompt: "Split monthly take-home ₹[income] into Needs, Wants, Emergency Fund, and SIPs. Return a clean table ready for Excel export plus 3 tax-saving tips." },
  { id: "bug_rca", category: "coding", title: "Root-Cause Debug Plan", prompt: "Act as an SRE. Given this error log and symptoms, rank the top 3 likely root causes, give exact minimal diagnostic commands, propose safe rollback steps, and write the permanent fix." }
];

export function handlePromptTemplates(body = {}) {
  const cat = String(body.category || "").trim().toLowerCase();
  const list = cat ? PROMPT_TEMPLATES.filter((t) => t.category === cat) : PROMPT_TEMPLATES;
  return jsonRes({
    success: true,
    action: "prompt_templates",
    total: list.length,
    categories: [...new Set(PROMPT_TEMPLATES.map((t) => t.category))],
    templates: list,
    schemaVersion: 2
  });
}

export async function handlePromptEnhance(env, auth, body, deps) {
  const raw = sanitizeText(body.prompt || body.message || body.text || "", 4000);
  if (!raw) return errRes("PROMPT_REQUIRED", "prompt is required", 400);
  const target = ["chat", "coding", "image", "research", "writing"].includes(String(body.target || "chat").toLowerCase())
    ? String(body.target || "chat").toLowerCase()
    : "chat";
  const lang = String(body.language || "auto").toLowerCase();

  const sys = `You are a world-class prompt engineer. Rewrite the user's rough prompt into a crystal-clear, high-signal mega-prompt optimized for ${target} tasks.
Rules:
- Add concrete role, objective, constraints, output format, quality bar, and edge cases.
- Preserve user intent strictly; use [PLACEHOLDER] only for genuinely missing specifics.
- Language: ${lang === "hinglish" ? "Hinglish" : lang === "en" ? "English" : "match the user's language"}.
Return ONLY valid JSON:
{"enhancedPrompt":"...","improvements":["what changed 1","what changed 2","what changed 3"],"suggestedFollowUps":["...","..."]}`;

  let parsed = null;
  if (deps?.runLLM) {
    const out = await deps.runLLM(`${sys}\n\nRough prompt:\n${raw}`, [{ role: "system", content: sys }, { role: "user", content: raw }], { webSearch: false, priority: "speed" }).catch(() => null);
    parsed = safeParseJson(out?.response, null);
  }
  const enhancedPrompt = parsed?.enhancedPrompt || `Act as an expert specialist. Help me with: ${raw}\n\nRequirements:\n- Start with a concise executive answer.\n- Use structured headings, bullets, and concrete examples.\n- Flag key tradeoffs, risks, and edge cases.\n- End with 3 actionable next steps.`;
  const improvements = Array.isArray(parsed?.improvements) ? parsed.improvements.slice(0, 5) : ["Added expert role", "Structured output format", "Added edge-case & actionability constraints"];
  const suggestedFollowUps = Array.isArray(parsed?.suggestedFollowUps) ? parsed.suggestedFollowUps.slice(0, 4) : [];

  return jsonRes({
    success: true,
    action: "prompt_enhance",
    original: raw,
    enhancedPrompt,
    improvements,
    suggestedFollowUps,
    response: enhancedPrompt,
    schemaVersion: 2
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// 3. ZERO-HALLUCINATION INDIA FINANCE & UNIT CALCULATORS
// ═══════════════════════════════════════════════════════════════════════════

export function calcEmi({ principal, annualRate, tenureMonths }) {
  const P = Number(principal);
  const r = Number(annualRate) / 12 / 100;
  const n = Math.round(Number(tenureMonths));
  if (!(P > 0) || !(n > 0) || r < 0) return { error: "principal > 0, tenureMonths > 0, annualRate >= 0 required" };
  const emi = r === 0 ? P / n : (P * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
  const totalPayment = emi * n;
  const totalInterest = totalPayment - P;
  return {
    type: "emi",
    principalInr: Math.round(P),
    annualRatePercent: Number(annualRate),
    tenureMonths: n,
    monthlyEmiInr: Math.round(emi),
    totalInterestInr: Math.round(totalInterest),
    totalPaymentInr: Math.round(totalPayment),
    interestRatioPercent: Math.round((totalInterest / totalPayment) * 1000) / 10
  };
}

export function calcSip({ monthlyInvestment, annualReturn, years, inflationPercent = 6 }) {
  const P = Number(monthlyInvestment);
  const r = Number(annualReturn) / 12 / 100;
  const n = Math.round(Number(years) * 12);
  if (!(P > 0) || !(n > 0) || r < 0) return { error: "monthlyInvestment > 0, years > 0 required" };
  const fv = r === 0 ? P * n : P * ((Math.pow(1 + r, n) - 1) / r) * (1 + r);
  const invested = P * n;
  const gain = fv - invested;
  const realFv = fv / Math.pow(1 + Number(inflationPercent) / 100, Number(years));
  return {
    type: "sip",
    monthlyInvestmentInr: Math.round(P),
    annualReturnPercent: Number(annualReturn),
    years: Number(years),
    totalInvestedInr: Math.round(invested),
    estimatedGainInr: Math.round(gain),
    futureValueInr: Math.round(fv),
    inflationAdjustedValueInr: Math.round(realFv),
    assumedInflationPercent: Number(inflationPercent)
  };
}

export function calcGst({ amount, rate = 18, inclusive = false }) {
  const amt = Number(amount);
  const rt = Number(rate);
  if (!(amt >= 0) || rt < 0) return { error: "amount >= 0, rate >= 0 required" };
  let base, gst, total;
  if (inclusive) {
    total = amt;
    base = amt / (1 + rt / 100);
    gst = total - base;
  } else {
    base = amt;
    gst = amt * (rt / 100);
    total = base + gst;
  }
  return {
    type: "gst",
    mode: inclusive ? "inclusive" : "exclusive",
    ratePercent: rt,
    baseAmountInr: Math.round(base * 100) / 100,
    gstAmountInr: Math.round(gst * 100) / 100,
    cgstInr: Math.round((gst / 2) * 100) / 100,
    sgstInr: Math.round((gst / 2) * 100) / 100,
    totalAmountInr: Math.round(total * 100) / 100
  };
}

export function calcIndiaTax({ annualIncome, deductions80c = 0, otherDeductions = 0 }) {
  const gross = Math.max(0, Number(annualIncome) || 0);
  // New Regime FY 2025-26 / 2026-27 (Standard deduction ₹75,000 + Sec 87A rebate up to ₹12L taxable)
  const newStdDed = 75000;
  const newTaxable = Math.max(0, gross - newStdDed);
  const newSlabs = [
    [400000, 0], [400000, 0.05], [400000, 0.10],
    [400000, 0.15], [400000, 0.20], [400000, 0.25], [Infinity, 0.30]
  ];
  let rem = newTaxable, newBaseTax = 0;
  for (const [band, rate] of newSlabs) {
    if (rem <= 0) break;
    const take = Math.min(rem, band);
    newBaseTax += take * rate;
    rem -= take;
  }
  if (newTaxable <= 1200000) newBaseTax = 0;
  else if (newTaxable - 1200000 < newBaseTax) newBaseTax = newTaxable - 1200000; // marginal relief
  const newTotalTax = Math.round(newBaseTax * 1.04);

  // Old Regime (Standard deduction ₹50,000 + 80C capped ₹1.5L + other deductions)
  const oldStdDed = 50000;
  const d80c = Math.min(Math.max(0, Number(deductions80c) || 0), 150000);
  const oldTaxable = Math.max(0, gross - oldStdDed - d80c - Math.max(0, Number(otherDeductions) || 0));
  let oldBaseTax = 0;
  if (oldTaxable > 250000) oldBaseTax += Math.min(oldTaxable - 250000, 250000) * 0.05;
  if (oldTaxable > 500000) oldBaseTax += Math.min(oldTaxable - 500000, 500000) * 0.20;
  if (oldTaxable > 1000000) oldBaseTax += (oldTaxable - 1000000) * 0.30;
  if (oldTaxable <= 500000) oldBaseTax = 0;
  const oldTotalTax = Math.round(oldBaseTax * 1.04);

  const recommended = newTotalTax <= oldTotalTax ? "new" : "old";
  return {
    type: "tax_india",
    grossIncomeInr: Math.round(gross),
    newRegime: { taxableIncomeInr: Math.round(newTaxable), standardDeductionInr: newStdDed, totalTaxWithCessInr: newTotalTax, monthlyTakeHomeInr: Math.round((gross - newTotalTax) / 12) },
    oldRegime: { taxableIncomeInr: Math.round(oldTaxable), standardDeductionInr: oldStdDed, deductionsAppliedInr: d80c + Math.max(0, Number(otherDeductions) || 0), totalTaxWithCessInr: oldTotalTax, monthlyTakeHomeInr: Math.round((gross - oldTotalTax) / 12) },
    recommendedRegime: recommended,
    savingsInr: Math.abs(oldTotalTax - newTotalTax),
    disclaimer: "Indicative estimate (FY 2025-26/26-27 salaried slabs incl. 4% cess, excludes surcharge above ₹50L)."
  };
}

export function calcGoalSip({ targetCorpus, annualReturn = 12, years }) {
  const T = Number(targetCorpus);
  const r = Number(annualReturn) / 12 / 100;
  const n = Math.round(Number(years) * 12);
  if (!(T > 0) || !(n > 0) || r < 0) return { error: "targetCorpus > 0, years > 0 required" };
  const monthly = r === 0 ? T / n : T / (((Math.pow(1 + r, n) - 1) / r) * (1 + r));
  return {
    type: "goal",
    targetCorpusInr: Math.round(T),
    years: Number(years),
    annualReturnPercent: Number(annualReturn),
    requiredMonthlySipInr: Math.round(monthly),
    totalInvestedInr: Math.round(monthly * n)
  };
}

export async function handleSmartCalc(env, auth, body) {
  const mode = String(body.mode || body.type || body.calc || "emi").toLowerCase();
  let result;
  if (mode === "emi" || mode === "loan") {
    result = calcEmi({
      principal: body.principal ?? body.amount ?? body.loanAmount,
      annualRate: body.annualRate ?? body.rate ?? body.interestRate ?? 8.5,
      tenureMonths: body.tenureMonths ?? (body.years ? Number(body.years) * 12 : 60)
    });
  } else if (mode === "sip") {
    result = calcSip({
      monthlyInvestment: body.monthlyInvestment ?? body.monthly ?? body.amount,
      annualReturn: body.annualReturn ?? body.rate ?? 12,
      years: body.years ?? 10,
      inflationPercent: body.inflationPercent ?? 6
    });
  } else if (mode === "gst") {
    result = calcGst({ amount: body.amount, rate: body.rate ?? 18, inclusive: !!body.inclusive });
  } else if (mode === "tax" || mode === "tax_india" || mode === "income_tax") {
    result = calcIndiaTax({
      annualIncome: body.annualIncome ?? body.income ?? body.salary,
      deductions80c: body.deductions80c ?? body.c80 ?? 0,
      otherDeductions: body.otherDeductions ?? body.deductions ?? 0
    });
  } else if (mode === "goal") {
    result = calcGoalSip({
      targetCorpus: body.targetCorpus ?? body.target ?? body.amount,
      annualReturn: body.annualReturn ?? body.rate ?? 12,
      years: body.years ?? 10
    });
  } else if (mode === "fd") {
    const P = Number(body.principal ?? body.amount);
    const r = Number(body.annualRate ?? body.rate ?? 7) / 100;
    const t = Number(body.years ?? 3);
    const n = Number(body.compoundingPerYear ?? 4);
    if (!(P > 0) || !(t > 0)) return errRes("INVALID_INPUT", "principal and years > 0 required", 400);
    const maturity = P * Math.pow(1 + r / n, n * t);
    result = { type: "fd", principalInr: Math.round(P), maturityAmountInr: Math.round(maturity), interestEarnedInr: Math.round(maturity - P), annualRatePercent: r * 100, years: t };
  } else if (mode === "currency" || mode === "fx") {
    const amount = Number(body.amount ?? 1);
    const from = String(body.from || "USD").toUpperCase();
    const to = String(body.to || "INR").toUpperCase();
    try {
      const r = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`, { signal: AbortSignal.timeout(7000) });
      if (!r.ok) throw new Error(`FX HTTP ${r.status}`);
      const d = await r.json();
      const rate = d?.rates?.[to];
      if (!rate) return errRes("CURRENCY_NOT_FOUND", `Unsupported currency: ${to}`, 400);
      result = { type: "currency", from, to, amount, rate, converted: Math.round(amount * rate * 100) / 100, source: "open.er-api.com", updatedAt: d.time_last_update_utc };
    } catch (e) {
      return errRes("FX_FAILED", e?.message || "Exchange rate lookup failed", 502);
    }
  } else {
    return errRes("UNKNOWN_CALC", "mode must be emi | sip | gst | tax_india | goal | fd | currency", 400);
  }

  if (result?.error) return errRes("INVALID_INPUT", result.error, 400);
  const inr = (v) => "₹" + Number(v || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  let pretty = "";
  if (result.type === "emi") {
    const yrs = Math.round((Number(result.tenureMonths) / 12) * 100) / 100;
    const rMonthly = (Number(result.annualRatePercent) / 12 / 100);
    pretty = [
      `Your monthly EMI is **${inr(result.monthlyEmiInr)}/month** for ${yrs} years (${result.tenureMonths} months).`,
      ``,
      `| Metric | Value |`,
      `| :--- | ---: |`,
      `| Principal (P) | ${inr(result.principalInr)} |`,
      `| Annual Interest Rate | ${result.annualRatePercent}% |`,
      `| Tenure (n) | ${result.tenureMonths} months (${yrs} yrs) |`,
      `| **Monthly EMI** | **${inr(result.monthlyEmiInr)}** |`,
      `| Total Interest | ${inr(result.totalInterestInr)} (${result.interestRatioPercent}%) |`,
      `| Total Payable | ${inr(result.totalPaymentInr)} |`,
      ``,
      `### Step-by-Step Formula`,
      `$$\\text{EMI} = P \\cdot \\frac{r(1+r)^n}{(1+r)^n - 1}$$`,
      `- Monthly rate: $r = \\frac{${result.annualRatePercent}\\%}{12 \\times 100} = ${rMonthly.toFixed(6)}$`,
      `- Months: $n = ${result.tenureMonths}$`,
      `- Plugging in $P = ${inr(result.principalInr)}$ gives **${inr(result.monthlyEmiInr)}/month** (total interest **${inr(result.totalInterestInr)}**).`
    ].join("\n");
  } else if (result.type === "sip" || result.type === "goal") {
    const rows = Object.entries(result)
      .filter(([k]) => k !== "type")
      .map(([k, v]) => {
        const label = k.replace(/Inr$/, "").replace(/Percent$/, " (%)").replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()).trim();
        const val = /Inr$/.test(k) ? inr(v) : (/Percent$/.test(k) ? `${v}%` : String(v));
        return `| ${label} | ${val} |`;
      });
    pretty = `## ${result.type === "sip" ? "SIP Investment Projection" : "Goal SIP Plan"}\n\n| Metric | Value |\n| :--- | ---: |\n${rows.join("\n")}`;
  } else if (result.type === "fd") {
    pretty = [
      `Your FD matures at **${inr(result.maturityAmountInr)}** (earning **${inr(result.interestEarnedInr)}** interest over ${result.years} years).`,
      ``,
      `| Metric | Value |`,
      `| :--- | ---: |`,
      `| Deposit Amount | ${inr(result.principalInr)} |`,
      `| Annual Rate | ${result.annualRatePercent}% |`,
      `| Tenure | ${result.years} years |`,
      `| Interest Earned | ${inr(result.interestEarnedInr)} |`,
      `| **Maturity Value** | **${inr(result.maturityAmountInr)}** |`
    ].join("\n");
  } else if (result.type === "currency") {
    pretty = `**${Number(result.amount).toLocaleString("en-IN")} ${result.from} = ${Number(result.converted).toLocaleString("en-IN")} ${result.to}**\n\n- Exchange rate: \`1 ${result.from} = ${result.rate} ${result.to}\`\n- Source: ${result.source}${result.updatedAt ? ` (${result.updatedAt})` : ""}`;
  } else {
    const rows = Object.entries(result)
      .filter(([k]) => k !== "type")
      .map(([k, v]) => {
        const label = k.replace(/Inr$/, "").replace(/Percent$/, " (%)").replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()).trim();
        const val = /Inr$/.test(k) ? inr(v) : (/Percent$/.test(k) ? `${v}%` : (typeof v === "object" ? `\`${JSON.stringify(v)}\`` : String(v)));
        return `| ${label} | ${val} |`;
      });
    pretty = `## Calculation (${result.type.toUpperCase().replace(/_/g, " ")})\n\n| Item | Value |\n| :--- | ---: |\n${rows.join("\n")}`;
  }
  return jsonRes({
    success: true,
    action: "smart_calc",
    result,
    response: pretty,
    schemaVersion: 2
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// 4. DETERMINISTIC DEVELOPER UTILITY BELT
// ═══════════════════════════════════════════════════════════════════════════

function matchCronField(expr, value, min, max) {
  if (expr === "*") return true;
  for (const part of expr.split(",")) {
    const [range, stepStr] = part.split("/");
    const step = stepStr ? Number(stepStr) : 1;
    if (!(step >= 1)) continue;
    let start = min, end = max;
    if (range !== "*") {
      if (range.includes("-")) {
        const [a, b] = range.split("-").map(Number);
        start = a; end = b;
      } else {
        const n = Number(range);
        if (!stepStr) { if (value === n) return true; continue; }
        start = n;
      }
    }
    if (value >= start && value <= end && (value - start) % step === 0) return true;
  }
  return false;
}

export function explainCronNextRuns(cronExpr, count = 5, fromDate = new Date()) {
  const parts = String(cronExpr || "").trim().split(/\s+/);
  if (parts.length !== 5) return { error: "Expected 5-field cron expression (min hour dom mon dow)" };
  const [fMin, fHr, fDom, fMon, fDow] = parts;
  const runs = [];
  const d = new Date(fromDate.getTime());
  d.setUTCSeconds(0, 0);
  d.setUTCMinutes(d.getUTCMinutes() + 1);
  let guard = 0;
  while (runs.length < count && guard < 60000) {
    guard++;
    if (
      matchCronField(fMon, d.getUTCMonth() + 1, 1, 12) &&
      matchCronField(fDom, d.getUTCDate(), 1, 31) &&
      matchCronField(fDow, d.getUTCDay(), 0, 6) &&
      matchCronField(fHr, d.getUTCHours(), 0, 23) &&
      matchCronField(fMin, d.getUTCMinutes(), 0, 59)
    ) {
      const ist = new Date(d.getTime() + 5.5 * 3600000).toISOString().replace("T", " ").slice(0, 16) + " IST";
      runs.push({ utc: d.toISOString(), ist });
    }
    d.setUTCMinutes(d.getUTCMinutes() + 1);
  }
  const summary = `min=${fMin}, hour=${fHr}, day=${fDom}, month=${fMon}, weekday=${fDow} (UTC)`;
  return { expression: cronExpr.trim(), summary, nextRuns: runs };
}

function decodeBase64UrlText(b64u) {
  const pad = b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4);
  const bin = atob(pad);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export async function handleDevTools(env, auth, body) {
  const tool = String(body.tool || body.mode || "").toLowerCase();
  const input = String(body.input ?? body.text ?? body.value ?? "");
  if (!tool) return errRes("TOOL_REQUIRED", "tool must be json_format|json_minify|base64_encode|base64_decode|jwt_decode|regex_test|cron_explain|sha256|timestamp|url_parse", 400);

  let out = null;
  try {
    if (tool === "json_format" || tool === "json") {
      const parsed = JSON.parse(input);
      out = { valid: true, formatted: JSON.stringify(parsed, null, 2), keys: Array.isArray(parsed) ? parsed.length : Object.keys(parsed || {}).length };
    } else if (tool === "json_minify") {
      out = { valid: true, minified: JSON.stringify(JSON.parse(input)) };
    } else if (tool === "base64_encode") {
      const bytes = new TextEncoder().encode(input);
      let s = ""; for (const b of bytes) s += String.fromCharCode(b);
      out = { base64: btoa(s) };
    } else if (tool === "base64_decode") {
      out = { text: decodeBase64UrlText(input.trim()) };
    } else if (tool === "jwt_decode") {
      const parts = input.trim().split(".");
      if (parts.length < 2) return errRes("INVALID_JWT", "JWT must have header.payload[.signature]", 400);
      const header = JSON.parse(decodeBase64UrlText(parts[0]));
      const payload = JSON.parse(decodeBase64UrlText(parts[1]));
      const expIso = typeof payload.exp === "number" ? new Date(payload.exp * 1000).toISOString() : null;
      const expired = typeof payload.exp === "number" ? payload.exp * 1000 < Date.now() : null;
      out = { header, payload, expIso, expired, signatureVerified: false, warning: "Decode only — cryptographic signature was NOT verified." };
    } else if (tool === "regex_test") {
      const pattern = String(body.pattern || "");
      const flags = String(body.flags || "g").replace(/[^gimsuy]/g, "");
      if (pattern.length > 200) return errRes("PATTERN_TOO_LONG", "Max 200 chars", 400);
      const re = new RegExp(pattern, flags);
      const matches = [...input.slice(0, 10000).matchAll(flags.includes("g") ? re : new RegExp(pattern, flags + "g"))].slice(0, 50).map((m) => ({ match: m[0], index: m.index, groups: m.slice(1) }));
      out = { pattern, flags, count: matches.length, matches };
    } else if (tool === "cron_explain" || tool === "cron") {
      out = explainCronNextRuns(input || body.expression || "0 9 * * 1-5", Math.min(Number(body.count) || 5, 10));
      if (out.error) return errRes("INVALID_CRON", out.error, 400);
    } else if (tool === "sha256") {
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
      out = { sha256: [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("") };
    } else if (tool === "timestamp") {
      const raw = input.trim();
      const d = !raw ? new Date() : /^\d+$/.test(raw) ? new Date(raw.length <= 10 ? Number(raw) * 1000 : Number(raw)) : new Date(raw);
      if (Number.isNaN(d.getTime())) return errRes("INVALID_DATE", "Invalid timestamp/date", 400);
      out = {
        unixSeconds: Math.floor(d.getTime() / 1000),
        unixMs: d.getTime(),
        utcIso: d.toISOString(),
        ist: new Date(d.getTime() + 5.5 * 3600000).toISOString().replace("T", " ").slice(0, 19) + " IST"
      };
    } else if (tool === "url_parse") {
      const u = new URL(input.trim());
      out = { protocol: u.protocol, host: u.host, pathname: u.pathname, hash: u.hash, params: Object.fromEntries(u.searchParams.entries()) };
    } else {
      return errRes("UNKNOWN_TOOL", `Unsupported dev tool: ${tool}`, 400);
    }
  } catch (e) {
    return errRes("DEV_TOOL_ERROR", e?.message || "Invalid input", 400);
  }

  return jsonRes({
    success: true,
    action: "dev_tools",
    tool,
    result: out,
    response: "```json\n" + JSON.stringify(out, null, 2) + "\n```",
    schemaVersion: 2
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// 5. 3-TONE REGENERATE VARIANTS & FOCUS POMODORO STREAK
// ═══════════════════════════════════════════════════════════════════════════

export async function handleRegenerateVariants(env, auth, body, deps) {
  const prompt = sanitizeText(body.prompt || body.message || "", 3000);
  if (!prompt) return errRes("PROMPT_REQUIRED", "prompt is required", 400);
  if (!deps?.runLLM) return errRes("LLM_UNAVAILABLE", "LLM dependency missing", 503);

  const specs = [
    { style: "concise", label: "Concise", sys: "Answer in crisp, sharp bullet points under 110 words. Zero fluff." },
    { style: "detailed", label: "Deep / Detailed", sys: "Answer thoroughly with structured headings, examples, and key tradeoffs under 300 words." },
    { style: "hinglish", label: "Friendly Hinglish", sys: "Answer warmly in clear Roman-script Hinglish like a smart senior friend explaining simply. Under 180 words." }
  ];
  const results = await Promise.all(specs.map(async (s) => {
    try {
      const out = await deps.runLLM(`${s.sys}\n\nUser: ${prompt}`, [{ role: "system", content: s.sys }, { role: "user", content: prompt }], { webSearch: false, priority: "speed" });
      return { style: s.style, label: s.label, model: out?.model || "auto", text: sanitizeText(out?.response || "", 3000) };
    } catch (e) {
      return { style: s.style, label: s.label, model: "error", text: `Failed: ${e?.message || "timeout"}` };
    }
  }));

  const md = results.map((r) => `### ${r.label}\n${r.text}`).join("\n\n---\n\n");
  return jsonRes({ success: true, action: "regenerate_variants", prompt, variants: results, response: md, schemaVersion: 2 });
}

export async function handleFocusSession(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const op = String(body.op || body.mode || "stats").toLowerCase();
  const key = `focus_stats:${auth.userId}`;
  const today = new Date().toISOString().slice(0, 10);
  const state = (await env.KV.get(key, { type: "json" }).catch(() => null)) || {
    totalMinutes: 0, totalSessions: 0, streakDays: 0, lastDate: null, active: null, history: []
  };

  if (op === "start") {
    const minutes = Math.min(Math.max(Number(body.minutes) || 25, 5), 180);
    const label = sanitizeText(body.label || body.task || "Deep Work", 100);
    state.active = { id: uid("foc"), label, minutes, startedAt: nowIso(), endsAtMs: Date.now() + minutes * 60000 };
    await env.KV.put(key, JSON.stringify(state)).catch(() => {});
    return jsonRes({ success: true, action: "focus_session", op: "start", active: state.active, response: `Focus timer started: **${label}** (${minutes} min).`, schemaVersion: 2 });
  }
  if (op === "complete") {
    const mins = Math.min(Math.max(Number(body.minutes || state.active?.minutes || 25), 1), 180);
    const label = sanitizeText(body.label || state.active?.label || "Deep Work", 100);
    const yest = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    if (state.lastDate === yest) state.streakDays = (state.streakDays || 0) + 1;
    else if (state.lastDate !== today) state.streakDays = 1;
    state.lastDate = today;
    state.totalMinutes += mins;
    state.totalSessions += 1;
    state.history = [{ label, minutes: mins, completedAt: nowIso() }, ...(state.history || [])].slice(0, 30);
    state.active = null;
    await env.KV.put(key, JSON.stringify(state)).catch(() => {});
    return jsonRes({ success: true, action: "focus_session", op: "complete", stats: state, response: `Session logged (**${mins} min**)! Streak: **${state.streakDays} day(s)** · Total: **${state.totalMinutes} min**.`, schemaVersion: 2 });
  }
  return jsonRes({ success: true, action: "focus_session", op: "stats", stats: state, response: `Focus Stats: **${state.totalSessions}** sessions · **${state.totalMinutes}** min · Streak: **${state.streakDays}** day(s).`, schemaVersion: 2 });
}

export function buildSmartNextActions(intent = "", text = "") {
  const actions = [];
  const t = String(text || "");
  if (intent !== "council" && t.length > 180) actions.push({ label: "Verify w/ Council", action: "council" });
  if (intent !== "audio_overview" && t.length > 220) actions.push({ label: "2-Host Podcast", action: "audio_overview" });
  if (intent !== "doc_export" && t.length > 160) actions.push({ label: "Export PDF", action: "doc_export", format: "pdf" });
  if (intent !== "flashcards" && t.length > 200) actions.push({ label: "Make Flashcards", action: "flashcards" });
  return actions.slice(0, 4);
}
