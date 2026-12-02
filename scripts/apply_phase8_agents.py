#!/usr/bin/env python3
"""Phase 8 — agent_run + scheduled jobs + cron. No model/MCP/code-chain break."""
from pathlib import Path
import sys

w = Path("worker.ts").read_text(encoding="utf-8")
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
if "PHASE8_AGENTS" in w:
    print("already"); sys.exit(0)

changes = 0

anchor = "async function handleAgentsListAction(env2, auth) {"
helpers = r'''// PHASE8_AGENTS — run agents + schedule background jobs
function resolveAgentDefinition(agentId) {
  if (!agentId) return null;
  const id = String(agentId).trim().toLowerCase();
  if (AI_AGENTS && AI_AGENTS[id]) return { id, ...AI_AGENTS[id] };
  for (const key of Object.keys(AI_AGENTS || {})) {
    if (key === id || (AI_AGENTS[key].name || "").toLowerCase() === id) {
      return { id: key, ...AI_AGENTS[key] };
    }
  }
  return null;
}
__name(resolveAgentDefinition, "resolveAgentDefinition");

async function runAgentOnce(env2, auth, agentId, task, options) {
  const agent = resolveAgentDefinition(agentId);
  if (!agent) {
    return { success: false, error: "Unknown agent", code: "UNKNOWN_AGENT", agents: Object.keys(AI_AGENTS || {}) };
  }
  const taskText = String(task || "").trim();
  if (!taskText) {
    return { success: false, error: "task required", code: "TASK_REQUIRED" };
  }
  const agentPrompt = (agent.prompt || "") + "\n\nYou are the agent **" + agent.name + "**. Complete the user task carefully.";
  const result = await quantumResponse(env2, taskText, "", {}, {
    isAgentChat: true,
    agentPrompt,
    isPremium: !!(auth && auth.isPremium),
    userId: (auth && auth.userId) || "anonymous",
    targetLanguage: (options && options.language) || "en",
    includeRelatedQuestions: false
  });
  return {
    success: true,
    agent: { id: agent.id, name: agent.name, icon: agent.icon },
    response: result.response,
    model: result.model,
    thinking_steps: result.thinking_steps || [],
    sources: result.sources || [],
    artifact: result.artifact || null,
    latency: result.latency,
    intent: "agent_run"
  };
}
__name(runAgentOnce, "runAgentOnce");

async function scheduleAgentJob(env2, userId, agentId, task, runAtMs) {
  const id = "ajob_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
  const job = {
    id,
    userId,
    agentId,
    task: String(task).substring(0, 4000),
    runAt: runAtMs,
    status: "scheduled",
    createdAt: Date.now()
  };
  await env2.KV.put("agent_job:" + id, JSON.stringify(job), { expirationTtl: 60 * 60 * 24 * 30 });
  try {
    const idxKey = "agent_jobs_idx:" + userId;
    const idx = await env2.KV.get(idxKey, { type: "json" }) || [];
    const next = [id, ...(Array.isArray(idx) ? idx : [])].slice(0, 50);
    await env2.KV.put(idxKey, JSON.stringify(next), { expirationTtl: 60 * 60 * 24 * 30 });
  } catch (_) {}
  return job;
}
__name(scheduleAgentJob, "scheduleAgentJob");

async function checkAgentJobs(env2) {
  try {
    const list = await env2.KV.list({ prefix: "agent_job:" });
    const now = Date.now();
    for (const key of list.keys || []) {
      try {
        const job = await env2.KV.get(key.name, { type: "json" });
        if (!job || job.status !== "scheduled" || !job.runAt || job.runAt > now) continue;
        job.status = "running";
        await env2.KV.put(key.name, JSON.stringify(job));
        const auth = { userId: job.userId, isPremium: false, plan: "free" };
        const out = await runAgentOnce(env2, auth, job.agentId, job.task, {});
        job.status = out.success ? "done" : "failed";
        job.finishedAt = Date.now();
        job.resultPreview = String(out.response || out.error || "").substring(0, 500);
        await env2.KV.put(key.name, JSON.stringify(job), { expirationTtl: 60 * 60 * 24 * 14 });
        if (out.success && out.response) {
          await env2.KV.put(
            "pending_notification:" + job.userId,
            "Agent **" + job.agentId + "** finished:\n" + String(out.response).substring(0, 1500),
            { expirationTtl: 60 * 60 * 24 * 7 }
          );
        }
        console.log("PHASE8 agent job", job.id, job.status);
      } catch (eJob) {
        console.error("agent job fail", eJob && eJob.message);
      }
    }
  } catch (e) {
    console.error("checkAgentJobs", e && e.message);
  }
}
__name(checkAgentJobs, "checkAgentJobs");

async function handleAgentRunAction(env2, auth, body) {
  if (!auth.userId || auth.userId === "anonymous") {
    return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  }
  const agentId = body.agent || body.agentId || body.id;
  const task = body.task || body.message || body.prompt;
  const out = await runAgentOnce(env2, auth, agentId, task, { language: body.language });
  return new Response(JSON.stringify({ ...out, schemaVersion: 2, requestId: newRequestId(), userId: auth.userId }), {
    status: out.success ? 200 : 400,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" }
  });
}
__name(handleAgentRunAction, "handleAgentRunAction");

async function handleAgentScheduleAction(env2, auth, body) {
  if (!auth.userId || auth.userId === "anonymous") {
    return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  }
  const agentId = body.agent || body.agentId;
  const task = body.task || body.message;
  if (!resolveAgentDefinition(agentId)) {
    return apiError("UNKNOWN_AGENT", "Unknown agent", 400, { agents: Object.keys(AI_AGENTS || {}) });
  }
  if (!task) return apiError("TASK_REQUIRED", "task required", 400);
  let runAt = Date.now() + 5 * 60 * 1000;
  if (body.runAt) {
    const t = Date.parse(body.runAt);
    if (!isNaN(t)) runAt = t;
  } else if (body.inMinutes) {
    runAt = Date.now() + Number(body.inMinutes) * 60 * 1000;
  } else if (body.timeText && typeof parseChatGPTTime === "function") {
    runAt = parseChatGPTTime(String(body.timeText));
  }
  const job = await scheduleAgentJob(env2, auth.userId, String(agentId).toLowerCase(), task, runAt);
  return new Response(JSON.stringify({
    success: true,
    job,
    runAtIso: new Date(runAt).toISOString(),
    schemaVersion: 2
  }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}
__name(handleAgentScheduleAction, "handleAgentScheduleAction");

async function handleAgentJobsListAction(env2, auth) {
  if (!auth.userId || auth.userId === "anonymous") {
    return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  }
  const idx = await env2.KV.get("agent_jobs_idx:" + auth.userId, { type: "json" }) || [];
  const jobs = [];
  for (const id of (Array.isArray(idx) ? idx : []).slice(0, 30)) {
    const j = await env2.KV.get("agent_job:" + id, { type: "json" });
    if (j) jobs.push(j);
  }
  return new Response(JSON.stringify({ success: true, jobs, total: jobs.length, schemaVersion: 2 }), {
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" }
  });
}
__name(handleAgentJobsListAction, "handleAgentJobsListAction");

async function handleAgentsListAction(env2, auth) {
'''

if anchor in w:
    w = w.replace(anchor, helpers, 1)
    changes += 1
    print("1 helpers")
else:
    print("MISS 1")

old_case = '''    case "agents_list":
      return await handleAgentsListAction(env2, auth);'''
new_case = '''    case "agents_list":
      return await handleAgentsListAction(env2, auth);
    case "agent_run":
      return await handleAgentRunAction(env2, auth, body);
    case "agent_schedule":
      return await handleAgentScheduleAction(env2, auth, body);
    case "agent_jobs_list":
      return await handleAgentJobsListAction(env2, auth);'''
if old_case in w:
    w = w.replace(old_case, new_case, 1)
    changes += 1
    print("2 cases")
else:
    print("MISS 2")

old_sched = '''    await checkReminders(env2);
    await sendDailyStats2026(env2);'''
new_sched = '''    await checkReminders(env2);
    // PHASE8_AGENTS
    if (typeof checkAgentJobs === "function") {
      await checkAgentJobs(env2);
    }
    await sendDailyStats2026(env2);'''
if old_sched in w:
    w = w.replace(old_sched, new_sched, 1)
    changes += 1
    print("3 scheduled")
else:
    print("MISS 3")

old_list_ret = '''  return new Response(JSON.stringify({ systemAgents: AI_AGENTS, userAgents }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}
__name(handleAgentsListAction, "handleAgentsListAction");'''
new_list_ret = '''  return new Response(JSON.stringify({
    systemAgents: AI_AGENTS,
    userAgents,
    actions: { run: "agent_run", schedule: "agent_schedule", jobs: "agent_jobs_list" },
    schemaVersion: 2
  }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}
__name(handleAgentsListAction, "handleAgentsListAction");'''
if old_list_ret in w:
    w = w.replace(old_list_ret, new_list_ret, 1)
    changes += 1
    print("4 list enrich")
else:
    print("MISS 4")

Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE", changes)
if changes < 3:
    sys.exit(1)
