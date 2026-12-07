#!/usr/bin/env python3
"""Phase 20 — agents_list catalog array + agent_run jsonResponse polish."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE20_AGENTS_DX" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
start = w.find("async function handleAgentsListAction(env2, auth) {")
end = w.find('__name(handleAgentsListAction, "handleAgentsListAction");', start)
if start < 0 or end < 0:
    print("MISS list"); sys.exit(1)
new_list = r'''async function handleAgentsListAction(env2, auth) {
  // PHASE20_AGENTS_DX — client-friendly catalog
  const userAgents = [];
  try {
    if (env2.DB) {
      const result = await env2.DB.prepare("SELECT id, data FROM conversations_backup WHERE user_id = ? AND id LIKE 'agent:%'").bind(auth.userId).all();
      if (result?.results) {
        for (const row of result.results) {
          try {
            userAgents.push(JSON.parse(row.data));
          } catch (e) {
          }
        }
      }
    }
  } catch (e) {
  }
  const catalog = Object.keys(AI_AGENTS || {}).map((id) => {
    const a = AI_AGENTS[id] || {};
    return {
      id,
      name: a.name || id,
      icon: a.icon || "🤖",
      creator: a.creator || "NEXUS Team",
      blurb: String(a.prompt || "").substring(0, 120)
    };
  });
  return jsonResponse({
    success: true,
    catalog,
    systemAgents: AI_AGENTS,
    userAgents,
    total: catalog.length + (userAgents || []).length,
    actions: { run: "agent_run", schedule: "agent_schedule", jobs: "agent_jobs_list" },
    schemaVersion: 2
  });
}
'''
w = w[:start] + new_list + w[end:]
old_run = '''async function handleAgentRunAction(env2, auth, body) {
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
}'''
new_run = '''async function handleAgentRunAction(env2, auth, body) {
  // PHASE20_AGENTS_DX
  if (!auth.userId || auth.userId === "anonymous") {
    return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
  }
  const agentId = body.agent || body.agentId || body.id;
  const task = body.task || body.message || body.prompt;
  if (!agentId) return apiError("AGENT_REQUIRED", "agent id required", 400, { agents: Object.keys(AI_AGENTS || {}) });
  if (!task) return apiError("TASK_REQUIRED", "task required", 400);
  const def = typeof resolveAgentDefinition === "function" ? resolveAgentDefinition(agentId) : (AI_AGENTS && AI_AGENTS[agentId]);
  const out = await runAgentOnce(env2, auth, agentId, task, { language: body.language });
  const status = out && out.success ? 200 : 400;
  return jsonResponse({
    ...out,
    agent: agentId,
    agentName: def && def.name || agentId,
    schemaVersion: 2,
    userId: auth.userId
  }, status);
}'''
if old_run in w:
    w = w.replace(old_run, new_run, 1)
    print("run ok")
if "phase20_agents_dx" not in w:
    for m in ["phase19_integrations_dx: true", "phase18_usage_dx: true", "phase17_image_dx: true"]:
        if m in w:
            w = w.replace(m, m + ",\n    phase20_agents_dx: true", 1)
            break
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE20_AGENTS_DX" in Path("worker.ts").read_text()
