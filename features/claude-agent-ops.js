/**
 * NEXUS Frontier v2 — Claude-class Autonomous Ops & Live Artifacts:
 *   #8  Outcomes — Goal-Based Self-Verifying Loops (rubric grading + retries + approval gates)
 *   #11 Multi-Day Dispatch Background Sessions (checkpoints, pause/resume/cancel/steer)
 *   #12 Live Stateful Artifacts (HMAC capability tokens + persistent KV state + zero-CDN apps)
 */

import {
  nowIso, uid, slugify, userOk, jsonRes, errRes, safeParseJson,
  escapeHtml, safeJsonForScript, sanitizeText,
  upsertIndex, removeFromIndex, readIndex,
  hmacSignHex, hmacVerifyHex, getTokenSecret, CORS_DEFAULT
} from "./utils.js";

// ═══════════════════════════════════════════════════════════════════════════
// #8 OUTCOMES — GOAL-BASED SELF-VERIFYING LOOPS
// ═══════════════════════════════════════════════════════════════════════════

function outcomeKey(userId, id) { return `outcome:${userId}:${id}`; }
function outcomeIdxKey(userId) { return `outcomes:user:${userId}`; }
const OUTCOME_QUEUE_KEY = "outcomes:queue";

async function deriveCriteria(goal, explicitCriteria, deps) {
  if (Array.isArray(explicitCriteria) && explicitCriteria.length) {
    return explicitCriteria.slice(0, 8).map((c, i) => ({
      id: `c${i + 1}`,
      text: sanitizeText(typeof c === "string" ? c : c?.text || c?.criterion || "", 200)
    })).filter((c) => c.text);
  }
  try {
    const out = await deps.runLLM(
      `Given this goal, return 3-5 concrete, verifiable rubric criteria as JSON array only: ["criterion 1","criterion 2"].\nGoal: ${goal}`,
      [{ role: "user", content: `Rubric criteria for: ${goal}` }],
      { webSearch: false, priority: "speed" }
    );
    const parsed = safeParseJson(out?.response, null);
    if (Array.isArray(parsed) && parsed.length) {
      return parsed.slice(0, 6).map((c, i) => ({ id: `c${i + 1}`, text: sanitizeText(c, 200) })).filter((c) => c.text);
    }
  } catch {}
  return [
    { id: "c1", text: "Directly fulfills the stated goal with concrete, actionable output" },
    { id: "c2", text: "Well-structured, complete, and free of placeholders or vague hand-waving" },
    { id: "c3", text: "Factually careful with realistic constraints and clear next steps" }
  ];
}

async function gradeOutcomeDraft(goal, criteria, draft, deps) {
  const prompt = `You are a strict independent rubric grader. Do NOT be generous — find concrete gaps if any criterion is incomplete.
Goal: ${goal}

Criteria:
${criteria.map((c) => `- ${c.id}: ${c.text}`).join("\n")}

Candidate output:
${String(draft || "").slice(0, 6000)}

Return ONLY valid JSON:
{"overallScore":0-100,"pass":true|false,"criteriaScores":[{"id":"c1","score":0-100,"met":true|false,"note":"short evidence"}],"gaps":["specific missing or weak item"],"refineInstruction":"precise instruction for next attempt"}`;

  const out = await deps.runLLM(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "quality" });
  const parsed = safeParseJson(out?.response, null);
  if (parsed && typeof parsed.overallScore === "number") {
    return {
      overallScore: Math.max(0, Math.min(100, Math.round(parsed.overallScore))),
      pass: !!parsed.pass,
      criteriaScores: Array.isArray(parsed.criteriaScores) ? parsed.criteriaScores : [],
      gaps: Array.isArray(parsed.gaps) ? parsed.gaps.slice(0, 8).map((g) => sanitizeText(g, 200)) : [],
      refineInstruction: sanitizeText(parsed.refineInstruction || "", 500)
    };
  }
  return {
    overallScore: draft && draft.length > 200 ? 72 : 40,
    pass: false,
    criteriaScores: [],
    gaps: ["Grader JSON parse fallback — ensure all criteria are explicitly satisfied"],
    refineInstruction: "Expand missing specifics, verify every criterion explicitly, remove placeholders."
  };
}

async function runSingleOutcomeAttempt(env, record, deps, researchCtx = "") {
  const attemptNum = (record.iterations?.length || 0) + 1;
  const lastIter = record.iterations?.[record.iterations.length - 1] || null;
  const prompt = lastIter
    ? `Refine the previous output to reach >= ${record.passScore}/100 on EVERY criterion.\n\nGoal: ${record.goal}\nCriteria:\n${record.criteria.map((c) => `- ${c.id}: ${c.text}`).join("\n")}\n\nPrevious draft:\n${String(lastIter.output || "").slice(0, 4500)}\n\nGaps identified by grader:\n${(lastIter.gaps || []).map((g) => `- ${g}`).join("\n")}\n${lastIter.refineInstruction ? `Priority fix: ${lastIter.refineInstruction}` : ""}${researchCtx}\n\nReturn the improved complete deliverable.`
    : `Produce a complete, high-craft deliverable that passes EVERY rubric criterion.\n\nGoal: ${record.goal}\nCriteria:\n${record.criteria.map((c) => `- ${c.id}: ${c.text}`).join("\n")}${researchCtx}`;

  const genOut = await deps.runLLM(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "quality" });
  const output = String(genOut?.response || "").trim();
  const grade = await gradeOutcomeDraft(record.goal, record.criteria, output, deps);
  const passed = grade.overallScore >= record.passScore && grade.gaps.length === 0 || (grade.pass && grade.overallScore >= record.passScore);

  const iter = {
    attempt: attemptNum,
    score: grade.overallScore,
    passed,
    criteriaScores: grade.criteriaScores,
    gaps: grade.gaps,
    refineInstruction: grade.refineInstruction,
    outputPreview: output.slice(0, 600),
    output,
    model: genOut?.model || "auto",
    completedAt: nowIso()
  };
  record.iterations = [...(record.iterations || []), iter];
  record.finalOutput = output;
  record.bestScore = Math.max(Number(record.bestScore || 0), grade.overallScore);
  record.updatedAt = nowIso();

  if (passed) {
    record.status = record.requireApproval ? "awaiting_approval" : "passed";
  } else if (attemptNum >= record.maxAttempts) {
    record.status = "needs_review";
  } else {
    record.status = "running";
  }
  return { passed, iter };
}

export async function handleOutcomeRun(env, auth, body, deps) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const goal = sanitizeText(body.goal || body.prompt || body.message || "", 2000);
  if (!goal) return errRes("GOAL_REQUIRED", "goal is required", 400);

  const maxAttempts = Math.min(Math.max(Number(body.maxAttempts) || 3, 1), 5);
  const passScore = Math.min(Math.max(Number(body.passScore) || 80, 50), 100);
  const isAsync = body.async === true;
  const criteria = await deriveCriteria(goal, body.criteria, deps);

  let researchCtx = "";
  if (body.useWebSearch === true && deps.search) {
    try {
      const sr = await deps.search(goal.slice(0, 120));
      if (sr?.content) researchCtx += `\n\nWeb research:\n${String(sr.content).slice(0, 3500)}`;
    } catch {}
  }
  if (body.useRag === true && deps.ragSearch) {
    try {
      const hits = await deps.ragSearch(env, auth.userId, goal, 4, body.ragDocIds || null);
      if (hits?.length) researchCtx += `\n\nDocument context:\n${hits.map((h) => `${h.citation}: ${h.text}`).join("\n\n")}`;
    } catch {}
  }

  const now = nowIso();
  const record = {
    id: uid("out"),
    userId: auth.userId,
    goal,
    criteria,
    passScore,
    maxAttempts,
    requireApproval: body.requireApproval === true,
    status: "running",
    bestScore: 0,
    iterations: [],
    finalOutput: "",
    createdAt: now,
    updatedAt: now
  };

  if (isAsync) {
    await env.KV.put(outcomeKey(auth.userId, record.id), JSON.stringify(record));
    await upsertIndex(env.KV, outcomeIdxKey(auth.userId), { id: record.id, goal: goal.slice(0, 140), status: "running", bestScore: 0, attempts: 0, maxAttempts, updatedAt: now }, "id", 50);
    await upsertIndex(env.KV, OUTCOME_QUEUE_KEY, { key: `${auth.userId}:${record.id}`, userId: auth.userId, id: record.id, nextTickAt: Date.now() }, "key", 100);
    return jsonRes({ success: true, action: "outcome_create", outcome: record, schemaVersion: 2 });
  }

  // Synchronous loop capped to maxAttempts (default 3)
  while (record.status === "running" && record.iterations.length < maxAttempts) {
    await runSingleOutcomeAttempt(env, record, deps, researchCtx);
  }

  // Optional approval entry if requireApproval
  let approval = null;
  if (record.status === "awaiting_approval" && deps.saveApproval) {
    approval = {
      id: uid("apr"), userId: auth.userId, workflowId: record.id, workflowName: `Outcome: ${goal.slice(0, 60)}`,
      runId: record.id, stepIndex: 0, stepName: "Final Outcome Sign-off", stepType: "outcome_approval",
      preview: `Score ${record.bestScore}/${passScore}: ${record.finalOutput.slice(0, 200)}`,
      status: "pending", decision: null, createdAt: nowIso(), decidedAt: null
    };
    await deps.saveApproval(env, auth.userId, approval);
  }

  await env.KV.put(outcomeKey(auth.userId, record.id), JSON.stringify(record));
  await upsertIndex(env.KV, outcomeIdxKey(auth.userId), { id: record.id, goal: goal.slice(0, 140), status: record.status, bestScore: record.bestScore, attempts: record.iterations.length, maxAttempts, updatedAt: record.updatedAt }, "id", 50);

  return jsonRes({
    success: true,
    action: "outcome_run",
    outcome: { ...record, iterations: record.iterations.map(({ output, ...it }) => it) },
    approval,
    response: record.finalOutput,
    schemaVersion: 2
  });
}

export async function handleOutcomeList(env, auth) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const outcomes = await readIndex(env.KV, outcomeIdxKey(auth.userId));
  return jsonRes({ success: true, action: "outcome_list", outcomes, total: outcomes.length, schemaVersion: 2 });
}

export async function handleOutcomeGet(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.outcomeId || body.id || "").trim();
  const outcome = await env.KV.get(outcomeKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (!outcome) return errRes("OUTCOME_NOT_FOUND", "Outcome not found", 404);
  return jsonRes({ success: true, action: "outcome_get", outcome, schemaVersion: 2 });
}

export async function handleOutcomeRetry(env, auth, body, deps) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.outcomeId || body.id || "").trim();
  const record = await env.KV.get(outcomeKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (!record) return errRes("OUTCOME_NOT_FOUND", "Outcome not found", 404);
  record.maxAttempts = Math.min(record.iterations.length + Math.max(Number(body.extraAttempts) || 1, 1), 8);
  record.status = "running";
  await runSingleOutcomeAttempt(env, record, deps, "");
  await env.KV.put(outcomeKey(auth.userId, id), JSON.stringify(record));
  await upsertIndex(env.KV, outcomeIdxKey(auth.userId), { id: record.id, goal: record.goal.slice(0, 140), status: record.status, bestScore: record.bestScore, attempts: record.iterations.length, maxAttempts: record.maxAttempts, updatedAt: record.updatedAt }, "id", 50);
  return jsonRes({ success: true, action: "outcome_retry", outcome: { ...record, iterations: record.iterations.map(({ output, ...it }) => it) }, response: record.finalOutput, schemaVersion: 2 });
}

export async function handleOutcomeDelete(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.outcomeId || body.id || "").trim();
  await env.KV.delete(outcomeKey(auth.userId, id));
  await removeFromIndex(env.KV, outcomeIdxKey(auth.userId), id, "id");
  await removeFromIndex(env.KV, OUTCOME_QUEUE_KEY, `${auth.userId}:${id}`, "key");
  return jsonRes({ success: true, action: "outcome_delete", deleted: id, schemaVersion: 2 });
}

export async function runDueOutcomes(env, deps) {
  try {
    const queue = await readIndex(env.KV, OUTCOME_QUEUE_KEY);
    if (!queue.length) return { ticked: 0 };
    const remaining = [];
    let ticked = 0;
    for (const item of queue) {
      if (!item || !item.id || ticked >= 1) { if (item) remaining.push(item); continue; }
      const rec = await env.KV.get(outcomeKey(item.userId, item.id), { type: "json" }).catch(() => null);
      if (!rec || rec.status !== "running") continue;
      await runSingleOutcomeAttempt(env, rec, deps, "");
      await env.KV.put(outcomeKey(item.userId, item.id), JSON.stringify(rec));
      await upsertIndex(env.KV, outcomeIdxKey(item.userId), { id: rec.id, goal: rec.goal.slice(0, 140), status: rec.status, bestScore: rec.bestScore, attempts: rec.iterations.length, maxAttempts: rec.maxAttempts, updatedAt: rec.updatedAt }, "id", 50);
      if (rec.status === "running") remaining.push({ ...item, nextTickAt: Date.now() + 60000 });
      else await env.KV.put(`pending_notification:${item.userId}`, `Outcome ${rec.status}: "${rec.goal.slice(0, 60)}" (score ${rec.bestScore}/${rec.passScore})`);
      ticked++;
    }
    await env.KV.put(OUTCOME_QUEUE_KEY, JSON.stringify(remaining));
    return { ticked };
  } catch {
    return { ticked: 0 };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// #11 MULTI-DAY DISPATCH BACKGROUND SESSIONS (Checkpoints + Steer)
// ═══════════════════════════════════════════════════════════════════════════

function dispatchKey(userId, id) { return `dispatch:${userId}:${id}`; }
function dispatchIdxKey(userId) { return `dispatch:user:${userId}`; }
const DISPATCH_QUEUE_KEY = "dispatch:queue";

function summarizeDispatch(d) {
  const total = Array.isArray(d.steps) ? d.steps.length : 0;
  const done = Math.min(Number(d.currentStepIndex || 0), total);
  return {
    id: d.id, title: d.title, goal: d.goal.slice(0, 140), status: d.status,
    currentStepIndex: done, totalSteps: total,
    progressPct: total ? Math.round((done / total) * 100) : 0,
    updatedAt: d.updatedAt
  };
}

export async function handleDispatchCreate(env, auth, body, deps) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const goal = sanitizeText(body.goal || body.prompt || body.message || "", 2000);
  if (!goal) return errRes("GOAL_REQUIRED", "goal is required", 400);

  let steps = Array.isArray(body.steps) && body.steps.length
    ? body.steps.slice(0, 8).map((s, i) => ({
      index: i,
      title: sanitizeText(typeof s === "string" ? s : s?.title || s?.name || `Step ${i + 1}`, 100),
      instruction: sanitizeText(typeof s === "string" ? s : s?.instruction || s?.prompt || s?.title || "", 800),
      type: sanitizeText(typeof s === "object" && s?.type ? s.type : "ai", 20),
      requireApproval: !!(typeof s === "object" && s?.requireApproval),
      status: "pending"
    }))
    : null;

  if (!steps) {
    try {
      const out = await deps.runLLM(
        `Break this multi-step autonomous mission into 3-5 concrete sequential steps. Return JSON array only: [{"title":"...","instruction":"...","type":"ai|search"}].\nMission: ${goal}`,
        [{ role: "user", content: goal }],
        { webSearch: false, priority: "speed" }
      );
      const parsed = safeParseJson(out?.response, null);
      if (Array.isArray(parsed) && parsed.length) {
        steps = parsed.slice(0, 6).map((s, i) => ({
          index: i,
          title: sanitizeText(s?.title || `Step ${i + 1}`, 100),
          instruction: sanitizeText(s?.instruction || s?.title || goal, 800),
          type: s?.type === "search" ? "search" : "ai",
          requireApproval: false,
          status: "pending"
        }));
      }
    } catch {}
  }
  if (!steps || !steps.length) {
    steps = [
      { index: 0, title: "Scope & research", instruction: `Research and outline key inputs for: ${goal}`, type: "search", requireApproval: false, status: "pending" },
      { index: 1, title: "Draft core deliverable", instruction: `Produce structured draft for: ${goal}`, type: "ai", requireApproval: false, status: "pending" },
      { index: 2, title: "Verify & finalize", instruction: `Polish, check gaps, and finalize summary for: ${goal}`, type: "ai", requireApproval: false, status: "pending" }
    ];
  }

  const now = nowIso();
  const id = uid("dsp");
  const session = {
    id, userId: auth.userId,
    title: sanitizeText(body.title || goal.slice(0, 60), 80),
    goal,
    status: body.startPaused === true ? "paused" : "running",
    currentStepIndex: 0,
    steps,
    checkpoints: [],
    steerLog: [],
    tickIntervalMinutes: Math.min(Math.max(Number(body.tickIntervalMinutes) || 1, 1), 1440),
    nextTickAt: Date.now(),
    createdAt: now,
    updatedAt: now,
    completedAt: null
  };

  await env.KV.put(dispatchKey(auth.userId, id), JSON.stringify(session));
  await upsertIndex(env.KV, dispatchIdxKey(auth.userId), summarizeDispatch(session), "id", 50);
  if (session.status === "running") {
    await upsertIndex(env.KV, DISPATCH_QUEUE_KEY, { key: `${auth.userId}:${id}`, userId: auth.userId, id, nextTickAt: session.nextTickAt }, "key", 100);
  }
  return jsonRes({ success: true, action: "dispatch_create", session, summary: summarizeDispatch(session), schemaVersion: 2 });
}

export async function tickDispatchSession(env, session, deps) {
  if (!session || session.status !== "running") return { progressed: false, status: session?.status || "unknown" };
  const idx = Number(session.currentStepIndex || 0);
  if (idx >= session.steps.length) {
    session.status = "completed";
    session.completedAt = nowIso();
    session.updatedAt = session.completedAt;
    await env.KV.put(dispatchKey(session.userId, session.id), JSON.stringify(session));
    await upsertIndex(env.KV, dispatchIdxKey(session.userId), summarizeDispatch(session), "id", 50);
    return { progressed: false, status: "completed", session };
  }

  const step = session.steps[idx];
  if (step.requireApproval && !step.approved) {
    session.status = "awaiting_approval";
    session.updatedAt = nowIso();
    if (deps.saveApproval) {
      await deps.saveApproval(env, session.userId, {
        id: uid("apr"), userId: session.userId, workflowId: session.id, workflowName: `Dispatch: ${session.title}`,
        runId: session.id, stepIndex: idx, stepName: step.title, stepType: "dispatch_step",
        preview: step.instruction.slice(0, 220), status: "pending", decision: null, createdAt: nowIso(), decidedAt: null
      });
    }
    await env.KV.put(dispatchKey(session.userId, session.id), JSON.stringify(session));
    await upsertIndex(env.KV, dispatchIdxKey(session.userId), summarizeDispatch(session), "id", 50);
    return { progressed: false, status: "awaiting_approval", pausedAtStep: step.title, session };
  }

  const prior = (session.checkpoints || []).slice(-4).map((c) => `[${c.title}]: ${c.output.slice(0, 500)}`).join("\n\n");
  const steers = (session.steerLog || []).slice(-5).map((s) => `- ${s.instruction}`).join("\n");
  let output = "";
  let meta = {};

  if (step.type === "search" && deps.search) {
    try {
      const sr = await deps.search(step.instruction.slice(0, 140));
      output = String(sr?.content || "No search results.").slice(0, 2200);
      meta.sourceCount = Array.isArray(sr?.sources) ? sr.sources.length : 0;
    } catch (e) {
      output = `Search fallback: ${e?.message || "timeout"}`;
    }
  } else {
    const prompt = `Autonomous Dispatch Session: ${session.title}\nOverall goal: ${session.goal}\n${steers ? `\nUSER STEERING UPDATES (prioritize these!):\n${steers}\n` : ""}${prior ? `\nPrevious checkpoints:\n${prior}\n` : ""}\nCurrent step (${idx + 1}/${session.steps.length}): ${step.title}\nInstruction: ${step.instruction}\n\nDeliver the concrete checkpoint output.`;
    const out = await deps.runLLM(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "quality" });
    output = String(out?.response || "").slice(0, 3000);
    meta.model = out?.model || "auto";
  }

  const now = nowIso();
  step.status = "done";
  step.completedAt = now;
  session.checkpoints.push({ stepIndex: idx, title: step.title, output, meta, completedAt: now });
  session.currentStepIndex = idx + 1;
  session.updatedAt = now;
  if (session.currentStepIndex >= session.steps.length) {
    session.status = "completed";
    session.completedAt = now;
    await env.KV.put(`pending_notification:${session.userId}`, `Dispatch finished: "${session.title}" (${session.steps.length} steps done).`);
  } else {
    session.nextTickAt = Date.now() + Number(session.tickIntervalMinutes || 1) * 60000;
  }

  await env.KV.put(dispatchKey(session.userId, session.id), JSON.stringify(session));
  await upsertIndex(env.KV, dispatchIdxKey(session.userId), summarizeDispatch(session), "id", 50);
  if (session.status !== "running") {
    await removeFromIndex(env.KV, DISPATCH_QUEUE_KEY, `${session.userId}:${session.id}`, "key");
  }
  return { progressed: true, status: session.status, checkpoint: session.checkpoints[session.checkpoints.length - 1], session };
}

export async function handleDispatchList(env, auth) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const sessions = await readIndex(env.KV, dispatchIdxKey(auth.userId));
  return jsonRes({ success: true, action: "dispatch_list", sessions, total: sessions.length, schemaVersion: 2 });
}

export async function handleDispatchGet(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.dispatchId || body.id || "").trim();
  const session = await env.KV.get(dispatchKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (!session) return errRes("DISPATCH_NOT_FOUND", "Dispatch session not found", 404);
  return jsonRes({ success: true, action: "dispatch_get", session, summary: summarizeDispatch(session), schemaVersion: 2 });
}

export async function handleDispatchTick(env, auth, body, deps) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.dispatchId || body.id || "").trim();
  const session = await env.KV.get(dispatchKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (!session) return errRes("DISPATCH_NOT_FOUND", "Dispatch session not found", 404);
  if (body.approveCurrentStep && session.status === "awaiting_approval" && session.steps[session.currentStepIndex]) {
    session.steps[session.currentStepIndex].approved = true;
    session.status = "running";
  }
  const out = await tickDispatchSession(env, session, deps);
  return jsonRes({ success: true, action: "dispatch_tick", ...out, summary: summarizeDispatch(session), schemaVersion: 2 });
}

export async function handleDispatchSteer(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.dispatchId || body.id || "").trim();
  const instruction = sanitizeText(body.instruction || body.message || body.steer || "", 1000);
  if (!id || !instruction) return errRes("STEER_REQUIRED", "dispatchId and instruction are required", 400);
  const session = await env.KV.get(dispatchKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (!session) return errRes("DISPATCH_NOT_FOUND", "Dispatch session not found", 404);
  session.steerLog = [...(session.steerLog || []), { id: uid("st"), instruction, ts: nowIso() }].slice(-20);
  if (body.appendStep) {
    session.steps.push({ index: session.steps.length, title: sanitizeText(body.appendStep.title || instruction.slice(0, 60), 100), instruction, type: "ai", requireApproval: false, status: "pending" });
  }
  session.updatedAt = nowIso();
  await env.KV.put(dispatchKey(auth.userId, id), JSON.stringify(session));
  await upsertIndex(env.KV, dispatchIdxKey(auth.userId), summarizeDispatch(session), "id", 50);
  return jsonRes({ success: true, action: "dispatch_steer", steerLog: session.steerLog, summary: summarizeDispatch(session), schemaVersion: 2 });
}

export async function handleDispatchControl(env, auth, body, targetStatus) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.dispatchId || body.id || "").trim();
  const session = await env.KV.get(dispatchKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (!session) return errRes("DISPATCH_NOT_FOUND", "Dispatch session not found", 404);
  if (session.status === "completed") return errRes("ALREADY_COMPLETED", "Session already completed", 409);
  session.status = targetStatus;
  session.updatedAt = nowIso();
  await env.KV.put(dispatchKey(auth.userId, id), JSON.stringify(session));
  await upsertIndex(env.KV, dispatchIdxKey(auth.userId), summarizeDispatch(session), "id", 50);
  if (targetStatus === "running") {
    await upsertIndex(env.KV, DISPATCH_QUEUE_KEY, { key: `${auth.userId}:${id}`, userId: auth.userId, id, nextTickAt: Date.now() }, "key", 100);
  } else {
    await removeFromIndex(env.KV, DISPATCH_QUEUE_KEY, `${auth.userId}:${id}`, "key");
  }
  return jsonRes({ success: true, action: `dispatch_${targetStatus}`, status: targetStatus, summary: summarizeDispatch(session), schemaVersion: 2 });
}

export async function handleDispatchDelete(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.dispatchId || body.id || "").trim();
  await env.KV.delete(dispatchKey(auth.userId, id));
  await removeFromIndex(env.KV, dispatchIdxKey(auth.userId), id, "id");
  await removeFromIndex(env.KV, DISPATCH_QUEUE_KEY, `${auth.userId}:${id}`, "key");
  return jsonRes({ success: true, action: "dispatch_delete", deleted: id, schemaVersion: 2 });
}

export async function runDueDispatches(env, deps) {
  try {
    const queue = await readIndex(env.KV, DISPATCH_QUEUE_KEY);
    if (!queue.length) return { ticked: 0 };
    const now = Date.now();
    let ticked = 0;
    const remaining = [];
    for (const item of queue) {
      if (!item || !item.id) continue;
      if (ticked >= 2 || (item.nextTickAt && item.nextTickAt > now)) { remaining.push(item); continue; }
      const s = await env.KV.get(dispatchKey(item.userId, item.id), { type: "json" }).catch(() => null);
      if (!s || s.status !== "running") continue;
      const out = await tickDispatchSession(env, s, deps);
      ticked++;
      if (out.status === "running") remaining.push({ ...item, nextTickAt: s.nextTickAt || now + 60000 });
    }
    await env.KV.put(DISPATCH_QUEUE_KEY, JSON.stringify(remaining));
    return { ticked };
  } catch {
    return { ticked: 0 };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// #12 LIVE STATEFUL ARTIFACTS (Signed Capability Tokens + Sandboxed Apps)
// ═══════════════════════════════════════════════════════════════════════════

function artMetaKey(userId, id) { return `live_art:${userId}:${id}`; }
function artIdxKey(userId) { return `live_arts:user:${userId}`; }
function artStateKey(id) { return `artifact_state:${id}`; }
function artEventsKey(id) { return `artifact_events:${id}`; }

export async function signArtifactToken(env, artifactId, ownerUserId, scope = "rw", ttlDays = 30) {
  const secret = getTokenSecret(env);
  if (!secret) throw new Error("Server signing secret missing (ENCRYPTION_KEY or NEXUS_INTERNAL_AUTH_SECRET)");
  const exp = Math.floor(Date.now() / 1000) + ttlDays * 86400;
  const payload = `${artifactId}|${ownerUserId}|${scope}|${exp}`;
  const sig = await hmacSignHex(secret, payload);
  return `${scope}.${exp}.${sig}`;
}

export async function verifyArtifactToken(env, artifactId, ownerUserId, token) {
  const secret = getTokenSecret(env);
  if (!secret || !token) return { ok: false, scope: null };
  const parts = String(token).split(".");
  if (parts.length !== 3) return { ok: false, scope: null };
  const [scope, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!["r", "rw"].includes(scope) || !Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return { ok: false, scope: null };
  }
  const ok = await hmacVerifyHex(secret, `${artifactId}|${ownerUserId}|${scope}|${exp}`, sig);
  return { ok, scope: ok ? scope : null };
}

function buildStatefulClientSdk(apiUrl, token, initialState) {
  return `<script>
(function(){
  const API = ${safeJsonForScript(apiUrl)};
  const TOKEN = ${safeJsonForScript(token)};
  let state = ${safeJsonForScript(initialState || {})};
  let version = 1;
  window.nexusState = {
    get: async function() {
      try {
        const r = await fetch(API + "?token=" + encodeURIComponent(TOKEN));
        if (r.ok) { const d = await r.json(); state = d.state || {}; version = d.version || version; return { state, version }; }
      } catch (_) {}
      return { state, version };
    },
    set: async function(nextState) {
      const r = await fetch(API, { method: "PUT", headers: { "Content-Type": "application/json", "X-Artifact-Token": TOKEN }, body: JSON.stringify({ state: nextState, ifVersion: version }) });
      const d = await r.json();
      if (d && d.success) { state = d.state; version = d.version; }
      return d;
    },
    patch: async function(partial) {
      const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json", "X-Artifact-Token": TOKEN }, body: JSON.stringify({ patch: partial }) });
      const d = await r.json();
      if (d && d.success) { state = d.state; version = d.version; }
      return d;
    },
    current: function(){ return state; }
  };
})();
</script>`;
}

export function buildLiveArtifactHtml({ template, title, initialState, apiUrl, token }) {
  const sdk = buildStatefulClientSdk(apiUrl, token, initialState);
  const safeTitle = escapeHtml(title || "NEXUS Live App");
  const baseStyle = `*{box-sizing:border-box}body{margin:0;background:#070b14;color:#e2e8f0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:18px}.wrap{max-width:760px;margin:0 auto}.hdr{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;gap:8px}h1{margin:0;font-size:22px}.badge{font-size:11px;padding:4px 10px;border-radius:99px;background:#1e293b;color:#34d399;border:1px solid #065f46}.card{background:#111827;border:1px solid #1f2937;border-radius:14px;padding:14px;margin-bottom:10px}.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}input,select,button{background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:9px;padding:8px 11px;font-size:13px}button{cursor:pointer;font-weight:600}button.pri{background:#4f46e5;border-color:#6366f1}button:hover{border-color:#818cf8}.muted{color:#94a3b8;font-size:12px}`;

  if (template === "habit_tracker") {
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title><style>${baseStyle}.hb{display:flex;justify-content:space-between;align-items:center;padding:10px 12px;background:#0f172a;border-radius:10px;margin-top:8px}.done{background:#064e3b;border:1px solid #10b981}</style></head><body><div class="wrap"><div class="hdr"><h1>${safeTitle}</h1><span class="badge" id="sync">Synced</span></div><div class="card row"><input id="inp" placeholder="Add habit..." style="flex:1"><button class="pri" onclick="add()">Add</button></div><div id="list"></div></div>${sdk}<script>
const today=new Date().toISOString().slice(0,10);
let st={habits:[{name:"Read 20 mins",days:[]},{name:"Workout",days:[]}]};
function render(){const el=document.getElementById("list");el.innerHTML="";(st.habits||[]).forEach((h,i)=>{const d=h.days&&h.days.includes(today);const div=document.createElement("div");div.className="hb"+(d?" done":"");div.innerHTML='<div><b></b><div class="muted">Streak: '+(h.days||[]).length+' days</div></div><div class="row"><button onclick="tog('+i+')">'+(d?"Done ✓":"Mark")+'</button><button onclick="del('+i+')">×</button></div>';div.querySelector("b").textContent=h.name;el.appendChild(div);});}
async function save(){document.getElementById("sync").textContent="Saving...";await nexusState.set(st);document.getElementById("sync").textContent="Synced";}
async function add(){const v=document.getElementById("inp").value.trim();if(!v)return;st.habits=st.habits||[];st.habits.push({name:v,days:[]});document.getElementById("inp").value="";render();await save();}
async function tog(i){const h=st.habits[i];h.days=h.days||[];const k=h.days.indexOf(today);if(k>=0)h.days.splice(k,1);else h.days.push(today);render();await save();}
async function del(i){st.habits.splice(i,1);render();await save();}
nexusState.get().then(r=>{if(r&&r.state&&Array.isArray(r.state.habits))st=r.state;render();});
</script></body></html>`;
  }

  if (template === "budget_sheet") {
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title><style>${baseStyle}.kpi{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px}.k{background:#0f172a;border:1px solid #1f2937;border-radius:10px;padding:10px;text-align:center}.k b{font-size:18px;display:block}table{width:100%;border-collapse:collapse}td,th{padding:8px;border-bottom:1px solid #1f2937;text-align:left;font-size:13px}</style></head><body><div class="wrap"><div class="hdr"><h1>${safeTitle}</h1><span class="badge" id="sync">Synced</span></div><div class="kpi"><div class="k"><span class="muted">Income</span><b id="inc">₹0</b></div><div class="k"><span class="muted">Expense</span><b id="exp">₹0</b></div><div class="k"><span class="muted">Balance</span><b id="bal">₹0</b></div></div><div class="card row"><input id="lbl" placeholder="Item" style="flex:1"><input id="amt" type="number" placeholder="Amount" style="width:110px"><select id="typ"><option value="expense">Expense</option><option value="income">Income</option></select><button class="pri" onclick="add()">Add</button></div><div class="card"><table><thead><tr><th>Item</th><th>Type</th><th>Amount</th><th></th></tr></thead><tbody id="rows"></tbody></table></div></div>${sdk}<script>
let st={items:[]};
function render(){let inc=0,exp=0;const tb=document.getElementById("rows");tb.innerHTML="";(st.items||[]).forEach((x,i)=>{const amt=Number(x.amount)||0;const typ=x.type==="income"?"income":"expense";if(typ==="income")inc+=amt;else exp+=amt;const tr=document.createElement("tr");const c1=document.createElement("td");c1.textContent=x.label;const c2=document.createElement("td");c2.textContent=typ;const c3=document.createElement("td");c3.textContent="₹"+amt;const c4=document.createElement("td");const btn=document.createElement("button");btn.textContent="×";btn.onclick=()=>del(i);c4.appendChild(btn);tr.append(c1,c2,c3,c4);tb.appendChild(tr);});document.getElementById("inc").textContent="₹"+inc;document.getElementById("exp").textContent="₹"+exp;document.getElementById("bal").textContent="₹"+(inc-exp);}
async function save(){document.getElementById("sync").textContent="Saving...";await nexusState.set(st);document.getElementById("sync").textContent="Synced";}
async function add(){const l=document.getElementById("lbl").value.trim(),a=Number(document.getElementById("amt").value),t=document.getElementById("typ").value;if(!l||!a)return;st.items=st.items||[];st.items.push({label:l,amount:a,type:t});document.getElementById("lbl").value="";document.getElementById("amt").value="";render();await save();}
async function del(i){st.items.splice(i,1);render();await save();}
nexusState.get().then(r=>{if(r&&r.state&&Array.isArray(r.state.items))st=r.state;render();});
</script></body></html>`;
  }

  if (template === "kanban") {
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title><style>${baseStyle}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}@media(max-width:640px){.grid{grid-template-columns:1fr}}.col{background:#111827;border:1px solid #1f2937;border-radius:12px;padding:10px}.item{background:#0f172a;border:1px solid #334155;border-radius:9px;padding:9px;margin-top:8px;font-size:13px}.item .row{margin-top:6px}</style></head><body><div class="wrap"><div class="hdr"><h1>${safeTitle}</h1><span class="badge" id="sync">Synced</span></div><div class="card row"><input id="inp" placeholder="New task..." style="flex:1"><button class="pri" onclick="add()">Add</button></div><div class="grid"><div class="col"><h3>Todo</h3><div id="todo"></div></div><div class="col"><h3>Doing</h3><div id="doing"></div></div><div class="col"><h3>Done</h3><div id="done"></div></div></div></div>${sdk}<script>
let st={cards:[]};
function render(){["todo","doing","done"].forEach(c=>document.getElementById(c).innerHTML="");(st.cards||[]).forEach((k,i)=>{const d=document.createElement("div");d.className="item";const t=document.createElement("div");t.textContent=k.text;d.appendChild(t);const r=document.createElement("div");r.className="row";if(k.col!=="todo")r.innerHTML+='<button onclick="mv('+i+',\'todo\')">←</button>';if(k.col==="todo")r.innerHTML+='<button onclick="mv('+i+',\'doing\')">→</button>';if(k.col==="doing")r.innerHTML+='<button onclick="mv('+i+',\'done\')">✓</button>';r.innerHTML+='<button onclick="del('+i+')">×</button>';d.appendChild(r);document.getElementById(k.col||"todo").appendChild(d);});}
async function save(){document.getElementById("sync").textContent="Saving...";await nexusState.set(st);document.getElementById("sync").textContent="Synced";}
async function add(){const v=document.getElementById("inp").value.trim();if(!v)return;st.cards=st.cards||[];st.cards.push({text:v,col:"todo"});document.getElementById("inp").value="";render();await save();}
async function mv(i,c){st.cards[i].col=c;render();await save();}
async function del(i){st.cards.splice(i,1);render();await save();}
nexusState.get().then(r=>{if(r&&r.state&&Array.isArray(r.state.cards))st=r.state;render();});
</script></body></html>`;
  }

  // checklist / scoreboard / custom fallback
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title><style>${baseStyle}.it{display:flex;justify-content:space-between;align-items:center;background:#0f172a;padding:9px 12px;border-radius:10px;margin-top:8px}</style></head><body><div class="wrap"><div class="hdr"><h1>${safeTitle}</h1><span class="badge" id="sync">Synced</span></div><div class="card row"><input id="inp" placeholder="Add entry..." style="flex:1"><button class="pri" onclick="add()">Add</button></div><div id="list"></div></div>${sdk}<script>
let st={items:[]};
function render(){const el=document.getElementById("list");el.innerHTML="";(st.items||[]).forEach((x,i)=>{const d=document.createElement("div");d.className="it";const span=document.createElement("span");span.textContent=(x.done?"✓ ":"")+x.label+(x.score!==undefined?" — "+x.score:"");d.appendChild(span);const b=document.createElement("div");b.className="row";b.innerHTML='<button onclick="inc('+i+')">'+(st.mode==="scoreboard"?"+1":"Toggle")+'</button><button onclick="del('+i+')">×</button>';d.appendChild(b);el.appendChild(d);});}
async function save(){document.getElementById("sync").textContent="Saving...";await nexusState.set(st);document.getElementById("sync").textContent="Synced";}
async function add(){const v=document.getElementById("inp").value.trim();if(!v)return;st.items=st.items||[];st.items.push({label:v,done:false,score:0});document.getElementById("inp").value="";render();await save();}
async function inc(i){if(st.mode==="scoreboard")st.items[i].score=(st.items[i].score||0)+1;else st.items[i].done=!st.items[i].done;render();await save();}
async function del(i){st.items.splice(i,1);render();await save();}
nexusState.get().then(r=>{if(r&&r.state){st=r.state;if(${safeJsonForScript(template)}==="scoreboard")st.mode="scoreboard";}render();});
</script></body></html>`;
}

export async function handleLiveArtifactCreate(env, auth, body, workerBase = "https://nexus-a1.apikeyakhilka.workers.dev") {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const template = ["habit_tracker", "budget_sheet", "kanban", "scoreboard", "checklist", "custom_stateful"].includes(String(body.template || "").toLowerCase())
    ? String(body.template).toLowerCase()
    : "checklist";
  const title = sanitizeText(body.title || body.prompt || `Live ${template.replace("_", " ")}`, 100);
  const id = uid("art");
  const initialState = (body.initialState && typeof body.initialState === "object") ? body.initialState : (template === "scoreboard" ? { mode: "scoreboard", items: [] } : {});
  const token = await signArtifactToken(env, id, auth.userId, "rw", 30);
  const readToken = await signArtifactToken(env, id, auth.userId, "r", 30);
  const apiUrl = `${workerBase}/artifact-state/${id}`;

  let html = "";
  if (template === "custom_stateful" && body.html) {
    html = `${String(body.html)}\n${buildStatefulClientSdk(apiUrl, token, initialState)}`;
  } else {
    html = buildLiveArtifactHtml({ template, title, initialState, apiUrl, token });
  }

  const canvasId = uid("cvs");
  await env.KV.put(`canvas:${canvasId}`, html, { expirationTtl: 86400 * 30 });
  const now = nowIso();
  const stateRec = { artifactId: id, ownerUserId: auth.userId, state: initialState, version: 1, updatedAt: now };
  await env.KV.put(artStateKey(id), JSON.stringify(stateRec));
  await env.KV.put(artMetaKey(auth.userId, id), JSON.stringify({ id, ownerUserId: auth.userId, template, title, canvasId, url: `${workerBase}/canvas/${canvasId}`, apiUrl, createdAt: now, updatedAt: now }));
  await upsertIndex(env.KV, artIdxKey(auth.userId), { id, template, title, canvasId, url: `${workerBase}/canvas/${canvasId}`, updatedAt: now }, "id", 50);

  return jsonRes({
    success: true,
    action: "artifact_live_create",
    artifact: { id, template, title, canvasId, url: `${workerBase}/canvas/${canvasId}`, apiUrl, shareReadToken: readToken, version: 1 },
    response: `## ${title} (*live stateful ${template}*)\n[Open live synced app](${workerBase}/canvas/${canvasId})\n\nAll changes persist automatically across devices.`,
    presentation: { version: 1, kind: "live_artifact", features: { hasCanvas: true, stateful: true, template } },
    schemaVersion: 2
  });
}

export async function handleLiveArtifactList(env, auth) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const artifacts = await readIndex(env.KV, artIdxKey(auth.userId));
  return jsonRes({ success: true, action: "artifact_live_list", artifacts, total: artifacts.length, schemaVersion: 2 });
}

export async function handleLiveArtifactGet(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.artifactId || body.id || "").trim();
  const meta = await env.KV.get(artMetaKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (!meta) return errRes("ARTIFACT_NOT_FOUND", "Live artifact not found", 404);
  const st = await env.KV.get(artStateKey(id), { type: "json" }).catch(() => ({ state: {}, version: 1 }));
  return jsonRes({ success: true, action: "artifact_live_get", artifact: meta, state: st?.state || {}, version: st?.version || 1, schemaVersion: 2 });
}

export async function handleLiveArtifactUpdate(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.artifactId || body.id || "").trim();
  const meta = await env.KV.get(artMetaKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (!meta) return errRes("ARTIFACT_NOT_FOUND", "Live artifact not found", 404);
  const rec = (await env.KV.get(artStateKey(id), { type: "json" }).catch(() => null)) || { artifactId: id, ownerUserId: auth.userId, state: {}, version: 0 };
  const nextState = body.patch && typeof body.patch === "object"
    ? { ...(rec.state || {}), ...body.patch }
    : (body.state && typeof body.state === "object" ? body.state : rec.state);
  const serialized = JSON.stringify(nextState);
  if (serialized.length > 65536) return errRes("STATE_TOO_LARGE", "Artifact state exceeds 64KB limit", 413);
  const next = { ...rec, state: nextState, version: (Number(rec.version) || 0) + 1, updatedAt: nowIso() };
  await env.KV.put(artStateKey(id), JSON.stringify(next));
  await upsertIndex(env.KV, artEventsKey(id), { id: uid("ev"), actor: auth.userId, op: body.patch ? "patch" : "set", version: next.version, ts: next.updatedAt }, "id", 25);
  return jsonRes({ success: true, action: "artifact_live_update", artifactId: id, state: next.state, version: next.version, updatedAt: next.updatedAt, schemaVersion: 2 });
}

export async function handleLiveArtifactShare(env, auth, body, workerBase = "https://nexus-a1.apikeyakhilka.workers.dev") {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.artifactId || body.id || "").trim();
  const meta = await env.KV.get(artMetaKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (!meta) return errRes("ARTIFACT_NOT_FOUND", "Live artifact not found", 404);
  const scope = body.scope === "rw" ? "rw" : "r";
  const token = await signArtifactToken(env, id, auth.userId, scope, Math.min(Math.max(Number(body.ttlDays) || 7, 1), 90));
  return jsonRes({
    success: true, action: "artifact_live_share", artifactId: id, scope, token,
    stateUrl: `${workerBase}/artifact-state/${id}?token=${encodeURIComponent(token)}`,
    canvasUrl: meta.url, schemaVersion: 2
  });
}

export async function handleLiveArtifactDelete(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.artifactId || body.id || "").trim();
  const meta = await env.KV.get(artMetaKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (meta?.canvasId) await env.KV.delete(`canvas:${meta.canvasId}`);
  await env.KV.delete(artMetaKey(auth.userId, id));
  await env.KV.delete(artStateKey(id));
  await env.KV.delete(artEventsKey(id));
  await removeFromIndex(env.KV, artIdxKey(auth.userId), id, "id");
  return jsonRes({ success: true, action: "artifact_live_delete", deleted: id, schemaVersion: 2 });
}

/** Public CORS-enabled state endpoint called by sandboxed opaque-origin /canvas/ artifacts. */
export async function handleArtifactStateHttp(request, env, artifactId, isEvents = false) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_DEFAULT });
  const url = new URL(request.url);
  const token = request.headers.get("X-Artifact-Token") || url.searchParams.get("token") || "";
  const rec = await env.KV.get(artStateKey(artifactId), { type: "json" }).catch(() => null);
  if (!rec) return errRes("ARTIFACT_NOT_FOUND", "Artifact state not found", 404);

  const verified = await verifyArtifactToken(env, artifactId, rec.ownerUserId, token);
  if (!verified.ok) return errRes("INVALID_TOKEN", "Invalid or expired artifact token", 401);

  if (isEvents && request.method === "GET") {
    const events = await readIndex(env.KV, artEventsKey(artifactId));
    return jsonRes({ success: true, artifactId, events });
  }
  if (request.method === "GET") {
    return jsonRes({ success: true, artifactId, state: rec.state || {}, version: rec.version || 1, updatedAt: rec.updatedAt });
  }
  if (request.method === "PUT" || request.method === "POST") {
    if (verified.scope !== "rw") return errRes("READ_ONLY_TOKEN", "Write requires rw token", 403);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return errRes("INVALID_JSON", "Invalid JSON body", 400);
    if (body.ifVersion !== undefined && Number(body.ifVersion) !== Number(rec.version || 1)) {
      return errRes("VERSION_CONFLICT", "State was modified elsewhere; reload first", 409, { currentVersion: rec.version || 1, state: rec.state });
    }
    const nextState = body.patch && typeof body.patch === "object"
      ? { ...(rec.state || {}), ...body.patch }
      : (body.state && typeof body.state === "object" ? body.state : null);
    if (!nextState) return errRes("STATE_REQUIRED", "Provide state or patch object", 400);
    if (JSON.stringify(nextState).length > 65536) return errRes("STATE_TOO_LARGE", "State exceeds 64KB", 413);
    const next = { ...rec, state: nextState, version: (Number(rec.version) || 0) + 1, updatedAt: nowIso() };
    await env.KV.put(artStateKey(artifactId), JSON.stringify(next));
    await upsertIndex(env.KV, artEventsKey(artifactId), { id: uid("ev"), actor: "canvas_app", op: body.patch ? "patch" : "set", version: next.version, ts: next.updatedAt }, "id", 25);
    return jsonRes({ success: true, artifactId, state: next.state, version: next.version, updatedAt: next.updatedAt });
  }
  return errRes("METHOD_NOT_ALLOWED", "Unsupported method", 405);
}
