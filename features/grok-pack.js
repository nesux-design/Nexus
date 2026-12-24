/**
 * NEXUS Frontier v2 — Grok-class feature pack:
 *   #2 Custom Multi-Bot Personas + Bot-to-Bot Handoff (with edit history & rollback)
 *   #3 Living Wiki / Knowledge Pages (Grokipedia-style, cited, versioned, shareable)
 *   #4 Rich Structured Action Cards (shopping, places, travel, compare + reactions)
 *   #5 Smart Telegram Group @Bot Mode (thread buffer, auto step-back, voice clips, follow-ups)
 *   #6 Multi-Ref Image Editing (up to 5 refs, region edit, remove_bg, Gemini native + CF AI fallback)
 */

import {
  nowIso, uid, slugify, userOk, jsonRes, errRes, safeParseJson,
  escapeHtml, safeJsonForScript, safeUrl, sanitizeText,
  upsertIndex, removeFromIndex, readIndex, computeLineDiff,
  lexicalScore, constantTimeEqual, b64ToBytes, bytesToB64, stripDataUrlPrefix
} from "./utils.js";

// ═══════════════════════════════════════════════════════════════════════════
// #2 CUSTOM MULTI-BOT PERSONAS + BOT-TO-BOT HANDOFF
// ═══════════════════════════════════════════════════════════════════════════

function botKey(userId, botId) { return `bot:${userId}:${botId}`; }
function botIdxKey(userId) { return `bots:user:${userId}`; }
function botHistKey(userId, botId) { return `bot_hist:${userId}:${botId}`; }
function botMemKey(userId, botId) { return `bot_mem:${userId}:${botId}`; }
function botHandoffsKey(userId) { return `bot_handoffs:${userId}`; }

export async function findBotByHandleOrId(kv, userId, ref) {
  if (!userId || !ref) return null;
  const clean = String(ref).trim().replace(/^@/, "").toLowerCase();
  if (!clean) return null;
  const direct = await kv.get(botKey(userId, slugify(clean)), { type: "json" }).catch(() => null);
  if (direct) return direct;
  const idx = await readIndex(kv, botIdxKey(userId));
  const match = idx.find((b) =>
    b && (String(b.id).toLowerCase() === clean || String(b.handle || "").toLowerCase() === clean || slugify(b.name) === slugify(clean))
  );
  if (!match) return null;
  return await kv.get(botKey(userId, match.id), { type: "json" }).catch(() => null);
}

export async function handleBotSave(env, auth, body, isUpdate = false) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const name = sanitizeText(body.name || "", 80);
  const rawId = body.botId || body.id || "";
  const id = rawId ? slugify(rawId, 40) : slugify(name, 40);
  if (!isUpdate && !name) return errRes("BOT_NAME_REQUIRED", "name is required", 400);
  if (isUpdate && !rawId && !name) return errRes("BOT_ID_REQUIRED", "botId or name is required", 400);

  const existing = await env.KV.get(botKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (isUpdate && !existing) return errRes("BOT_NOT_FOUND", `No bot found for '${id}'`, 404);

  const now = nowIso();
  const instructions = sanitizeText(
    body.instructions !== undefined ? body.instructions : (existing?.instructions || ""),
    8000
  );
  if (!instructions) return errRes("BOT_INSTRUCTIONS_REQUIRED", "instructions are required", 400);

  const handle = slugify(
    String(body.handle || existing?.handle || name || id).replace(/^@/, ""),
    28
  );
  const version = existing ? (Number(existing.version) || 1) + 1 : 1;
  const bot = {
    id,
    userId: auth.userId,
    handle,
    name: name || existing?.name || id,
    avatarEmoji: sanitizeText(body.avatarEmoji || existing?.avatarEmoji || "🤖", 8),
    role: sanitizeText(body.role !== undefined ? body.role : (existing?.role || "Specialist Assistant"), 120),
    description: sanitizeText(body.description !== undefined ? body.description : (existing?.description || ""), 400),
    instructions,
    style: sanitizeText(body.style || existing?.style || "normal", 24),
    effort: ["low", "medium", "high", "xhigh"].includes(String(body.effort || existing?.effort || "medium").toLowerCase())
      ? String(body.effort || existing?.effort || "medium").toLowerCase()
      : "medium",
    toolScope: Array.isArray(body.toolScope)
      ? body.toolScope.slice(0, 20).map((t) => sanitizeText(t, 40)).filter(Boolean)
      : (existing?.toolScope || []),
    skills: Array.isArray(body.skills)
      ? body.skills.slice(0, 12).map((s) => slugify(s, 40)).filter(Boolean)
      : (existing?.skills || []),
    handoffKeywords: Array.isArray(body.handoffKeywords)
      ? body.handoffKeywords.slice(0, 16).map((k) => sanitizeText(k, 32).toLowerCase()).filter(Boolean)
      : (existing?.handoffKeywords || []),
    autoFollowUp: body.autoFollowUp !== undefined ? !!body.autoFollowUp : !!existing?.autoFollowUp,
    shareContextWithBots: body.shareContextWithBots !== undefined ? body.shareContextWithBots !== false : (existing?.shareContextWithBots !== false),
    version,
    editedBy: sanitizeText(body.editedBy || "user", 24),
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };

  const diffInfo = existing
    ? computeLineDiff(existing.instructions || "", bot.instructions || "")
    : { diff: "", additions: bot.instructions.split("\n").length, deletions: 0, summary: "initial version" };

  const hist = await readIndex(env.KV, botHistKey(auth.userId, id));
  const snap = {
    version,
    name: bot.name,
    role: bot.role,
    handle: bot.handle,
    instructions: bot.instructions,
    style: bot.style,
    effort: bot.effort,
    toolScope: bot.toolScope,
    editedBy: bot.editedBy,
    diffSummary: diffInfo.summary,
    diff: diffInfo.diff,
    savedAt: now
  };
  await env.KV.put(botHistKey(auth.userId, id), JSON.stringify([snap, ...hist].slice(0, 20)));
  await env.KV.put(botKey(auth.userId, id), JSON.stringify(bot));
  await upsertIndex(env.KV, botIdxKey(auth.userId), {
    id, handle: bot.handle, name: bot.name, avatarEmoji: bot.avatarEmoji,
    role: bot.role, description: bot.description, handoffKeywords: bot.handoffKeywords,
    version, updatedAt: now
  }, "id", 40);

  return jsonRes({ success: true, action: isUpdate ? "bot_update" : "bot_create", bot, diff: diffInfo, schemaVersion: 2 });
}

export async function handleBotList(env, auth) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const bots = await readIndex(env.KV, botIdxKey(auth.userId));
  return jsonRes({ success: true, action: "bot_list", bots, total: bots.length, schemaVersion: 2 });
}

export async function handleBotGet(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const bot = await findBotByHandleOrId(env.KV, auth.userId, body.botId || body.id || body.handle);
  if (!bot) return errRes("BOT_NOT_FOUND", "Bot not found", 404);
  const mem = await readIndex(env.KV, botMemKey(auth.userId, bot.id));
  return jsonRes({ success: true, action: "bot_get", bot, recentMemoryCount: mem.length, schemaVersion: 2 });
}

export async function handleBotDelete(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const bot = await findBotByHandleOrId(env.KV, auth.userId, body.botId || body.id || body.handle);
  const id = bot ? bot.id : slugify(body.botId || body.id || body.handle);
  await env.KV.delete(botKey(auth.userId, id));
  await env.KV.delete(botHistKey(auth.userId, id));
  await env.KV.delete(botMemKey(auth.userId, id));
  await removeFromIndex(env.KV, botIdxKey(auth.userId), id, "id");
  return jsonRes({ success: true, action: "bot_delete", deleted: id, schemaVersion: 2 });
}

export async function handleBotHistory(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const bot = await findBotByHandleOrId(env.KV, auth.userId, body.botId || body.id || body.handle);
  if (!bot) return errRes("BOT_NOT_FOUND", "Bot not found", 404);
  const history = await readIndex(env.KV, botHistKey(auth.userId, bot.id));
  return jsonRes({ success: true, action: "bot_history", botId: bot.id, currentVersion: bot.version, history, schemaVersion: 2 });
}

export async function handleBotRollback(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const bot = await findBotByHandleOrId(env.KV, auth.userId, body.botId || body.id || body.handle);
  if (!bot) return errRes("BOT_NOT_FOUND", "Bot not found", 404);
  const targetVersion = Number(body.version);
  const history = await readIndex(env.KV, botHistKey(auth.userId, bot.id));
  const snap = history.find((h) => Number(h.version) === targetVersion);
  if (!snap) return errRes("VERSION_NOT_FOUND", `Version ${targetVersion} not found`, 404);
  return await handleBotSave(env, auth, {
    botId: bot.id,
    name: snap.name || bot.name,
    role: snap.role || bot.role,
    handle: snap.handle || bot.handle,
    instructions: snap.instructions,
    style: snap.style,
    effort: snap.effort,
    toolScope: snap.toolScope,
    editedBy: `rollback:v${targetVersion}`
  }, true);
}

export async function resolveBotFromMessage(env, userId, message) {
  const m = String(message || "").trim();
  const match = m.match(/^@([a-zA-Z0-9_-]{2,28})\b\s*([\s\S]*)$/);
  if (!match) return null;
  const bot = await findBotByHandleOrId(env.KV, userId, match[1]);
  if (!bot) return null;
  return { bot, strippedMessage: match[2].trim() || m };
}

export async function buildBotPromptPrefix(env, userId, bot, includePeerContext = true) {
  const parts = [
    `## Active Persona Bot: ${bot.avatarEmoji} ${bot.name} (@${bot.handle})`,
    `Role: ${bot.role}`,
    `Instructions:\n${bot.instructions}`
  ];
  const ownMem = await readIndex(env.KV, botMemKey(userId, bot.id));
  if (ownMem.length) {
    parts.push("Recent bot memory:\n" + ownMem.slice(0, 6).map((m) => `- ${m.summary}`).join("\n"));
  }
  if (includePeerContext && bot.shareContextWithBots !== false) {
    const handoffs = await readIndex(env.KV, botHandoffsKey(userId));
    const relevant = handoffs.filter((h) => h && (h.toBotId === bot.id || h.fromBotId === bot.id)).slice(0, 3);
    if (relevant.length) {
      parts.push("Recent bot handoff context:\n" + relevant.map((h) => `[${h.fromHandle} → ${h.toHandle}] ${h.task}: ${String(h.summary || "").slice(0, 260)}`).join("\n"));
    }
  }
  return parts.join("\n\n");
}

export async function recordBotMemoryTurn(env, userId, botId, userMsg, aiReply) {
  const entry = {
    id: uid("bm"),
    summary: `U: ${sanitizeText(userMsg, 140)} | A: ${sanitizeText(aiReply, 180)}`,
    ts: nowIso()
  };
  await upsertIndex(env.KV, botMemKey(userId, botId), entry, "id", 25);
}

export async function handleBotChat(env, auth, body, deps) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const bot = await findBotByHandleOrId(env.KV, auth.userId, body.botId || body.id || body.handle);
  if (!bot) return errRes("BOT_NOT_FOUND", "Bot not found", 404);
  const message = sanitizeText(body.message || body.prompt || "", 6000);
  if (!message) return errRes("EMPTY_MESSAGE", "message is required", 400);

  const prefix = await buildBotPromptPrefix(env, auth.userId, bot, body.includePeerContext !== false);
  const fullPrompt = `${prefix}\n\n---\nUser message:\n${message}`;
  const aiOut = await deps.runLLM(fullPrompt, [
    { role: "system", content: prefix },
    { role: "user", content: message }
  ], {
    webSearch: body.useWebSearch === true,
    priority: bot.effort === "high" || bot.effort === "xhigh" ? "quality" : "balanced",
    taskType: /code|coder|dev|eng/i.test(bot.role + " " + bot.handle) ? "code" : "general"
  });
  const reply = String(aiOut?.response || "");
  await recordBotMemoryTurn(env, auth.userId, bot.id, message, reply);

  return jsonRes({
    success: true,
    action: "bot_chat",
    bot: { id: bot.id, handle: bot.handle, name: bot.name, avatarEmoji: bot.avatarEmoji, role: bot.role, version: bot.version },
    response: reply,
    model: aiOut?.model || "auto",
    sources: aiOut?.sources || [],
    schemaVersion: 2
  });
}

export async function handleBotHandoff(env, auth, body, deps) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const task = sanitizeText(body.task || body.message || body.prompt || "", 4000);
  if (!task) return errRes("TASK_REQUIRED", "task is required", 400);

  const allBots = await readIndex(env.KV, botIdxKey(auth.userId));
  if (!allBots.length) return errRes("NO_BOTS", "Create at least one bot first", 400);

  const fromBot = body.fromBotId || body.from
    ? await findBotByHandleOrId(env.KV, auth.userId, body.fromBotId || body.from)
    : null;

  let toBot = body.toBotId || body.to
    ? await findBotByHandleOrId(env.KV, auth.userId, body.toBotId || body.to)
    : null;

  let selectionReason = "explicit";
  if (!toBot) {
    const candidates = allBots.filter((b) => !fromBot || b.id !== fromBot.id);
    if (!candidates.length) return errRes("TARGET_BOT_REQUIRED", "No target bot available for handoff", 400);
    // Deterministic score across role/description/keywords
    let best = candidates[0];
    let bestScore = -1;
    for (const c of candidates) {
      const hay = `${c.name} ${c.handle} ${c.role} ${c.description || ""} ${(c.handoffKeywords || []).join(" ")}`;
      const sc = lexicalScore(task, hay);
      if (sc > bestScore) { bestScore = sc; best = c; }
    }
    toBot = await env.KV.get(botKey(auth.userId, best.id), { type: "json" }).catch(() => null);
    selectionReason = bestScore > 0 ? `auto_match(score=${bestScore.toFixed(2)})` : "auto_fallback_first_peer";
  }
  if (!toBot) return errRes("TARGET_BOT_NOT_FOUND", "Target bot not found", 404);

  const priorWork = fromBot
    ? (await readIndex(env.KV, botMemKey(auth.userId, fromBot.id))).slice(0, 4).map((m) => m.summary).join("\n")
    : sanitizeText(body.context || "", 2000);

  const prefix = await buildBotPromptPrefix(env, auth.userId, toBot, true);
  const handoffPrompt = `${prefix}\n\n## Handoff from ${fromBot ? `${fromBot.name} (@${fromBot.handle})` : "user"}\nPrior context:\n${priorWork || "(none)"}\n\nTask to take over:\n${task}\n\nAcknowledge the handoff in one short line and deliver the concrete result.`;

  const aiOut = await deps.runLLM(handoffPrompt, [
    { role: "system", content: prefix },
    { role: "user", content: handoffPrompt }
  ], { webSearch: body.useWebSearch === true, priority: "quality" });

  const reply = String(aiOut?.response || "");
  const record = {
    id: uid("ho"),
    fromBotId: fromBot?.id || "user",
    fromHandle: fromBot ? `@${fromBot.handle}` : "user",
    toBotId: toBot.id,
    toHandle: `@${toBot.handle}`,
    task: task.slice(0, 300),
    summary: reply.slice(0, 500),
    selectionReason,
    ts: nowIso()
  };
  await upsertIndex(env.KV, botHandoffsKey(auth.userId), record, "id", 30);
  await recordBotMemoryTurn(env, auth.userId, toBot.id, `[handoff from ${record.fromHandle}] ${task}`, reply);

  return jsonRes({
    success: true,
    action: "bot_handoff",
    handoff: record,
    toBot: { id: toBot.id, handle: toBot.handle, name: toBot.name, role: toBot.role },
    response: reply,
    model: aiOut?.model || "auto",
    schemaVersion: 2
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// #3 LIVING WIKI / KNOWLEDGE PAGES (Grokipedia-style)
// ═══════════════════════════════════════════════════════════════════════════

function wikiKey(userId, wikiId) { return `wiki:${userId}:${wikiId}`; }
function wikiIdxKey(userId) { return `wikis:user:${userId}`; }
function wikiShareKey(token) { return `wiki_share:${token}`; }

function renderWikiMarkdown(wiki) {
  const lines = [
    `# ${wiki.title}`,
    wiki.subtitle ? `*${wiki.subtitle}*` : "",
    "",
    `> **Summary:** ${wiki.summary}`,
    `> *Version v${wiki.version} · Updated ${String(wiki.updatedAt).slice(0, 16).replace("T", " ")} UTC${wiki.autoRefresh ? " · Auto-refresh ON" : ""}*`,
    ""
  ];
  if (Array.isArray(wiki.keyFacts) && wiki.keyFacts.length) {
    lines.push("## Key Facts", "| Fact | Value |", "| --- | --- |");
    for (const f of wiki.keyFacts) {
      lines.push(`| ${String(f.label || "").replace(/\|/g, "\\|")} | ${String(f.value || "").replace(/\|/g, "\\|")} |`);
    }
    lines.push("");
  }
  if (Array.isArray(wiki.sections)) {
    for (const s of wiki.sections) {
      lines.push(`## ${s.heading}`, s.content || "", "");
    }
  }
  if (Array.isArray(wiki.sources) && wiki.sources.length) {
    lines.push("## Sources");
    wiki.sources.forEach((src, i) => {
      lines.push(`${i + 1}. [${src.title || src.url}](${src.url})`);
    });
  }
  return lines.filter((x) => x !== undefined).join("\n");
}

export function renderWikiPublicHtml(wiki) {
  const toc = (wiki.sections || []).map((s, i) => `<a href="#sec-${i}">${escapeHtml(s.heading)}</a>`).join("");
  const facts = (wiki.keyFacts || []).map((f) =>
    `<tr><th>${escapeHtml(f.label)}</th><td>${escapeHtml(f.value)}</td></tr>`
  ).join("");
  const sections = (wiki.sections || []).map((s, i) =>
    `<section id="sec-${i}"><h2>${escapeHtml(s.heading)}</h2><div class="prose">${escapeHtml(s.content).replace(/\n\n/g, "</p><p>").replace(/\n/g, "<br>")}</div></section>`
  ).join("");
  const sources = (wiki.sources || []).map((s, i) => {
    const u = safeUrl(s.url);
    return `<li>${u ? `<a href="${escapeHtml(u)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.title || u)}</a>` : escapeHtml(s.title || "")}</li>`;
  }).join("");
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(wiki.title)} — NEXUS Wiki</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#0a0f1c;color:#e5e7eb;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;line-height:1.65}
.wrap{max-width:980px;margin:0 auto;padding:28px 20px;display:grid;grid-template-columns:220px 1fr;gap:28px}
@media(max-width:760px){.wrap{grid-template-columns:1fr}.toc{position:static}}
.toc{position:sticky;top:20px;align-self:start;background:#111827;border:1px solid #1f2937;border-radius:14px;padding:16px}
.toc h3{margin:0 0 10px;font-size:12px;text-transform:uppercase;letter-spacing:.1em;color:#818cf8}
.toc a{display:block;color:#cbd5e1;text-decoration:none;font-size:13px;padding:5px 0;border-bottom:1px solid #1f293744}
.toc a:hover{color:#fff}
article{min-width:0}
.badge{display:inline-block;font-size:11px;padding:3px 9px;border-radius:99px;background:#1e293b;color:#a5b4fc;border:1px solid #334155;margin-bottom:10px}
h1{margin:0 0 6px;font-size:clamp(26px,4vw,38px);line-height:1.15;color:#f8fafc}
.sub{color:#94a3b8;margin:0 0 18px;font-size:15px}
.summary{background:#111827;border-left:3px solid #6366f1;padding:14px 16px;border-radius:8px;margin:0 0 22px;color:#e2e8f0}
table{width:100%;border-collapse:collapse;margin:14px 0 24px;background:#0f172a;border-radius:10px;overflow:hidden;border:1px solid #1f2937}
th,td{text-align:left;padding:9px 12px;border-bottom:1px solid #1f2937;font-size:13px}
th{color:#94a3b8;width:34%;font-weight:600}
section{margin:26px 0}h2{font-size:21px;color:#f1f5f9;border-bottom:1px solid #1f2937;padding-bottom:6px}
.prose{color:#d1d5db;font-size:15px}
.sources ol{padding-left:20px}.sources a{color:#7dd3fc}
</style></head><body><div class="wrap">
<aside class="toc"><h3>Contents</h3><a href="#top">Overview</a>${toc}${sources ? '<a href="#sources">Sources</a>' : ""}</aside>
<article id="top">
<span class="badge">NEXUS Living Wiki · v${escapeHtml(wiki.version)} · Updated ${escapeHtml(String(wiki.updatedAt || "").slice(0, 10))}</span>
<h1>${escapeHtml(wiki.title)}</h1>
${wiki.subtitle ? `<p class="sub">${escapeHtml(wiki.subtitle)}</p>` : ""}
<div class="summary">${escapeHtml(wiki.summary)}</div>
${facts ? `<table><tbody>${facts}</tbody></table>` : ""}
${sections}
${sources ? `<section id="sources" class="sources"><h2>Sources</h2><ol>${sources}</ol></section>` : ""}
</article></div></body></html>`;
}

async function synthesizeWikiContent(topic, notes, sourcesText, deps, existingWiki = null) {
  const modeHint = existingWiki
    ? `Update this existing Living Wiki article by integrating the NEW information while preserving accurate existing sections.\nExisting article JSON:\n${JSON.stringify({ title: existingWiki.title, summary: existingWiki.summary, keyFacts: existingWiki.keyFacts, sections: existingWiki.sections }).slice(0, 6000)}`
    : "Create a crisp, encyclopedic Living Wiki article (Wikipedia/Grokipedia caliber, zero fluff, factually grounded).";

  const prompt = `${modeHint}

Topic: ${topic}
${notes ? `Additional user notes / updates:\n${notes}\n` : ""}
${sourcesText ? `Live research & source snippets (cite inline like [1], [2] matching source order):\n${sourcesText.slice(0, 6000)}\n` : ""}

Return ONLY valid JSON:
{"title":"...","subtitle":"...","summary":"2-3 sentence executive summary","keyFacts":[{"label":"...","value":"..."}],"sections":[{"heading":"...","content":"clear well-structured paragraphs with [1] citations where grounded"}]}
Provide 4-6 sections and 4-8 keyFacts. Never invent facts or URLs.`;

  const aiOut = await deps.runLLM(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "quality" });
  const parsed = safeParseJson(aiOut?.response, null);
  if (parsed && Array.isArray(parsed.sections) && parsed.sections.length) {
    return { parsed, model: aiOut?.model || "auto" };
  }
  return {
    parsed: {
      title: existingWiki?.title || topic,
      subtitle: existingWiki?.subtitle || "Living knowledge page",
      summary: sanitizeText(String(aiOut?.response || notes || topic), 400),
      keyFacts: existingWiki?.keyFacts || [{ label: "Topic", value: topic }],
      sections: [{ heading: "Overview", content: String(aiOut?.response || notes || `Initial wiki entry for ${topic}.`).slice(0, 4000) }]
    },
    model: aiOut?.model || "fallback"
  };
}

export async function handleWikiCreate(env, auth, body, deps) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const topic = sanitizeText(body.topic || body.title || body.query || "", 160);
  if (!topic) return errRes("TOPIC_REQUIRED", "topic or title is required", 400);

  const notes = sanitizeText(body.notes || body.content || "", 10000);
  let sources = Array.isArray(body.sources) ? body.sources.slice(0, 12) : [];
  let researchText = "";
  if (body.useResearch !== false && deps.search) {
    try {
      const sr = await deps.search(topic);
      if (sr?.content) researchText = String(sr.content).slice(0, 5000);
      if (Array.isArray(sr?.sources) && sr.sources.length) {
        sources = sr.sources.slice(0, 10).map((s) => ({ title: s.title || s.name || s.url, url: s.url || s.link || "" })).filter((s) => safeUrl(s.url));
      }
    } catch {}
  }

  const { parsed, model } = await synthesizeWikiContent(topic, notes, researchText, deps, null);
  const id = body.wikiId ? slugify(body.wikiId, 48) : `${slugify(topic, 32)}-${uid("").slice(0, 5)}`;
  const now = nowIso();
  const wiki = {
    id,
    userId: auth.userId,
    title: sanitizeText(body.title || parsed.title || topic, 120),
    subtitle: sanitizeText(parsed.subtitle || "", 200),
    summary: sanitizeText(parsed.summary || "", 800),
    keyFacts: Array.isArray(parsed.keyFacts) ? parsed.keyFacts.slice(0, 12) : [],
    sections: Array.isArray(parsed.sections) ? parsed.sections.slice(0, 12) : [],
    sources,
    tags: Array.isArray(body.tags) ? body.tags.slice(0, 10).map((t) => sanitizeText(t, 24)) : [],
    autoRefresh: body.autoRefresh === true,
    refreshIntervalHours: Math.min(Math.max(Number(body.refreshIntervalHours) || 24, 6), 168),
    nextRefreshAt: body.autoRefresh === true ? Date.now() + (Math.min(Math.max(Number(body.refreshIntervalHours) || 24, 6), 168) * 3600000) : null,
    shareToken: null,
    version: 1,
    history: [],
    createdAt: now,
    updatedAt: now
  };
  const markdown = renderWikiMarkdown(wiki);
  wiki.history = [{ version: 1, summary: "Initial edition", diffSummary: "created", snapshot: { title: wiki.title, subtitle: wiki.subtitle, summary: wiki.summary, keyFacts: wiki.keyFacts, sections: wiki.sections, sources: wiki.sources }, updatedAt: now }];
  await env.KV.put(wikiKey(auth.userId, id), JSON.stringify(wiki));
  await upsertIndex(env.KV, wikiIdxKey(auth.userId), { id, title: wiki.title, subtitle: wiki.subtitle, version: 1, autoRefresh: wiki.autoRefresh, sourceCount: sources.length, updatedAt: now }, "id", 50);

  if (wiki.autoRefresh) {
    await upsertIndex(env.KV, "wiki:auto_refresh_index", { key: `${auth.userId}:${id}`, userId: auth.userId, wikiId: id, nextRefreshAt: wiki.nextRefreshAt }, "key", 100);
  }

  return jsonRes({ success: true, action: "wiki_create", wiki: { ...wiki, history: wiki.history.map(({ snapshot, ...h }) => h) }, response: markdown, model, schemaVersion: 2 });
}

export async function handleWikiUpdate(env, auth, body, deps) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.wikiId || body.id || "").trim();
  if (!id) return errRes("WIKI_ID_REQUIRED", "wikiId is required", 400);
  const wiki = await env.KV.get(wikiKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (!wiki) return errRes("WIKI_NOT_FOUND", "Wiki page not found", 404);

  const prevMd = renderWikiMarkdown(wiki);
  const notes = sanitizeText(body.notes || body.update || body.content || body.prompt || "", 10000);
  let researchText = "";
  let nextSources = Array.isArray(wiki.sources) ? [...wiki.sources] : [];
  if (body.useResearch === true && deps.search) {
    try {
      const sr = await deps.search(`${wiki.title} ${notes.slice(0, 80)} latest update`);
      if (sr?.content) researchText = String(sr.content).slice(0, 5000);
      if (Array.isArray(sr?.sources)) {
        const seen = new Set(nextSources.map((s) => s.url));
        for (const s of sr.sources.slice(0, 8)) {
          const u = safeUrl(s.url || s.link);
          if (u && !seen.has(u)) { seen.add(u); nextSources.push({ title: s.title || s.name || u, url: u }); }
        }
        nextSources = nextSources.slice(-15);
      }
    } catch {}
  }

  const { parsed, model } = await synthesizeWikiContent(wiki.title, notes, researchText, deps, wiki);
  const now = nowIso();
  const nextVersion = (Number(wiki.version) || 1) + 1;
  wiki.title = sanitizeText(body.title || parsed.title || wiki.title, 120);
  wiki.subtitle = sanitizeText(parsed.subtitle || wiki.subtitle, 200);
  wiki.summary = sanitizeText(parsed.summary || wiki.summary, 800);
  if (Array.isArray(parsed.keyFacts) && parsed.keyFacts.length) wiki.keyFacts = parsed.keyFacts.slice(0, 12);
  if (Array.isArray(parsed.sections) && parsed.sections.length) wiki.sections = parsed.sections.slice(0, 12);
  wiki.sources = nextSources;
  wiki.version = nextVersion;
  wiki.updatedAt = now;

  const newMd = renderWikiMarkdown(wiki);
  const diff = computeLineDiff(prevMd, newMd);
  wiki.history = [
    { version: nextVersion, summary: sanitizeText(body.reason || notes.slice(0, 100) || "Updated wiki", 140), diffSummary: diff.summary, diff: diff.diff, snapshot: { title: wiki.title, subtitle: wiki.subtitle, summary: wiki.summary, keyFacts: wiki.keyFacts, sections: wiki.sections, sources: wiki.sources }, updatedAt: now },
    ...(Array.isArray(wiki.history) ? wiki.history : [])
  ].slice(0, 12);

  await env.KV.put(wikiKey(auth.userId, id), JSON.stringify(wiki));
  if (wiki.shareToken) {
    await env.KV.put(wikiShareKey(wiki.shareToken), JSON.stringify({ userId: auth.userId, wikiId: id, title: wiki.title, subtitle: wiki.subtitle, summary: wiki.summary, keyFacts: wiki.keyFacts, sections: wiki.sections, sources: wiki.sources, version: wiki.version, updatedAt: now }));
  }
  await upsertIndex(env.KV, wikiIdxKey(auth.userId), { id, title: wiki.title, subtitle: wiki.subtitle, version: nextVersion, autoRefresh: !!wiki.autoRefresh, sourceCount: wiki.sources.length, updatedAt: now }, "id", 50);

  return jsonRes({ success: true, action: "wiki_update", wiki: { ...wiki, history: wiki.history.map(({ snapshot, ...h }) => h) }, diff, response: newMd, model, schemaVersion: 2 });
}

export async function handleWikiList(env, auth) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const wikis = await readIndex(env.KV, wikiIdxKey(auth.userId));
  return jsonRes({ success: true, action: "wiki_list", wikis, total: wikis.length, schemaVersion: 2 });
}

export async function handleWikiGet(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.wikiId || body.id || "").trim();
  const wiki = await env.KV.get(wikiKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (!wiki) return errRes("WIKI_NOT_FOUND", "Wiki page not found", 404);
  return jsonRes({ success: true, action: "wiki_get", wiki, response: renderWikiMarkdown(wiki), schemaVersion: 2 });
}

export async function handleWikiRollback(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.wikiId || body.id || "").trim();
  const targetVersion = Number(body.version);
  const wiki = await env.KV.get(wikiKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (!wiki) return errRes("WIKI_NOT_FOUND", "Wiki page not found", 404);
  const hit = (wiki.history || []).find((h) => Number(h.version) === targetVersion && h.snapshot);
  if (!hit) return errRes("VERSION_NOT_FOUND", `Version ${targetVersion} snapshot not found`, 404);
  const now = nowIso();
  const nextVersion = (Number(wiki.version) || 1) + 1;
  Object.assign(wiki, hit.snapshot, { version: nextVersion, updatedAt: now });
  wiki.history = [{ version: nextVersion, summary: `Rolled back to v${targetVersion}`, diffSummary: `rollback v${targetVersion}`, snapshot: hit.snapshot, updatedAt: now }, ...(wiki.history || [])].slice(0, 12);
  await env.KV.put(wikiKey(auth.userId, id), JSON.stringify(wiki));
  return jsonRes({ success: true, action: "wiki_rollback", wiki: { ...wiki, history: wiki.history.map(({ snapshot, ...h }) => h) }, response: renderWikiMarkdown(wiki), schemaVersion: 2 });
}

export async function handleWikiShare(env, auth, body, workerBase = "https://nexus-a1.apikeyakhilka.workers.dev") {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.wikiId || body.id || "").trim();
  const wiki = await env.KV.get(wikiKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (!wiki) return errRes("WIKI_NOT_FOUND", "Wiki page not found", 404);
  const token = wiki.shareToken || uid("wk");
  wiki.shareToken = token;
  await env.KV.put(wikiKey(auth.userId, id), JSON.stringify(wiki));
  await env.KV.put(wikiShareKey(token), JSON.stringify({
    userId: auth.userId, wikiId: id, title: wiki.title, subtitle: wiki.subtitle,
    summary: wiki.summary, keyFacts: wiki.keyFacts, sections: wiki.sections,
    sources: wiki.sources, version: wiki.version, updatedAt: wiki.updatedAt
  }));
  const url = `${workerBase}/wiki/${token}`;
  return jsonRes({ success: true, action: "wiki_share", wikiId: id, shareToken: token, url, schemaVersion: 2 });
}

export async function handleWikiDelete(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.wikiId || body.id || "").trim();
  const wiki = await env.KV.get(wikiKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (wiki?.shareToken) await env.KV.delete(wikiShareKey(wiki.shareToken));
  await env.KV.delete(wikiKey(auth.userId, id));
  await removeFromIndex(env.KV, wikiIdxKey(auth.userId), id, "id");
  await removeFromIndex(env.KV, "wiki:auto_refresh_index", `${auth.userId}:${id}`, "key");
  return jsonRes({ success: true, action: "wiki_delete", deleted: id, schemaVersion: 2 });
}

export async function handleWikiPublicRoute(env, shareToken, wantJson = false) {
  const data = await env.KV.get(wikiShareKey(shareToken), { type: "json" }).catch(() => null);
  if (!data) return new Response("Wiki page not found", { status: 404 });
  if (wantJson) return jsonRes({ success: true, wiki: data });
  return new Response(renderWikiPublicHtml(data), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer"
    }
  });
}

export async function runDueWikiRefreshes(env, deps) {
  try {
    const queue = await readIndex(env.KV, "wiki:auto_refresh_index");
    if (!queue.length) return { refreshed: 0 };
    const now = Date.now();
    let refreshed = 0;
    let changed = false;
    for (const item of queue) {
      if (refreshed >= 1) break;
      if (!item || !item.nextRefreshAt || item.nextRefreshAt > now) continue;
      const wiki = await env.KV.get(wikiKey(item.userId, item.wikiId), { type: "json" }).catch(() => null);
      if (!wiki || !wiki.autoRefresh) { item.nextRefreshAt = null; changed = true; continue; }
      try {
        await handleWikiUpdate(env, { userId: item.userId }, { wikiId: item.wikiId, useResearch: true, reason: "Scheduled auto-refresh" }, deps);
        item.nextRefreshAt = now + (Number(wiki.refreshIntervalHours || 24) * 3600000);
        refreshed++;
        changed = true;
      } catch {
        item.nextRefreshAt = now + 3600000;
        changed = true;
      }
    }
    if (changed) await env.KV.put("wiki:auto_refresh_index", JSON.stringify(queue.filter((x) => x && x.nextRefreshAt)));
    return { refreshed };
  } catch {
    return { refreshed: 0 };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// #4 RICH STRUCTURED ACTION CARDS (Shopping, Places, Travel, Compare)
// ═══════════════════════════════════════════════════════════════════════════

export async function buildStructuredActionCard({ type, query, location, budget, options, researchText, sources, runLLM, year = new Date().getFullYear() }) {
  const cardType = ["shopping", "places", "travel", "compare"].includes(String(type || "").toLowerCase())
    ? String(type).toLowerCase()
    : "shopping";

  const schemas = {
    shopping: `{"type":"shopping","title":"...","currency":"INR","items":[{"id":"1","name":"...","price":"₹...","rating":4.5,"store":"Amazon India","pros":["..."],"cons":["..."],"pairsWellWith":["..."],"url":"https://...","bestFor":"..."}],"budgetTip":"..."}`,
    places: `{"type":"places","title":"...","location":"...","items":[{"id":"1","name":"...","category":"Cafe|Restaurant|Hotel|Attraction|Service","rating":4.4,"hours":"...","priceLevel":"₹₹","address":"...","foundOn":"web","highlights":["..."],"mapsUrl":"https://www.google.com/maps/search/?api=1&query=..."}]}`,
    travel: `{"type":"travel","title":"...","destination":"...","items":[{"id":"1","kind":"hotel|flight|activity|itinerary","name":"...","priceRange":"...","duration":"...","rating":4.5,"highlights":["..."],"bookingHint":"...","url":"https://..."}],"tips":["..."]}`,
    compare: `{"type":"compare","title":"...","options":["Option A","Option B"],"criteria":[{"name":"Price","scores":["...","..."],"winner":0},{"name":"Performance","scores":["...","..."],"winner":1}],"verdict":"...","bestOverall":0}`
  };

  const prompt = `Build a structured ${cardType} action card (${year}) from real search context.
Query: ${query}
${location ? `Location: ${location}` : ""}
${budget ? `Budget: ${budget}` : ""}
${Array.isArray(options) && options.length ? `Compare options: ${options.join(" vs ")}` : ""}
${researchText ? `\nSearch context:\n${String(researchText).slice(0, 4500)}` : ""}

Return ONLY valid JSON matching:
${schemas[cardType]}
Include 3-5 realistic items. Only use URLs that appear in the search context or standard Google Maps / Amazon search URLs.`;

  let card = null;
  let model = "fallback";
  try {
    const out = await runLLM(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "quality" });
    const parsed = safeParseJson(out?.response, null);
    if (parsed && typeof parsed === "object" && (Array.isArray(parsed.items) || Array.isArray(parsed.criteria))) {
      card = parsed;
      model = out?.model || "auto";
    }
  } catch {}

  if (!card) {
    if (cardType === "shopping") {
      const link = `https://www.amazon.in/s?k=${encodeURIComponent(query)}`;
      card = {
        type: "shopping", title: `Shopping: ${query}`, currency: "INR",
        items: [{ id: "1", name: query, price: budget ? `Under ₹${budget}` : "Check store", rating: null, store: "Amazon India", pros: ["Direct search link ready"], cons: [], pairsWellWith: [], url: link, bestFor: "Quick comparison" }],
        budgetTip: "Compare warranty, reviews, and return policy before checkout."
      };
    } else if (cardType === "places") {
      const q = location ? `${query} ${location}` : query;
      card = {
        type: "places", title: `Places: ${q}`, location: location || "",
        items: [{ id: "1", name: query, category: "Place", rating: null, hours: "Check Maps", priceLevel: "", address: location || "", foundOn: "search", highlights: [], mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` }]
      };
    } else if (cardType === "travel") {
      card = {
        type: "travel", title: `Travel: ${query}`, destination: location || query,
        items: [{ id: "1", kind: "itinerary", name: query, priceRange: budget || "Varies", duration: "Flexible", rating: null, highlights: ["Check dates & cancellation terms"], bookingHint: "Compare direct vs OTA", url: "" }],
        tips: ["Book refundable options when dates are flexible."]
      };
    } else {
      const opts = Array.isArray(options) && options.length >= 2 ? options : ["Option A", "Option B"];
      card = { type: "compare", title: `Compare: ${opts.join(" vs ")}`, options: opts, criteria: [{ name: "Overview", scores: opts.map(() => "See analysis"), winner: 0 }], verdict: query, bestOverall: 0 };
    }
  }

  // Sanitize links & ensure stable IDs
  card.id = uid("card");
  card.type = cardType;
  card.query = query;
  card.createdAt = nowIso();
  card.sources = (sources || []).slice(0, 6);
  if (Array.isArray(card.items)) {
    card.items = card.items.slice(0, 8).map((it, idx) => ({
      ...it,
      id: String(it.id || `${card.id}-${idx + 1}`),
      url: it.url ? (safeUrl(it.url) || `https://www.amazon.in/s?k=${encodeURIComponent(it.name || query)}`) : undefined,
      mapsUrl: it.mapsUrl ? (safeUrl(it.mapsUrl) || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(it.name || query)}`) : undefined
    }));
  }
  return { card, model };
}

export function cardToMarkdownSummary(card) {
  const lines = [`## ${card.title || card.type.toUpperCase()}`];
  if (card.type === "compare" && Array.isArray(card.criteria)) {
    const hdr = ["Criterion", ...(card.options || [])];
    lines.push(`| ${hdr.join(" | ")} |`, `| ${hdr.map(() => "---").join(" | ")} |`);
    for (const c of card.criteria) lines.push(`| ${c.name} | ${(c.scores || []).join(" | ")} |`);
    if (card.verdict) lines.push("", `**Verdict:** ${card.verdict}`);
    return lines.join("\n");
  }
  for (const it of card.items || []) {
    const meta = [it.price || it.priceRange || it.priceLevel, it.rating ? `⭐ ${it.rating}` : null, it.store || it.category || it.kind].filter(Boolean).join(" · ");
    lines.push(`### ${it.name}${meta ? ` — ${meta}` : ""}`);
    if (Array.isArray(it.pros) && it.pros.length) lines.push(`- **Pros:** ${it.pros.join(", ")}`);
    if (Array.isArray(it.highlights) && it.highlights.length) lines.push(`- ${it.highlights.join(" · ")}`);
    if (it.mapsUrl) lines.push(`- [Open in Maps](${it.mapsUrl})`);
    else if (it.url) lines.push(`- [View Details](${it.url})`);
  }
  if (card.budgetTip) lines.push("", `> **Tip:** ${card.budgetTip}`);
  return lines.join("\n");
}

export async function handleActionCard(env, auth, body, deps) {
  const query = sanitizeText(body.query || body.product || body.message || "", 300);
  if (!query) return errRes("QUERY_REQUIRED", "query is required", 400);
  const type = String(body.type || body.cardType || "shopping").toLowerCase();
  let researchText = "";
  let sources = [];
  if (body.useWebSearch !== false && deps.search) {
    try {
      const sq = type === "places" ? `${query} ${body.location || ""} ratings hours address` :
        type === "travel" ? `${query} ${body.location || ""} hotels flights guide` :
          type === "shopping" ? `best ${query} ${body.budget ? "under " + body.budget : ""} india reviews price` : query;
      const sr = await deps.search(sq.trim());
      if (sr?.content) researchText = String(sr.content);
      if (Array.isArray(sr?.sources)) sources = sr.sources.slice(0, 6);
    } catch {}
  }
  const { card, model } = await buildStructuredActionCard({
    type, query, location: body.location, budget: body.budget, options: body.options,
    researchText, sources, runLLM: deps.runLLM
  });
  return jsonRes({
    success: true, action: "action_card", card, cards: [card],
    response: cardToMarkdownSummary(card),
    presentation: { version: 1, kind: "action_card", cardType: card.type, features: { hasCards: true } },
    model, schemaVersion: 2
  });
}

export async function handleCardReact(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const cardId = sanitizeText(body.cardId || body.itemId || body.card?.id || "", 80);
  const reaction = sanitizeText(body.reaction || body.emoji || "❤️", 16);
  if (!cardId) return errRes("CARD_ID_REQUIRED", "cardId is required", 400);
  const entry = { id: cardId, reaction, saved: body.saved !== false, card: body.card || null, updatedAt: nowIso() };
  const list = await upsertIndex(env.KV, `cards:saved:${auth.userId}`, entry, "id", 100);
  return jsonRes({ success: true, action: "card_react", entry, total: list.length, schemaVersion: 2 });
}

export async function handleCardSavedList(env, auth) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const cards = await readIndex(env.KV, `cards:saved:${auth.userId}`);
  return jsonRes({ success: true, action: "card_saved_list", cards, total: cards.length, schemaVersion: 2 });
}

// ═══════════════════════════════════════════════════════════════════════════
// #5 SMART TELEGRAM GROUP @BOT MODE
// ═══════════════════════════════════════════════════════════════════════════

function tgCfgKey(userId) { return `tg_bot_cfg:${userId}`; }
function tgThreadKey(chatId, threadId) { return `tg_thread:${chatId}:${threadId || "root"}`; }
const TG_FOLLOWUPS_IDX = "tg_followups:index";

export async function handleTelegramBotConfig(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const prev = await env.KV.get(tgCfgKey(auth.userId), { type: "json" }).catch(() => ({})) || {};
  const cfg = {
    botHandle: slugify(String(body.botHandle || prev.botHandle || "nexusbot").replace(/^@/, ""), 32),
    quietInGroups: body.quietInGroups !== undefined ? !!body.quietInGroups : (prev.quietInGroups !== false),
    autoStepBack: body.autoStepBack !== undefined ? !!body.autoStepBack : (prev.autoStepBack !== false),
    followUpMinutes: Math.min(Math.max(Number(body.followUpMinutes ?? prev.followUpMinutes ?? 60), 15), 1440),
    enableFollowUps: body.enableFollowUps !== undefined ? !!body.enableFollowUps : (prev.enableFollowUps !== false),
    defaultBotId: body.defaultBotId !== undefined ? (body.defaultBotId ? slugify(body.defaultBotId, 40) : null) : (prev.defaultBotId || null),
    voiceTranscription: body.voiceTranscription !== undefined ? !!body.voiceTranscription : (prev.voiceTranscription !== false),
    updatedAt: nowIso()
  };
  await env.KV.put(tgCfgKey(auth.userId), JSON.stringify(cfg));
  return jsonRes({ success: true, action: "telegram_bot_config", config: cfg, schemaVersion: 2 });
}

export async function handleTelegramBotStatus(env, auth) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const cfg = await env.KV.get(tgCfgKey(auth.userId), { type: "json" }).catch(() => null);
  const queue = await readIndex(env.KV, TG_FOLLOWUPS_IDX);
  const mine = queue.filter((f) => f && f.userId === auth.userId);
  return jsonRes({
    success: true,
    action: "telegram_bot_status",
    config: cfg || { botHandle: "nexusbot", quietInGroups: true, autoStepBack: true, followUpMinutes: 60, enableFollowUps: true, voiceTranscription: true },
    pendingFollowUps: mine.length,
    webhookSecretConfigured: !!(env.TELEGRAM_WEBHOOK_SECRET || env.NEXUS_TELEGRAM_BRIDGE_SECRET),
    schemaVersion: 2
  });
}

async function transcribeVoiceBase64(env, audioBase64) {
  if (!env?.AI || !audioBase64) return null;
  try {
    const bytes = b64ToBytes(audioBase64);
    const out = await env.AI.run("@cf/openai/whisper", { audio: [...bytes] });
    return out && out.text ? String(out.text).trim() : null;
  } catch {
    return null;
  }
}

export async function processTelegramEvent(env, ownerUserId, update, deps) {
  const cfg = (await env.KV.get(tgCfgKey(ownerUserId), { type: "json" }).catch(() => null)) || {
    botHandle: "nexusbot", quietInGroups: true, autoStepBack: true, followUpMinutes: 60, enableFollowUps: true, voiceTranscription: true
  };
  const isEdited = !!update.edited_message;
  const msg = update.edited_message || update.message || update;
  if (!msg || typeof msg !== "object") return { replied: false, reason: "no_message" };

  const chatId = String(msg.chat?.id || msg.chatId || "dm");
  const chatType = String(msg.chat?.type || msg.chatType || (chatId.startsWith("-") ? "group" : "private"));
  const isGroup = chatType === "group" || chatType === "supergroup";
  const threadId = String(msg.message_thread_id || msg.reply_to_message?.message_id || msg.threadId || "root");
  const msgId = String(msg.message_id || msg.messageId || uid("tg"));
  const sender = sanitizeText(msg.from?.username || msg.from?.first_name || msg.senderName || "user", 60);
  const senderIsBot = !!msg.from?.is_bot;

  let text = sanitizeText(msg.text || msg.caption || msg.transcript || "", 4000);
  let transcribedVoice = false;
  if (!text && (msg.audio_base64 || msg.voiceBase64) && cfg.voiceTranscription !== false) {
    const t = await transcribeVoiceBase64(env, msg.audio_base64 || msg.voiceBase64);
    if (t) { text = t; transcribedVoice = true; }
  }
  if (!text && msg.voice?.file_id) {
    return { replied: false, reason: "voice_download_required", note: "Provide audio_base64 or transcript from Telegram bridge" };
  }
  if (!text) return { replied: false, reason: "empty_text" };

  const tKey = tgThreadKey(chatId, threadId);
  const thread = await readIndex(env.KV, tKey);
  const entry = { id: msgId, sender, isBot: senderIsBot, text, edited: isEdited, ts: Number(msg.date ? msg.date * 1000 : Date.now()) };

  let updatedThread;
  if (isEdited) {
    const found = thread.some((m) => m.id === msgId);
    updatedThread = found
      ? thread.map((m) => (m.id === msgId ? { ...m, text, edited: true, editedAt: nowIso() } : m))
      : [...thread, entry];
  } else {
    updatedThread = [...thread, entry];
  }
  updatedThread = updatedThread.slice(-20);
  await env.KV.put(tKey, JSON.stringify(updatedThread), { expirationTtl: 86400 * 7 });

  if (senderIsBot) return { replied: false, reason: "ignored_bot_message" };

  const lower = text.toLowerCase();
  const handleMention = `@${cfg.botHandle}`;
  const isMentioned = lower.includes(handleMention) || /\bnexus\b/i.test(text);
  const repliedToBot = !!(msg.reply_to_message?.from?.is_bot);
  const botJoinedThread = updatedThread.some((m) => m.isBot);

  // Check if message mentions a custom user persona bot (@coder, @researcher, etc.)
  const customBotMatch = await resolveBotFromMessage(env, ownerUserId, text.replace(new RegExp(`@${cfg.botHandle}\\b`, "i"), "").trim());
  const shouldSpeak = !isGroup || !cfg.quietInGroups || isMentioned || repliedToBot || botJoinedThread || !!customBotMatch;
  if (!shouldSpeak) {
    return { replied: false, reason: "quiet_in_group_not_tagged", threadLength: updatedThread.length };
  }

  // Auto step-back: if a newer human message already answered the target message
  if (isGroup && cfg.autoStepBack !== false && msg.threadHasHumanReply === true) {
    return { replied: false, reason: "teammate_already_answered", threadLength: updatedThread.length };
  }
  if (isGroup && cfg.autoStepBack !== false && Array.isArray(msg.subsequentMessages)) {
    const teammateAnswered = msg.subsequentMessages.some((m) => m && !m.isBot && m.sender !== sender && String(m.text || "").length > 12);
    if (teammateAnswered) return { replied: false, reason: "teammate_already_answered", threadLength: updatedThread.length };
  }

  // Route to custom bot if matched or configured default
  let personaPrefix = "";
  let activeBotMeta = null;
  const activeBot = customBotMatch?.bot || (cfg.defaultBotId ? await findBotByHandleOrId(env.KV, ownerUserId, cfg.defaultBotId) : null);
  if (activeBot) {
    personaPrefix = await buildBotPromptPrefix(env, ownerUserId, activeBot, true);
    activeBotMeta = { id: activeBot.id, handle: activeBot.handle, name: activeBot.name };
  }

  const threadCtx = updatedThread.slice(-12).map((m) => `${m.isBot ? "Bot" : m.sender}${m.edited ? " (edited)" : ""}: ${m.text}`).join("\n");
  const cleanUserText = (customBotMatch?.strippedMessage || text).replace(new RegExp(`@${cfg.botHandle}\\b`, "ig"), "").trim();
  const prompt = `${personaPrefix ? personaPrefix + "\n\n" : ""}You are replying concisely inside a Telegram ${isGroup ? "group thread" : "DM"} as @${cfg.botHandle}. Be crisp, natural, and directly helpful.\n\nRecent thread:\n${threadCtx}\n\nRespond to ${sender}: ${cleanUserText}`;

  const aiOut = await deps.runLLM(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "speed" });
  const reply = String(aiOut?.response || "").trim();

  // Append bot reply to thread buffer
  const botMsg = { id: uid("tgb"), sender: cfg.botHandle, isBot: true, text: reply.slice(0, 2000), ts: Date.now() };
  await env.KV.put(tKey, JSON.stringify([...updatedThread, botMsg].slice(-20)), { expirationTtl: 86400 * 7 });

  // Schedule quiet follow-up if message looks like an open task/question awaiting user action
  let followUpScheduled = false;
  if (cfg.enableFollowUps !== false && (/\?|follow\s*up|remind|check back|pending|waiting/i.test(text) || msg.expectFollowUp === true)) {
    const dueAt = Date.now() + Number(cfg.followUpMinutes || 60) * 60000;
    await upsertIndex(env.KV, TG_FOLLOWUPS_IDX, {
      id: `${chatId}:${threadId}`, userId: ownerUserId, chatId, threadId, sender,
      topic: cleanUserText.slice(0, 140), lastBotTs: botMsg.ts, dueAt
    }, "id", 80);
    followUpScheduled = true;
  }

  // Send via bridge only if caller explicitly asks and session exists
  let delivered = false;
  if (update.sendViaBridge && deps.sendTelegram && update.sessionString) {
    try {
      const sRes = await deps.sendTelegram(update.sessionString, chatId, reply);
      delivered = !!(sRes && sRes.success);
    } catch {}
  }

  return {
    replied: true,
    chatId, threadId, isEdited, transcribedVoice,
    bot: activeBotMeta,
    reply,
    delivered,
    followUpScheduled,
    threadLength: updatedThread.length + 1,
    model: aiOut?.model || "auto"
  };
}

export async function handleTelegramWebhook(request, env, deps) {
  const secret = env.TELEGRAM_WEBHOOK_SECRET || env.NEXUS_TELEGRAM_BRIDGE_SECRET || "";
  if (!secret) {
    return errRes("WEBHOOK_NOT_CONFIGURED", "Configure TELEGRAM_WEBHOOK_SECRET or NEXUS_TELEGRAM_BRIDGE_SECRET", 503);
  }
  const got = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || request.headers.get("X-Nexus-Bridge-Secret") || "";
  if (!constantTimeEqual(secret, got)) {
    return errRes("INVALID_WEBHOOK_SECRET", "Unauthorized webhook call", 401);
  }
  const update = await request.json().catch(() => null);
  if (!update) return errRes("INVALID_JSON", "Invalid payload", 400);
  const ownerUserId = String(update.ownerUserId || env.TELEGRAM_DEFAULT_OWNER_ID || "telegram-owner");
  const out = await processTelegramEvent(env, ownerUserId, update, deps);
  return jsonRes({ success: true, ...out, schemaVersion: 2 });
}

export async function runDueTelegramFollowUps(env) {
  const queue = await readIndex(env.KV, TG_FOLLOWUPS_IDX);
  if (!queue.length) return { triggered: 0 };
  const now = Date.now();
  const remaining = [];
  let triggered = 0;
  for (const item of queue) {
    if (!item || !item.dueAt) continue;
    if (item.dueAt > now || triggered >= 3) { remaining.push(item); continue; }
    const thread = await readIndex(env.KV, tgThreadKey(item.chatId, item.threadId));
    const userRepliedAfter = thread.some((m) => m && !m.isBot && Number(m.ts) > Number(item.lastBotTs || 0));
    if (userRepliedAfter) continue;
    await env.KV.put(`pending_notification:${item.userId}`, `Telegram follow-up (${item.chatId}): Waiting on "${item.topic}" — tap to nudge.`);
    triggered++;
  }
  await env.KV.put(TG_FOLLOWUPS_IDX, JSON.stringify(remaining));
  return { triggered };
}

// ═══════════════════════════════════════════════════════════════════════════
// #6 MULTI-REF IMAGE EDITING (Grok Imagine Image 2.0 style)
// ═══════════════════════════════════════════════════════════════════════════

async function loadRefImage(env, raw, getImageFromKV) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (/^[a-zA-Z0-9_-]{6,64}$/.test(s) && !s.startsWith("data:") && getImageFromKV) {
    try {
      const stored = await getImageFromKV(env, s);
      if (stored) {
        const buf = stored instanceof ArrayBuffer ? stored : await stored.arrayBuffer();
        return { mimeType: "image/png", base64: bytesToB64(new Uint8Array(buf)) };
      }
    } catch {}
  }
  if (s.length > 40) return stripDataUrlPrefix(s);
  return null;
}

async function tryGeminiNativeMultiRefEdit(env, refs, instruction, mode, getNextKey) {
  const key = getNextKey ? getNextKey("gemini") : null;
  if (!key) return null;
  const models = ["gemini-2.5-flash-image-preview", "gemini-2.0-flash-exp-image-generation"];
  const modeNote = mode === "remove_bg"
    ? "Remove the background completely and place the subject on a clean transparent-style pure studio white/neutral background with crisp edges."
    : mode === "merge"
      ? "Seamlessly combine the key subjects, style, and elements from all reference images according to the instruction."
      : mode === "restyle"
        ? "Preserve subject composition while restyling according to the instruction."
        : mode === "region_edit"
          ? "Edit ONLY the specified region cleanly while preserving the rest of the image."
          : "";
  const parts = [{ text: `${modeNote ? modeNote + "\n" : ""}${instruction}` }];
  for (const r of refs.slice(0, 5)) {
    parts.push({ inline_data: { mime_type: r.mimeType || "image/png", data: r.base64 } });
  }
  for (const m of models) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${key}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { responseModalities: ["IMAGE", "TEXT"] }
        })
      });
      if (!res.ok) continue;
      const data = await res.json();
      const outParts = data?.candidates?.[0]?.content?.parts || [];
      const imgPart = outParts.find((p) => p?.inlineData?.data || p?.inline_data?.data);
      const b64 = imgPart?.inlineData?.data || imgPart?.inline_data?.data;
      if (b64) {
        return { base64: b64, provider: m, usedNativeMultiRef: refs.length > 1, mimeType: imgPart?.inlineData?.mimeType || imgPart?.inline_data?.mime_type || "image/png" };
      }
    } catch {}
  }
  return null;
}

export async function handleImageEditV2(env, auth, body, deps) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const instruction = sanitizeText(body.instruction || body.prompt || body.edit || "", 1500);
  const mode = ["edit", "merge", "remove_bg", "restyle", "region_edit", "sketch_to_image"].includes(String(body.mode || "edit").toLowerCase())
    ? String(body.mode || "edit").toLowerCase()
    : "edit";
  if (!instruction && mode !== "remove_bg") return errRes("INSTRUCTION_REQUIRED", "instruction is required", 400);

  const rawList = [];
  if (body.image || body.imageBase64 || body.base64 || body.imageId) rawList.push(body.image || body.imageBase64 || body.base64 || body.imageId);
  if (Array.isArray(body.referenceImages)) rawList.push(...body.referenceImages);
  if (Array.isArray(body.referenceImageIds)) rawList.push(...body.referenceImageIds);
  if (!rawList.length) return errRes("IMAGE_REQUIRED", "At least one image or referenceImages[] entry required", 400);

  const refs = [];
  for (const r of rawList.slice(0, 5)) {
    const loaded = await loadRefImage(env, r, deps.getImageFromKV);
    if (loaded) refs.push(loaded);
  }
  if (!refs.length) return errRes("IMAGE_LOAD_FAILED", "Could not load input image(s)", 400);

  if (deps.checkImageLimit) {
    const chk = await deps.checkImageLimit(env, auth.userId);
    if (chk && !chk.allowed) return errRes("USAGE_LIMIT", chk.upgradeMessage || "Image limit reached", 403, { limitType: "images" });
  }

  const effectivePrompt = instruction || "Remove background cleanly with crisp subject edges";
  const region = body.region && typeof body.region === "object" ? body.region : null;
  const mask = body.mask ? stripDataUrlPrefix(body.mask) : null;
  const promptWithRegion = region
    ? `${effectivePrompt} (Edit region: x=${region.x ?? 0}, y=${region.y ?? 0}, w=${region.width ?? 100}, h=${region.height ?? 100}; preserve surrounding pixels)`
    : effectivePrompt;

  // 1) Try native multi-ref editing via Gemini image generation models first
  let out = await tryGeminiNativeMultiRefEdit(env, refs, promptWithRegion, mode, deps.getNextKey);
  let regionApplied = !!(out && (region || mask));
  let fallbackNote = null;

  // 2) Fallback: Cloudflare Workers AI inpainting (when mask provided) or img2img / flux synth
  if (!out && env?.AI) {
    if (mask && (mode === "region_edit" || mode === "edit")) {
      try {
        const res = await env.AI.run("@cf/runwayml/stable-diffusion-v1-5-inpainting", {
          prompt: promptWithRegion,
          image: [...b64ToBytes(refs[0].base64)],
          mask: [...b64ToBytes(mask.base64)],
          num_steps: 20,
          strength: Number(body.strength) || 0.8
        });
        if (res instanceof Uint8Array || res?.image) {
          out = {
            base64: res?.image || bytesToB64(res),
            provider: "sd-v1-5-inpainting",
            usedNativeMultiRef: false,
            mimeType: "image/png"
          };
          regionApplied = true;
        }
      } catch {}
    }

    if (!out) {
      // Synthesize a unified multi-reference prompt if >1 reference image or remove_bg
      let synthPrompt = promptWithRegion;
      if (refs.length > 1 && deps.analyzeImage) {
        try {
          const descs = [];
          for (let i = 0; i < Math.min(refs.length, 3); i++) {
            const d = await deps.analyzeImage(`data:${refs[i].mimeType};base64,${refs[i].base64}`, "Describe subject, colors, composition, and style concisely in 1-2 sentences.");
            if (d) descs.push(`Ref ${i + 1}: ${String(d).slice(0, 220)}`);
          }
          if (descs.length) synthPrompt = `${promptWithRegion}. Combine faithfully: ${descs.join(" | ")}`;
        } catch {}
      }
      if (mode === "remove_bg") synthPrompt = `Isolated subject on pure clean white studio background, crisp edges, ${effectivePrompt}`;
      if (refs.length > 1) fallbackNote = "Native multi-ref model unavailable on current key; merged via Vision prompt synthesis + Workers AI.";

      const primaryDataUrl = `data:${refs[0].mimeType};base64,${refs[0].base64}`;
      if (deps.singleImageTransform && mode !== "merge") {
        const tr = await deps.singleImageTransform(env, primaryDataUrl, synthPrompt);
        if (tr?.success) {
          if (deps.saveImageMeta) await deps.saveImageMeta(env, tr.imageId, auth.userId, synthPrompt, tr.provider);
          if (deps.incImageStat) await deps.incImageStat(env);
          return jsonRes({
            success: true, action: "image_edit_v2", mode, imageId: tr.imageId, url: tr.url,
            provider: tr.provider, referenceCount: refs.length, usedNativeMultiRef: false,
            regionApplied: false, fallbackNote, schemaVersion: 2
          });
        }
      }
      try {
        const r = await env.AI.run("@cf/black-forest-labs/flux-1-schnell", {
          prompt: synthPrompt.slice(0, 500), width: 1024, height: 1024, num_steps: 4
        });
        if (r?.image) {
          out = { base64: r.image, provider: "flux-1-schnell", usedNativeMultiRef: false, mimeType: "image/png" };
        }
      } catch {}
    }
  }

  if (!out) return errRes("IMAGE_EDIT_V2_FAILED", "No image editing model available", 502);

  const bytes = b64ToBytes(out.base64);
  const blob = new Blob([bytes], { type: out.mimeType || "image/png" });
  const imageId = deps.generateId ? deps.generateId() : uid("img");
  if (deps.saveImageToKV) await deps.saveImageToKV(env, imageId, blob);
  if (deps.saveImageMeta) await deps.saveImageMeta(env, imageId, auth.userId, effectivePrompt, out.provider);
  if (deps.incImageStat) await deps.incImageStat(env);
  const baseUrl = deps.workerUrl || "https://nexus-a1.apikeyakhilka.workers.dev";
  const url = `${baseUrl}/image/${imageId}`;

  if (body.format === "binary") {
    return new Response(blob, { headers: { "Content-Type": out.mimeType || "image/png", "X-Image-Id": imageId, "X-Provider": out.provider } });
  }
  return jsonRes({
    success: true, action: "image_edit_v2", mode, imageId, url,
    provider: out.provider, referenceCount: refs.length,
    usedNativeMultiRef: !!out.usedNativeMultiRef,
    regionApplied, fallbackNote, schemaVersion: 2
  });
}
