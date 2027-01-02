/**
 * NEXUS Frontier v2 — ChatGPT-class Collab, Proactive Discovery, @App & RAG v2:
 *   #14 Shared Projects & Multi-User Group Chats (D1-backed w/ KV fallback, roles, invites)
 *   #15 Proactive Overnight Discovery Cards (Pulse v2, cron + feedback loop)
 *   #16 Inline @App Discovery & 1-Tap Connect + Per-Action Risk Confirmation Cards
 *   #17 Table-Aware High-Fidelity Doc Parser (CSV/TSV/MD/JSON/HTML/DOCX/XLSX/PDF + citations + table query)
 */

import {
  nowIso, uid, slugify, userOk, jsonRes, errRes, safeParseJson,
  sanitizeText, upsertIndex, removeFromIndex, readIndex,
  lexicalScore, b64ToBytes, isValidIstHour
} from "./utils.js";

// ═══════════════════════════════════════════════════════════════════════════
// #14 SHARED PROJECTS & MULTI-USER GROUP CHATS (D1 + KV fallback)
// ═══════════════════════════════════════════════════════════════════════════

let __collabSchemaReady = false;

export async function ensureCollabTables(db) {
  if (!db || __collabSchemaReady) return !!db;
  const stmts = [
    `CREATE TABLE IF NOT EXISTS nexus_shared_projects (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL,
      description TEXT, instructions TEXT, default_style TEXT,
      docs_json TEXT, created_at TEXT, updated_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS nexus_project_members (
      project_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL,
      joined_at TEXT, PRIMARY KEY (project_id, user_id)
    )`,
    `CREATE TABLE IF NOT EXISTS nexus_project_invites (
      token TEXT PRIMARY KEY, project_id TEXT NOT NULL, role TEXT NOT NULL,
      created_by TEXT NOT NULL, max_uses INTEGER DEFAULT 10, uses INTEGER DEFAULT 0,
      expires_at INTEGER NOT NULL, created_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS nexus_group_threads (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL,
      created_by TEXT NOT NULL, created_at TEXT, updated_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS nexus_group_messages (
      id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, project_id TEXT NOT NULL,
      user_id TEXT NOT NULL, sender_name TEXT, role TEXT NOT NULL,
      content TEXT NOT NULL, meta_json TEXT, created_at TEXT
    )`
  ];
  try {
    for (const sql of stmts) await db.prepare(sql).run();
    __collabSchemaReady = true;
    return true;
  } catch {
    return false;
  }
}

async function getSharedProjectAndRole(env, projectId, userId) {
  if (await ensureCollabTables(env.DB)) {
    const row = await env.DB.prepare("SELECT * FROM nexus_shared_projects WHERE id = ?").bind(projectId).first().catch(() => null);
    if (!row) return null;
    const mem = await env.DB.prepare("SELECT role FROM nexus_project_members WHERE project_id = ? AND user_id = ?").bind(projectId, userId).first().catch(() => null);
    const role = row.owner_id === userId ? "owner" : (mem?.role || null);
    if (!role) return { project: null, role: null, exists: true };
    return {
      exists: true,
      role,
      project: {
        id: row.id, ownerId: row.owner_id, name: row.name, description: row.description || "",
        instructions: row.instructions || "", defaultStyle: row.default_style || "normal",
        docs: safeParseJson(row.docs_json, []) || [], createdAt: row.created_at, updatedAt: row.updated_at
      }
    };
  }
  const sp = await env.KV.get(`shared_proj:${projectId}`, { type: "json" }).catch(() => null);
  if (!sp) return null;
  const mem = (sp.members || []).find((m) => m.userId === userId);
  const role = sp.ownerId === userId ? "owner" : (mem?.role || null);
  return { exists: true, role, project: role ? sp : null };
}

async function promotePersonalProjectIfOwned(env, projectId, userId) {
  let access = await getSharedProjectAndRole(env, projectId, userId);
  if (access) return access;
  const personal = await env.KV.get(`project:${userId}:${projectId}`, { type: "json" }).catch(() => null);
  if (!personal) return null;
  const now = nowIso();
  if (await ensureCollabTables(env.DB)) {
    await env.DB.prepare(
      "INSERT OR REPLACE INTO nexus_shared_projects (id, owner_id, name, description, instructions, default_style, docs_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(projectId, userId, personal.name, personal.description || "", personal.instructions || "", personal.defaultStyle || "normal", JSON.stringify(personal.docs || []), personal.createdAt || now, now).run();
    await env.DB.prepare(
      "INSERT OR REPLACE INTO nexus_project_members (project_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)"
    ).bind(projectId, userId, "owner", now).run();
  } else {
    await env.KV.put(`shared_proj:${projectId}`, JSON.stringify({
      id: projectId, ownerId: userId, name: personal.name, description: personal.description || "",
      instructions: personal.instructions || "", defaultStyle: personal.defaultStyle || "normal",
      docs: personal.docs || [], members: [{ userId, role: "owner", joinedAt: now }],
      createdAt: personal.createdAt || now, updatedAt: now
    }));
  }
  await upsertIndex(env.KV, `shared_projects:user:${userId}`, { id: projectId, name: personal.name, role: "owner", updatedAt: now }, "id", 50);
  return { exists: true, role: "owner", project: personal };
}

const APP_BASE_URL = "https://nexus-a1.apikeyakhilka.workers.dev/app";
const DEFAULT_GROUP_SETTINGS = {
  aiAutoReply: true,
  memoryEnabled: true,
  allowInviteEditors: true,
  maxMembers: 25,
  defaultStyle: "normal"
};

function makeInviteUrl(token) {
  return `${APP_BASE_URL}?invite=${encodeURIComponent(token)}`;
}

async function getGroupSettings(env, projectId) {
  try {
    const saved = await env.KV.get(`proj_settings:${projectId}`, { type: "json" });
    return { ...DEFAULT_GROUP_SETTINGS, ...(saved && typeof saved === "object" ? saved : {}) };
  } catch {
    return { ...DEFAULT_GROUP_SETTINGS };
  }
}

async function getMemberCount(env, projectId, fallbackSp = null) {
  if (await ensureCollabTables(env.DB)) {
    const row = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM nexus_project_members WHERE project_id = ?").bind(projectId).first().catch(() => null);
    return Number(row?.cnt || 1);
  }
  const sp = fallbackSp || (await env.KV.get(`shared_proj:${projectId}`, { type: "json" }).catch(() => null));
  return Array.isArray(sp?.members) ? sp.members.length : 1;
}

export async function handleProjectInviteCreate(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const projectId = String(body.projectId || body.id || "").trim();
  if (!projectId) return errRes("PROJECT_ID_REQUIRED", "projectId is required", 400);
  const role = ["editor", "viewer"].includes(String(body.role || "editor").toLowerCase()) ? String(body.role || "editor").toLowerCase() : "editor";
  const maxUses = Math.min(Math.max(Number(body.maxUses) || 10, 1), 100);
  const ttlHours = Math.min(Math.max(Number(body.ttlHours) || 72, 1), 720);
  const now = nowIso();
  const expiresAt = Date.now() + ttlHours * 3600000;

  const access = await promotePersonalProjectIfOwned(env, projectId, auth.userId);
  if (!access) return errRes("PROJECT_NOT_FOUND", "Project not found", 404);
  const settings = await getGroupSettings(env, projectId);
  const canInvite = access.role === "owner" || (access.role === "editor" && settings.allowInviteEditors !== false);
  if (!canInvite) {
    return errRes("FORBIDDEN", access.role === "editor" ? "Owner restricted invites to owners only" : "Only project owner or editor can create invites", 403);
  }

  const token = uid("inv");
  if (await ensureCollabTables(env.DB)) {
    await env.DB.prepare(
      "INSERT INTO nexus_project_invites (token, project_id, role, created_by, max_uses, uses, expires_at, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)"
    ).bind(token, projectId, role, auth.userId, maxUses, expiresAt, now).run();
  } else {
    await env.KV.put(`proj_invite:${token}`, JSON.stringify({ token, projectId, role, createdBy: auth.userId, maxUses, uses: 0, expiresAt, createdAt: now }), { expirationTtl: ttlHours * 3600 });
  }
  await upsertIndex(env.KV, `proj_invites:${projectId}`, { token, role, maxUses, uses: 0, createdBy: auth.userId, expiresAt, createdAt: now }, "token", 30);
  const inviteUrl = makeInviteUrl(token);
  return jsonRes({
    success: true, action: "project_invite_create", projectId,
    invite: { token, inviteUrl, url: inviteUrl, role, maxUses, uses: 0, expiresAt: new Date(expiresAt).toISOString() },
    schemaVersion: 2
  });
}

export async function handleProjectInviteList(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const projectId = String(body.projectId || body.id || "").trim();
  const access = await promotePersonalProjectIfOwned(env, projectId, auth.userId);
  if (!access || !access.role) return errRes("FORBIDDEN", "Not a member of this group", 403);
  const nowMs = Date.now();
  let rows = [];
  if (await ensureCollabTables(env.DB)) {
    const res = await env.DB.prepare(
      "SELECT token, role, created_by, max_uses, uses, expires_at, created_at FROM nexus_project_invites WHERE project_id = ? ORDER BY created_at DESC LIMIT 30"
    ).bind(projectId).all().catch(() => ({ results: [] }));
    rows = (res?.results || []).map((r) => ({
      token: r.token,
      inviteUrl: makeInviteUrl(r.token),
      role: r.role,
      createdBy: r.created_by,
      maxUses: Number(r.max_uses || 10),
      uses: Number(r.uses || 0),
      expiresAt: new Date(Number(r.expires_at)).toISOString(),
      expired: Number(r.expires_at) < nowMs || Number(r.uses || 0) >= Number(r.max_uses || 10),
      createdAt: r.created_at
    }));
  } else {
    const raw = await readIndex(env.KV, `proj_invites:${projectId}`);
    rows = raw.map((r) => ({
      ...r,
      inviteUrl: makeInviteUrl(r.token),
      expiresAt: new Date(Number(r.expiresAt)).toISOString(),
      expired: Number(r.expiresAt) < nowMs || Number(r.uses || 0) >= Number(r.maxUses || 10)
    }));
  }
  return jsonRes({ success: true, action: "project_invite_list", projectId, invites: rows, activeCount: rows.filter((r) => !r.expired).length, schemaVersion: 2 });
}

export async function handleProjectInviteRevoke(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const projectId = String(body.projectId || "").trim();
  const token = String(body.token || body.inviteToken || "").trim();
  if (!projectId || !token) return errRes("PARAMS_REQUIRED", "projectId and token required", 400);
  const access = await getSharedProjectAndRole(env, projectId, auth.userId);
  if (!access || !["owner", "editor"].includes(access.role)) return errRes("FORBIDDEN", "Owner or editor required", 403);
  if (await ensureCollabTables(env.DB)) {
    await env.DB.prepare("DELETE FROM nexus_project_invites WHERE token = ? AND project_id = ?").bind(token, projectId).run();
  }
  await env.KV.delete(`proj_invite:${token}`).catch(() => {});
  await removeFromIndex(env.KV, `proj_invites:${projectId}`, token, "token");
  return jsonRes({ success: true, action: "project_invite_revoke", projectId, revoked: token, schemaVersion: 2 });
}

export async function handleProjectInvitePreview(env, _auth, body) {
  const token = String(body.token || body.inviteToken || body.code || "").trim();
  if (!token) return errRes("TOKEN_REQUIRED", "invite token is required", 400);
  const nowMs = Date.now();
  let inv = null;
  let proj = null;
  if (await ensureCollabTables(env.DB)) {
    inv = await env.DB.prepare("SELECT * FROM nexus_project_invites WHERE token = ?").bind(token).first().catch(() => null);
    if (!inv) return jsonRes({ success: true, valid: false, reason: "Invite link not found or revoked." });
    proj = await env.DB.prepare("SELECT id, name, description FROM nexus_shared_projects WHERE id = ?").bind(inv.project_id).first().catch(() => null);
    const expiresAt = Number(inv.expires_at);
    const usesLeft = Math.max(0, Number(inv.max_uses || 10) - Number(inv.uses || 0));
    const settings = await getGroupSettings(env, inv.project_id);
    const memberCount = await getMemberCount(env, inv.project_id);
    const valid = expiresAt >= nowMs && usesLeft > 0 && memberCount < settings.maxMembers;
    return jsonRes({
      success: true, action: "project_invite_preview", valid,
      reason: valid ? null : (expiresAt < nowMs ? "Invite link expired." : (usesLeft <= 0 ? "Invite link usage limit reached." : "Group is full.")),
      projectId: inv.project_id,
      projectName: proj?.name || "Shared Group Chat",
      description: proj?.description || "",
      role: inv.role,
      memberCount,
      maxMembers: settings.maxMembers,
      usesLeft,
      expiresAt: new Date(expiresAt).toISOString(),
      schemaVersion: 2
    });
  }
  inv = await env.KV.get(`proj_invite:${token}`, { type: "json" }).catch(() => null);
  if (!inv) return jsonRes({ success: true, valid: false, reason: "Invite link not found or revoked." });
  const sp = await env.KV.get(`shared_proj:${inv.projectId}`, { type: "json" }).catch(() => null);
  const settings = await getGroupSettings(env, inv.projectId);
  const memberCount = Array.isArray(sp?.members) ? sp.members.length : 1;
  const usesLeft = Math.max(0, Number(inv.maxUses || 10) - Number(inv.uses || 0));
  const valid = Number(inv.expiresAt) >= nowMs && usesLeft > 0 && memberCount < settings.maxMembers;
  return jsonRes({
    success: true, action: "project_invite_preview", valid,
    reason: valid ? null : (Number(inv.expiresAt) < nowMs ? "Invite link expired." : (usesLeft <= 0 ? "Invite link usage limit reached." : "Group is full.")),
    projectId: inv.projectId,
    projectName: sp?.name || "Shared Group Chat",
    description: sp?.description || "",
    role: inv.role,
    memberCount,
    maxMembers: settings.maxMembers,
    usesLeft,
    expiresAt: new Date(Number(inv.expiresAt)).toISOString(),
    schemaVersion: 2
  });
}

export async function handleProjectSettingsGet(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const projectId = String(body.projectId || body.id || "").trim();
  const access = await promotePersonalProjectIfOwned(env, projectId, auth.userId);
  if (!access || !access.role) return errRes("FORBIDDEN", "Not a member of this group", 403);
  const settings = await getGroupSettings(env, projectId);
  const memberCount = await getMemberCount(env, projectId, access.project);
  return jsonRes({
    success: true, action: "project_settings_get", projectId, role: access.role,
    project: {
      id: projectId,
      name: access.project?.name || "Group Chat",
      description: access.project?.description || "",
      instructions: access.project?.instructions || "",
      defaultStyle: access.project?.defaultStyle || settings.defaultStyle || "normal"
    },
    settings, memberCount, schemaVersion: 2
  });
}

export async function handleProjectSettingsUpdate(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const projectId = String(body.projectId || body.id || "").trim();
  if (!projectId) return errRes("PROJECT_ID_REQUIRED", "projectId is required", 400);
  const access = await promotePersonalProjectIfOwned(env, projectId, auth.userId);
  if (!access || !["owner", "editor"].includes(access.role)) return errRes("FORBIDDEN", "Only owner or editor can update group settings", 403);
  const prev = await getGroupSettings(env, projectId);
  const isOwner = access.role === "owner";
  const nextStyle = ["normal", "concise", "explanatory", "formal", "developer", "study"].includes(String(body.defaultStyle || prev.defaultStyle))
    ? String(body.defaultStyle || prev.defaultStyle)
    : "normal";
  const nextSettings = {
    aiAutoReply: body.aiAutoReply !== undefined ? Boolean(body.aiAutoReply) : prev.aiAutoReply,
    memoryEnabled: body.memoryEnabled !== undefined ? Boolean(body.memoryEnabled) : prev.memoryEnabled,
    allowInviteEditors: isOwner && body.allowInviteEditors !== undefined ? Boolean(body.allowInviteEditors) : prev.allowInviteEditors,
    maxMembers: isOwner && body.maxMembers !== undefined ? Math.min(Math.max(Number(body.maxMembers) || 25, 2), 100) : prev.maxMembers,
    defaultStyle: nextStyle
  };
  await env.KV.put(`proj_settings:${projectId}`, JSON.stringify(nextSettings));

  const nextName = body.name !== undefined ? sanitizeText(body.name, 80) : (access.project?.name || "Group Chat");
  const nextDesc = body.description !== undefined ? sanitizeText(body.description, 320) : (access.project?.description || "");
  const nextInstr = body.instructions !== undefined ? sanitizeText(body.instructions, 2000) : (access.project?.instructions || "");
  const now = nowIso();
  if (await ensureCollabTables(env.DB)) {
    await env.DB.prepare(
      "UPDATE nexus_shared_projects SET name = ?, description = ?, instructions = ?, default_style = ?, updated_at = ? WHERE id = ?"
    ).bind(nextName, nextDesc, nextInstr, nextStyle, now, projectId).run().catch(() => {});
  } else if (access.project) {
    const sp = { ...access.project, name: nextName, description: nextDesc, instructions: nextInstr, defaultStyle: nextStyle, updatedAt: now };
    await env.KV.put(`shared_proj:${projectId}`, JSON.stringify(sp));
  }
  return jsonRes({
    success: true, action: "project_settings_update", projectId,
    project: { id: projectId, name: nextName, description: nextDesc, instructions: nextInstr, defaultStyle: nextStyle },
    settings: nextSettings, schemaVersion: 2
  });
}

export async function handleProjectInviteJoin(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const token = String(body.token || body.inviteToken || body.code || "").trim();
  if (!token) return errRes("TOKEN_REQUIRED", "invite token is required", 400);
  const now = nowIso();
  const nowMs = Date.now();

  let inv = null;
  let projName = "";
  if (await ensureCollabTables(env.DB)) {
    inv = await env.DB.prepare("SELECT * FROM nexus_project_invites WHERE token = ?").bind(token).first().catch(() => null);
    if (!inv) return errRes("INVITE_NOT_FOUND", "Invalid invite token", 404);
    if (Number(inv.expires_at) < nowMs) return errRes("INVITE_EXPIRED", "Invite token expired", 410);
    if (Number(inv.uses) >= Number(inv.max_uses)) return errRes("INVITE_EXHAUSTED", "Invite usage limit reached", 410);
    const settings = await getGroupSettings(env, inv.project_id);
    const existingMem = await env.DB.prepare("SELECT role FROM nexus_project_members WHERE project_id = ? AND user_id = ?").bind(inv.project_id, auth.userId).first().catch(() => null);
    if (!existingMem) {
      const cnt = await getMemberCount(env, inv.project_id);
      if (cnt >= settings.maxMembers) return errRes("GROUP_FULL", `This group reached its max capacity (${settings.maxMembers} members)`, 409);
      await env.DB.prepare("INSERT OR REPLACE INTO nexus_project_members (project_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)").bind(inv.project_id, auth.userId, inv.role, now).run();
      await env.DB.prepare("UPDATE nexus_project_invites SET uses = uses + 1 WHERE token = ?").bind(token).run();
    }
    const pr = await env.DB.prepare("SELECT name FROM nexus_shared_projects WHERE id = ?").bind(inv.project_id).first().catch(() => null);
    projName = pr?.name || inv.project_id;
    await upsertIndex(env.KV, `shared_projects:user:${auth.userId}`, { id: inv.project_id, name: projName, role: existingMem?.role || inv.role, updatedAt: now }, "id", 50);
    return jsonRes({ success: true, action: "project_invite_join", projectId: inv.project_id, projectName: projName, role: existingMem?.role || inv.role, alreadyMember: Boolean(existingMem), schemaVersion: 2 });
  }

  inv = await env.KV.get(`proj_invite:${token}`, { type: "json" }).catch(() => null);
  if (!inv) return errRes("INVITE_NOT_FOUND", "Invalid invite token", 404);
  if (Number(inv.expiresAt) < nowMs) return errRes("INVITE_EXPIRED", "Invite token expired", 410);
  if (Number(inv.uses) >= Number(inv.maxUses)) return errRes("INVITE_EXHAUSTED", "Invite usage limit reached", 410);
  const sp = await env.KV.get(`shared_proj:${inv.projectId}`, { type: "json" }).catch(() => null);
  if (!sp) return errRes("PROJECT_NOT_FOUND", "Shared project no longer exists", 404);
  const settings = await getGroupSettings(env, inv.projectId);
  const already = (sp.members || []).find((m) => m.userId === auth.userId);
  if (!already) {
    if ((sp.members || []).length >= settings.maxMembers) return errRes("GROUP_FULL", `This group reached its max capacity (${settings.maxMembers} members)`, 409);
    sp.members = [...(sp.members || []), { userId: auth.userId, role: inv.role, joinedAt: now }];
    inv.uses = Number(inv.uses || 0) + 1;
    await env.KV.put(`shared_proj:${inv.projectId}`, JSON.stringify(sp));
    await env.KV.put(`proj_invite:${token}`, JSON.stringify(inv));
  }
  await upsertIndex(env.KV, `shared_projects:user:${auth.userId}`, { id: inv.projectId, name: sp.name, role: already?.role || inv.role, updatedAt: now }, "id", 50);
  return jsonRes({ success: true, action: "project_invite_join", projectId: inv.projectId, projectName: sp.name, role: already?.role || inv.role, alreadyMember: Boolean(already), schemaVersion: 2 });
}

export async function handleProjectSharedList(env, auth) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  if (await ensureCollabTables(env.DB)) {
    const res = await env.DB.prepare(
      `SELECT p.id, p.name, p.description, p.instructions, p.default_style, p.owner_id, m.role, p.updated_at,
              (SELECT COUNT(*) FROM nexus_project_members pm WHERE pm.project_id = p.id) AS member_count,
              (SELECT COUNT(*) FROM nexus_group_threads gt WHERE gt.project_id = p.id) AS thread_count
       FROM nexus_project_members m JOIN nexus_shared_projects p ON p.id = m.project_id
       WHERE m.user_id = ? ORDER BY p.updated_at DESC LIMIT 50`
    ).bind(auth.userId).all().catch(() => ({ results: [] }));
    const projects = [];
    for (const r of (res?.results || [])) {
      const settings = await getGroupSettings(env, r.id);
      projects.push({
        id: r.id, name: r.name, description: r.description || "", instructions: r.instructions || "",
        defaultStyle: r.default_style || settings.defaultStyle || "normal",
        ownerId: r.owner_id, role: r.role, updatedAt: r.updated_at,
        memberCount: Number(r.member_count || 1), threadCount: Number(r.thread_count || 0),
        settings
      });
    }
    return jsonRes({ success: true, action: "project_shared_list", projects, total: projects.length, schemaVersion: 2 });
  }
  const raw = await readIndex(env.KV, `shared_projects:user:${auth.userId}`);
  const projects = [];
  for (const p of raw) {
    const settings = await getGroupSettings(env, p.id);
    const memberCount = await getMemberCount(env, p.id);
    projects.push({ ...p, memberCount, settings });
  }
  return jsonRes({ success: true, action: "project_shared_list", projects, total: projects.length, schemaVersion: 2 });
}

async function resolveUserProfiles(env, userIds) {
  const map = new Map();
  const cleanIds = Array.from(new Set((userIds || []).map((id) => String(id || "").trim()).filter((id) => id && id !== "nexus-ai")));
  if (!cleanIds.length || !env?.DB) return map;
  try {
    const placeholders = cleanIds.map(() => "?").join(", ");
    const res = await env.DB.prepare(
      `SELECT user_id, display_name, email, avatar_url FROM auth_accounts WHERE user_id IN (${placeholders})`
    ).bind(...cleanIds).all().catch(() => ({ results: [] }));
    for (const r of (res?.results || [])) {
      const uidStr = String(r.user_id || "");
      const emailPrefix = r.email ? String(r.email).split("@")[0] : "";
      const displayName = String(r.display_name || "").trim() || emailPrefix || "";
      if (uidStr) {
        map.set(uidStr, {
          userId: uidStr,
          displayName,
          email: String(r.email || ""),
          avatarUrl: String(r.avatar_url || "")
        });
      }
    }
  } catch {}
  return map;
}

function prettyFallbackName(uidStr, existingName = "") {
  const clean = String(existingName || "").trim();
  const id = String(uidStr || "").trim();
  if (clean && clean !== id && !/^usr_[a-z0-9_-]{8,}$/i.test(clean) && !/^anon_/i.test(clean)) return clean;
  if (!id) return "Member";
  if (id === "nexus-ai") return "NEXUS";
  if (id.includes("@")) return id.split("@")[0];
  if (/^usr_/i.test(id)) return `Member ${id.slice(-4).toUpperCase()}`;
  return id.slice(0, 24);
}

export async function handleProjectMembersList(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const projectId = String(body.projectId || body.id || "").trim();
  const access = await getSharedProjectAndRole(env, projectId, auth.userId);
  if (!access || !access.role) return errRes("FORBIDDEN", "Not a member of this project", 403);
  let rawMembers = [];
  if (await ensureCollabTables(env.DB)) {
    const res = await env.DB.prepare("SELECT user_id, role, joined_at FROM nexus_project_members WHERE project_id = ?").bind(projectId).all().catch(() => ({ results: [] }));
    rawMembers = res?.results || [];
  } else {
    rawMembers = access.project?.members || [];
  }
  const ids = rawMembers.map((m) => m.user_id || m.userId).filter(Boolean);
  const profiles = await resolveUserProfiles(env, ids);
  const members = rawMembers.map((m) => {
    const uidStr = String(m.user_id || m.userId || "");
    const prof = profiles.get(uidStr);
    const displayName = prof?.displayName || prettyFallbackName(uidStr, m.displayName || m.display_name || m.nickname || m.name);
    return {
      user_id: uidStr,
      userId: uidStr,
      role: m.role || "editor",
      joined_at: m.joined_at || m.joinedAt || null,
      joinedAt: m.joinedAt || m.joined_at || null,
      displayName,
      nickname: displayName,
      email: prof?.email || "",
      avatarUrl: prof?.avatarUrl || ""
    };
  });
  return jsonRes({ success: true, action: "project_members_list", projectId, members, myRole: access.role, schemaVersion: 2 });
}

export async function handleGroupThreadDelete(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const projectId = String(body.projectId || "").trim();
  const threadId = String(body.threadId || body.id || "").trim();
  if (!projectId || !threadId) return errRes("PARAMS_REQUIRED", "projectId and threadId required", 400);
  const access = await getSharedProjectAndRole(env, projectId, auth.userId);
  if (!access || !["owner", "editor"].includes(access.role)) return errRes("FORBIDDEN", "Editor or owner access required", 403);
  if (await ensureCollabTables(env.DB)) {
    await env.DB.prepare("DELETE FROM nexus_group_messages WHERE thread_id = ? AND project_id = ?").bind(threadId, projectId).run().catch(() => {});
    await env.DB.prepare("DELETE FROM nexus_group_threads WHERE id = ? AND project_id = ?").bind(threadId, projectId).run().catch(() => {});
  } else {
    await env.KV.delete(`grp_msgs:${threadId}`).catch(() => {});
    await removeFromIndex(env.KV, `grp_threads:${projectId}`, threadId, "id");
  }
  return jsonRes({ success: true, action: "group_thread_delete", projectId, threadId, schemaVersion: 2 });
}

export async function handleProjectRename(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const projectId = String(body.projectId || body.id || "").trim();
  const name = sanitizeText(body.name || body.title || "", 80);
  if (!projectId || !name) return errRes("PARAMS_REQUIRED", "projectId and name required", 400);
  const access = await getSharedProjectAndRole(env, projectId, auth.userId);
  if (!access || access.role !== "owner") return errRes("OWNER_ONLY", "Only group owner can rename", 403);
  const now = nowIso();
  if (await ensureCollabTables(env.DB)) {
    await env.DB.prepare("UPDATE nexus_shared_projects SET name = ?, updated_at = ? WHERE id = ?").bind(name, now, projectId).run().catch(() => {});
  } else if (access.project) {
    access.project.name = name;
    access.project.updatedAt = now;
    await env.KV.put(`shared_proj:${projectId}`, JSON.stringify(access.project));
  }
  return jsonRes({ success: true, action: "project_rename", projectId, name, schemaVersion: 2 });
}

export async function handleProjectDelete(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const projectId = String(body.projectId || body.id || "").trim();
  if (!projectId) return errRes("PARAMS_REQUIRED", "projectId required", 400);
  const access = await getSharedProjectAndRole(env, projectId, auth.userId);
  if (!access || access.role !== "owner") return errRes("OWNER_ONLY", "Only group owner can delete this group", 403);
  if (await ensureCollabTables(env.DB)) {
    const membersRes = await env.DB.prepare("SELECT user_id FROM nexus_project_members WHERE project_id = ?").bind(projectId).all().catch(() => ({ results: [] }));
    await env.DB.prepare("DELETE FROM nexus_group_messages WHERE project_id = ?").bind(projectId).run().catch(() => {});
    await env.DB.prepare("DELETE FROM nexus_group_threads WHERE project_id = ?").bind(projectId).run().catch(() => {});
    await env.DB.prepare("DELETE FROM nexus_project_members WHERE project_id = ?").bind(projectId).run().catch(() => {});
    await env.DB.prepare("DELETE FROM nexus_shared_projects WHERE id = ?").bind(projectId).run().catch(() => {});
    for (const r of (membersRes?.results || [])) {
      if (r?.user_id) await removeFromIndex(env.KV, `shared_projects:user:${r.user_id}`, projectId, "id").catch(() => {});
    }
  } else {
    const sp = access.project || {};
    for (const m of (sp.members || [])) {
      const uidStr = m.userId || m.user_id;
      if (uidStr) await removeFromIndex(env.KV, `shared_projects:user:${uidStr}`, projectId, "id").catch(() => {});
    }
    await env.KV.delete(`shared_proj:${projectId}`).catch(() => {});
    await env.KV.delete(`grp_threads:${projectId}`).catch(() => {});
  }
  await removeFromIndex(env.KV, `shared_projects:user:${auth.userId}`, projectId, "id").catch(() => {});
  return jsonRes({ success: true, action: "project_delete", projectId, deleted: true, schemaVersion: 2 });
}

export async function handleProjectMemberRole(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const projectId = String(body.projectId || "").trim();
  const targetUserId = String(body.memberUserId || body.userId || "").trim();
  const role = ["editor", "viewer"].includes(String(body.role || "").toLowerCase()) ? String(body.role).toLowerCase() : "";
  if (!projectId || !targetUserId || !role) return errRes("PARAMS_REQUIRED", "projectId, memberUserId, role ('editor'|'viewer') required", 400);
  const access = await getSharedProjectAndRole(env, projectId, auth.userId);
  if (!access || access.role !== "owner") return errRes("OWNER_ONLY", "Only project owner can change roles", 403);
  if (await ensureCollabTables(env.DB)) {
    await env.DB.prepare("UPDATE nexus_project_members SET role = ? WHERE project_id = ? AND user_id = ? AND role != 'owner'").bind(role, projectId, targetUserId).run();
  } else {
    const sp = access.project;
    sp.members = (sp.members || []).map((m) => (m.userId === targetUserId && m.role !== "owner") ? { ...m, role } : m);
    await env.KV.put(`shared_proj:${projectId}`, JSON.stringify(sp));
  }
  return jsonRes({ success: true, action: "project_member_role", projectId, memberUserId: targetUserId, role, schemaVersion: 2 });
}

export async function handleProjectMemberRemove(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const projectId = String(body.projectId || "").trim();
  const targetUserId = String(body.memberUserId || body.userId || "").trim();
  const access = await getSharedProjectAndRole(env, projectId, auth.userId);
  if (!access || (access.role !== "owner" && auth.userId !== targetUserId)) return errRes("FORBIDDEN", "Only owner or self can remove member", 403);
  if (await ensureCollabTables(env.DB)) {
    await env.DB.prepare("DELETE FROM nexus_project_members WHERE project_id = ? AND user_id = ? AND role != 'owner'").bind(projectId, targetUserId).run();
  } else {
    const sp = access.project;
    sp.members = (sp.members || []).filter((m) => !(m.userId === targetUserId && m.role !== "owner"));
    await env.KV.put(`shared_proj:${projectId}`, JSON.stringify(sp));
  }
  await removeFromIndex(env.KV, `shared_projects:user:${targetUserId}`, projectId, "id");
  return jsonRes({ success: true, action: "project_member_remove", projectId, removed: targetUserId, schemaVersion: 2 });
}

export async function handleGroupThreadCreate(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const projectId = String(body.projectId || "").trim();
  const title = sanitizeText(body.title || "Group Chat", 120);
  const access = await promotePersonalProjectIfOwned(env, projectId, auth.userId);
  if (!access || !["owner", "editor"].includes(access.role)) return errRes("FORBIDDEN", "Editor or owner access required", 403);
  const id = uid("grp");
  const now = nowIso();
  const thread = { id, projectId, title, createdBy: auth.userId, createdAt: now, updatedAt: now };
  if (await ensureCollabTables(env.DB)) {
    await env.DB.prepare("INSERT INTO nexus_group_threads (id, project_id, title, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").bind(id, projectId, title, auth.userId, now, now).run();
  } else {
    await upsertIndex(env.KV, `grp_threads:${projectId}`, thread, "id", 50);
  }
  return jsonRes({ success: true, action: "group_thread_create", thread, schemaVersion: 2 });
}

export async function handleGroupThreadList(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const projectId = String(body.projectId || "").trim();
  const access = await getSharedProjectAndRole(env, projectId, auth.userId);
  if (!access || !access.role) return errRes("FORBIDDEN", "Project membership required", 403);
  if (await ensureCollabTables(env.DB)) {
    const res = await env.DB.prepare("SELECT id, project_id, title, created_by, created_at, updated_at FROM nexus_group_threads WHERE project_id = ? ORDER BY updated_at DESC LIMIT 50").bind(projectId).all().catch(() => ({ results: [] }));
    return jsonRes({ success: true, action: "group_thread_list", threads: res?.results || [], schemaVersion: 2 });
  }
  const threads = await readIndex(env.KV, `grp_threads:${projectId}`);
  return jsonRes({ success: true, action: "group_thread_list", threads, schemaVersion: 2 });
}

export async function handleGroupThreadMessages(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const projectId = String(body.projectId || "").trim();
  const threadId = String(body.threadId || "").trim();
  const access = await getSharedProjectAndRole(env, projectId, auth.userId);
  if (!access || !access.role) return errRes("FORBIDDEN", "Project membership required", 403);
  let rawMsgs = [];
  if (await ensureCollabTables(env.DB)) {
    const res = await env.DB.prepare("SELECT id, thread_id, user_id, sender_name, role, content, created_at FROM nexus_group_messages WHERE thread_id = ? AND project_id = ? ORDER BY created_at ASC LIMIT 120").bind(threadId, projectId).all().catch(() => ({ results: [] }));
    rawMsgs = res?.results || [];
  } else {
    rawMsgs = await readIndex(env.KV, `grp_msgs:${threadId}`);
  }
  const uids = rawMsgs.map((m) => m.user_id || m.userId).filter((id) => id && id !== "nexus-ai");
  const profiles = await resolveUserProfiles(env, uids);
  const messages = rawMsgs.map((m) => {
    const uidStr = String(m.user_id || m.userId || "");
    const isAi = m.role === "assistant" || uidStr === "nexus-ai";
    const prof = profiles.get(uidStr);
    const resolvedName = isAi
      ? "NEXUS"
      : (prof?.displayName || prettyFallbackName(uidStr, m.sender_name || m.senderName));
    return {
      ...m,
      user_id: uidStr,
      userId: uidStr,
      sender_name: resolvedName,
      senderName: resolvedName,
      avatarUrl: isAi ? "" : (prof?.avatarUrl || "")
    };
  });
  return jsonRes({ success: true, action: "group_thread_messages", messages, schemaVersion: 2 });
}

export async function handleGroupThreadSend(env, auth, body, deps) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const projectId = String(body.projectId || "").trim();
  const threadId = String(body.threadId || "").trim();
  const content = sanitizeText(body.message || body.content || "", 4000);
  if (!projectId || !threadId || !content) return errRes("PARAMS_REQUIRED", "projectId, threadId, and message required", 400);
  const access = await getSharedProjectAndRole(env, projectId, auth.userId);
  if (!access || !["owner", "editor"].includes(access.role)) return errRes("FORBIDDEN", "Editor or owner access required", 403);

  const profMap = await resolveUserProfiles(env, [auth.userId]);
  const myProf = profMap.get(String(auth.userId));
  const reqName = sanitizeText(body.senderName || "", 48);
  const senderName = (reqName && reqName !== auth.userId && !/^usr_[a-z0-9_-]{8,}$/i.test(reqName))
    ? reqName
    : (myProf?.displayName || prettyFallbackName(auth.userId, reqName));
  const now = nowIso();
  const userMsg = {
    id: uid("gm"), threadId, projectId,
    userId: auth.userId, user_id: auth.userId,
    senderName, sender_name: senderName,
    avatarUrl: myProf?.avatarUrl || "",
    role: "user", content, createdAt: now, created_at: now
  };

  let history = [];
  const useDb = await ensureCollabTables(env.DB);
  if (useDb) {
    await env.DB.prepare("INSERT INTO nexus_group_messages (id, thread_id, project_id, user_id, sender_name, role, content, meta_json, created_at) VALUES (?, ?, ?, ?, ?, 'user', ?, '{}', ?)").bind(userMsg.id, threadId, projectId, auth.userId, senderName, content, now).run();
    await env.DB.prepare("UPDATE nexus_group_threads SET updated_at = ? WHERE id = ?").bind(now, threadId).run().catch(() => {});
    const res = await env.DB.prepare("SELECT sender_name, role, content FROM nexus_group_messages WHERE thread_id = ? AND project_id = ? ORDER BY created_at DESC LIMIT 20").bind(threadId, projectId).all().catch(() => ({ results: [] }));
    history = (res?.results || []).reverse();
  } else {
    const prev = await readIndex(env.KV, `grp_msgs:${threadId}`);
    const next = [...prev, userMsg].slice(-80);
    await env.KV.put(`grp_msgs:${threadId}`, JSON.stringify(next));
    history = next.slice(-20).map((m) => ({ sender_name: m.senderName, role: m.role, content: m.content }));
  }

  const settings = await getGroupSettings(env, projectId);
  const mentionsAi = /@nexus\b/i.test(content);
  const shouldInvokeAi = body.invokeAi === true || (body.invokeAi !== false && (settings.aiAutoReply !== false || mentionsAi));

  const buildPrompt = () => {
    const proj = access.project;
    const docsText = (proj?.docs || []).slice(-6).map((d) => `### ${d.title}\n${String(d.content || "").slice(0, 1200)}`).join("\n\n");
    const memHist = settings.memoryEnabled === false ? history.slice(-1) : history;
    const transcript = memHist.map((m) => `${m.role === "assistant" ? "NEXUS" : m.sender_name}: ${String(m.content || "").slice(0, 600)}`).join("\n");
    const styleNote = settings.defaultStyle && settings.defaultStyle !== "normal" ? `Preferred style: ${settings.defaultStyle}.` : "";
    return `You are collaborating inside a shared project group chat: "${proj?.name || projectId}".\n${styleNote}\n${proj?.instructions ? `Project instructions:\n${proj.instructions}\n` : ""}${docsText ? `\nProject docs:\n${docsText}\n` : ""}\nConversation (multi-user — keep track of who said what):\n${transcript}\n\nRespond helpfully to the latest message by ${senderName}.`;
  };

  const persistAiMsg = async (aiText, modelName) => {
    const aiNow = nowIso();
    const msg = {
      id: uid("gm"), threadId, projectId,
      userId: "nexus-ai", user_id: "nexus-ai",
      senderName: "NEXUS", sender_name: "NEXUS",
      role: "assistant", content: aiText, model: modelName || "auto",
      createdAt: aiNow, created_at: aiNow
    };
    if (useDb) {
      await env.DB.prepare("INSERT INTO nexus_group_messages (id, thread_id, project_id, user_id, sender_name, role, content, meta_json, created_at) VALUES (?, ?, ?, 'nexus-ai', 'NEXUS', 'assistant', ?, ?, ?)").bind(msg.id, threadId, projectId, aiText, JSON.stringify({ model: msg.model }), aiNow).run();
      await env.DB.prepare("UPDATE nexus_group_threads SET updated_at = ? WHERE id = ?").bind(aiNow, threadId).run();
    } else {
      const prev2 = await readIndex(env.KV, `grp_msgs:${threadId}`);
      await env.KV.put(`grp_msgs:${threadId}`, JSON.stringify([...prev2, msg].slice(-80)));
    }
    return msg;
  };

  // Real-time SSE streaming mode for Group Chat
  if (body.stream === true) {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const sendEvt = (payload) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        };
        try {
          sendEvt({ type: "user_message", message: userMsg });
          if (!shouldInvokeAi) {
            sendEvt({ type: "done", userMessage: userMsg, assistantMessage: null, aiTriggered: false });
            controller.close();
            return;
          }
          const prompt = buildPrompt();
          let fullText = "";
          let usedModel = "auto";
          if (typeof deps.streamLLM === "function") {
            try {
              const gen = deps.streamLLM([{ role: "user", content: prompt }], prompt, { webSearch: false, priority: "quality" });
              for await (const part of gen) {
                if (typeof part === "string" && part) {
                  fullText += part;
                  sendEvt({ type: "delta", text: part });
                } else if (part && typeof part === "object") {
                  const chunk = part.text || part.delta || part.content || "";
                  if (part.model) usedModel = String(part.model);
                  if (chunk) {
                    fullText += chunk;
                    sendEvt({ type: "delta", text: chunk });
                  }
                }
              }
            } catch {}
          }
          if (!fullText.trim()) {
            const aiOut = await deps.runLLM(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "quality" });
            fullText = String(aiOut?.response || "");
            usedModel = aiOut?.model || usedModel;
            if (fullText) sendEvt({ type: "delta", text: fullText });
          }
          const aiMsg = await persistAiMsg(fullText, usedModel);
          sendEvt({ type: "done", userMessage: userMsg, assistantMessage: aiMsg, aiTriggered: true });
        } catch (err) {
          sendEvt({ type: "error", error: String(err?.message || err || "Stream failed") });
        } finally {
          controller.close();
        }
      }
    });
    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, X-User-ID, X-API-Key, X-Session-ID"
      }
    });
  }

  let aiMsg = null;
  if (shouldInvokeAi) {
    const prompt = buildPrompt();
    const aiOut = await deps.runLLM(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "quality" });
    aiMsg = await persistAiMsg(String(aiOut?.response || ""), aiOut?.model || "auto");
  }
  return jsonRes({ success: true, action: "group_thread_send", userMessage: userMsg, assistantMessage: aiMsg, aiTriggered: Boolean(aiMsg), response: aiMsg?.content || "", schemaVersion: 2 });
}

// ═══════════════════════════════════════════════════════════════════════════
// #15 PROACTIVE OVERNIGHT DISCOVERY CARDS (Pulse v2)
// ═══════════════════════════════════════════════════════════════════════════

const PULSE_USERS_IDX = "pulse:users_index";
function pulseCfgKey(userId) { return `pulse_cfg:${userId}`; }
function pulseFeedKey(userId) { return `pulse_feed:${userId}`; }

export async function handlePulseSettings(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const prev = (await env.KV.get(pulseCfgKey(auth.userId), { type: "json" }).catch(() => null)) || {};
  const cfg = {
    enabled: body.enabled !== undefined ? !!body.enabled : (prev.enabled !== false),
    deliveryHourIst: Math.min(Math.max(Number(body.deliveryHourIst ?? prev.deliveryHourIst ?? 7), 0), 23),
    maxCards: Math.min(Math.max(Number(body.maxCards ?? prev.maxCards ?? 4), 1), 6),
    muteTopics: Array.isArray(body.muteTopics) ? body.muteTopics.slice(0, 30).map((t) => sanitizeText(t, 60).toLowerCase()) : (prev.muteTopics || []),
    boostTopics: Array.isArray(body.boostTopics) ? body.boostTopics.slice(0, 30).map((t) => sanitizeText(t, 60).toLowerCase()) : (prev.boostTopics || []),
    updatedAt: nowIso()
  };
  await env.KV.put(pulseCfgKey(auth.userId), JSON.stringify(cfg));
  if (cfg.enabled) await upsertIndex(env.KV, PULSE_USERS_IDX, { id: auth.userId, hourIst: cfg.deliveryHourIst }, "id", 200);
  else await removeFromIndex(env.KV, PULSE_USERS_IDX, auth.userId, "id");
  return jsonRes({ success: true, action: "pulse_settings", settings: cfg, schemaVersion: 2 });
}

export async function generatePulseCardsForUser(env, userId, deps, opts = {}) {
  const cfg = (await env.KV.get(pulseCfgKey(userId), { type: "json" }).catch(() => null)) || { enabled: true, maxCards: 4, muteTopics: [], boostTopics: [], deliveryHourIst: 7 };
  if (!opts.force && cfg.enabled === false) return { skipped: true, reason: "disabled" };

  const memories = (await env.KV.get(`explicit_memory:${userId}`, { type: "json" }).catch(() => [])) || [];
  const projects = await readIndex(env.KV, `projects:user:${userId}`);
  const hist = await readIndex(env.KV, `history_idx:${userId}`);
  const muted = new Set((cfg.muteTopics || []).map((t) => String(t).toLowerCase()));

  const profileText = [
    memories.filter((m) => m && !m.paused).slice(0, 12).map((m) => `- ${m.fact}`).join("\n"),
    projects.slice(0, 5).map((p) => `- Project: ${p.name}`).join("\n"),
    hist.slice(0, 8).map((h) => `- Recent chat: ${String(h.user || h.u || "").slice(0, 120)}`).join("\n"),
    (cfg.boostTopics || []).length ? `Liked topics: ${cfg.boostTopics.join(", ")}` : "",
    muted.size ? `Muted topics (DO NOT pick): ${[...muted].join(", ")}` : ""
  ].filter(Boolean).join("\n");

  const topicPrompt = `Based on this user's interests, active projects, and recent chats, pick ${cfg.maxCards || 4} crisp, non-redundant topics for an overnight proactive morning briefing (like ChatGPT Pulse).\n${profileText || "General tech, AI engineering, productivity"}\n\nReturn JSON array ONLY: [{"topic":"short search query","whyForYou":"1 short sentence"}].`;
  const tOut = await deps.runLLM(topicPrompt, [{ role: "user", content: topicPrompt }], { webSearch: false, priority: "speed" });
  let topics = safeParseJson(tOut?.response, null);
  if (!Array.isArray(topics) || !topics.length) {
    topics = (opts.fallbackTopics || ["AI agent engineering latest updates", "Cloudflare Workers news", "Developer productivity tools"]).map((t) => ({ topic: t, whyForYou: "Matched to your workspace focus" }));
  }
  topics = topics.filter((t) => t && t.topic && !muted.has(String(t.topic).toLowerCase())).slice(0, cfg.maxCards || 4);

  const cardResults = await Promise.allSettled(topics.map(async (tp) => {
    let research = "";
    let sources = [];
    if (deps.search) {
      try {
        const sr = await deps.search(String(tp.topic));
        research = String(sr?.content || "").slice(0, 2200);
        sources = (sr?.sources || []).slice(0, 4);
      } catch {}
    }
    const cardPrompt = `Write one crisp morning discovery card for "${tp.topic}".\n${research ? `Live sources:\n${research}\n` : ""}Return JSON only: {"headline":"max 70 chars","summary":"2-3 punchy sentences","category":"tech|project|learning|news|market","actionSuggestion":"1 short actionable follow-up prompt"}.`;
    const cOut = await deps.runLLM(cardPrompt, [{ role: "user", content: cardPrompt }], { webSearch: false, priority: "speed" });
    const parsed = safeParseJson(cOut?.response, null) || {};
    return {
      id: uid("pls"),
      topic: sanitizeText(tp.topic, 80),
      category: sanitizeText(parsed.category || "tech", 24),
      headline: sanitizeText(parsed.headline || tp.topic, 90),
      summary: sanitizeText(parsed.summary || research.slice(0, 280) || "Fresh update queued for you.", 500),
      whyForYou: sanitizeText(tp.whyForYou || "Picked from your recent activity", 160),
      actionSuggestion: sanitizeText(parsed.actionSuggestion || `Deep dive into ${tp.topic}`, 140),
      sources,
      feedback: null,
      createdAt: nowIso()
    };
  }));
  const cards = cardResults.filter((r) => r.status === "fulfilled" && r.value).map((r) => r.value);

  const existing = await readIndex(env.KV, pulseFeedKey(userId));
  await env.KV.put(pulseFeedKey(userId), JSON.stringify([...cards, ...existing].slice(0, 40)));
  await env.KV.put(`pulse_last_date:${userId}`, new Date().toISOString().slice(0, 10));
  await env.KV.put(`pending_notification:${userId}`, `Morning Pulse ready: ${cards.length} discovery cards (${cards[0]?.headline || ""}).`);
  return { skipped: false, cards };
}

export async function handlePulseGenerate(env, auth, body, deps) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const out = await generatePulseCardsForUser(env, auth.userId, deps, { force: true, fallbackTopics: body.topics });
  return jsonRes({ success: true, action: "pulse_generate", ...out, total: out.cards?.length || 0, schemaVersion: 2 });
}

export async function handlePulseFeed(env, auth) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const all = await readIndex(env.KV, pulseFeedKey(auth.userId));
  const cards = all.filter((c) => c && c.feedback !== "dismissed");
  const saved = all.filter((c) => c && c.feedback === "saved");
  return jsonRes({ success: true, action: "pulse_feed", cards, saved, total: cards.length, schemaVersion: 2 });
}

export async function handlePulseFeedback(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.cardId || body.id || "").trim();
  const feedback = ["liked", "saved", "dismissed", "like", "save", "dismiss"].includes(String(body.feedback || "").toLowerCase())
    ? String(body.feedback).toLowerCase().replace(/^like$/, "liked").replace(/^save$/, "saved").replace(/^dismiss$/, "dismissed")
    : "";
  if (!id || !feedback) return errRes("FEEDBACK_REQUIRED", "cardId and feedback ('like'|'save'|'dismiss') required", 400);
  const all = await readIndex(env.KV, pulseFeedKey(auth.userId));
  const hit = all.find((c) => c && c.id === id);
  if (!hit) return errRes("CARD_NOT_FOUND", "Pulse card not found", 404);
  hit.feedback = feedback;
  await env.KV.put(pulseFeedKey(auth.userId), JSON.stringify(all));

  const cfg = (await env.KV.get(pulseCfgKey(auth.userId), { type: "json" }).catch(() => null)) || { muteTopics: [], boostTopics: [] };
  const t = String(hit.topic || "").toLowerCase();
  if (feedback === "dismissed" && t) cfg.muteTopics = [...new Set([...(cfg.muteTopics || []), t])].slice(-30);
  if (feedback === "liked" && t) cfg.boostTopics = [...new Set([...(cfg.boostTopics || []), t])].slice(-30);
  await env.KV.put(pulseCfgKey(auth.userId), JSON.stringify(cfg));
  return jsonRes({ success: true, action: "pulse_feedback", cardId: id, feedback, schemaVersion: 2 });
}

export async function runDuePulse(env, deps) {
  try {
    const users = await readIndex(env.KV, PULSE_USERS_IDX);
    if (!users.length) return { ran: 0 };
    const today = new Date().toISOString().slice(0, 10);
    const curHour = isValidIstHour(new Date());
    let ran = 0;
    for (const u of users) {
      if (ran >= 1) break;
      if (!u || !u.id || Number(u.hourIst ?? 7) !== curHour) continue;
      const lastDate = await env.KV.get(`pulse_last_date:${u.id}`).catch(() => null);
      if (lastDate === today) continue;
      const out = await generatePulseCardsForUser(env, u.id, deps, { force: false });
      if (!out.skipped) ran++;
    }
    return { ran };
  } catch {
    return { ran: 0 };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// #16 INLINE @APP DISCOVERY & 1-TAP CONNECT + RISK CONFIRMATION
// ═══════════════════════════════════════════════════════════════════════════

const HIGH_RISK_RE = /\b(delete|remove|drop|destroy|transfer|pay|buy|purchase|charge|refund|send|post|publish|invite|grant|revoke|merge|force)\b/i;
const MED_RISK_RE = /\b(create|update|write|edit|append|modify|upload|schedule|add|assign|comment|reply)\b/i;

export function classifyActionRisk(actionName = "", message = "") {
  const s = `${actionName} ${message}`.replace(/[_-]+/g, " ");
  if (HIGH_RISK_RE.test(s)) return { level: "high", requiresConfirmation: true, reason: "External write, send, delete, or financial action detected." };
  if (MED_RISK_RE.test(s)) return { level: "medium", requiresConfirmation: true, reason: "State-changing write action detected." };
  return { level: "low", requiresConfirmation: false, reason: "Read-only lookup." };
}

export async function discoverAppsForInput({ env, userId, query, pluginRegistry, mcpConnectors, listIntegrations, listCustomMcps, workerBase = "https://nexus-a1.apikeyakhilka.workers.dev" }) {
  const raw = String(query || "");
  const mentions = [...raw.matchAll(/@([a-zA-Z0-9_-]{1,30})/g)].map((m) => m[1].toLowerCase());
  const isAutocomplete = mentions.length > 0 || raw.trim().startsWith("@");
  const filterTerms = mentions.length ? mentions : (raw.trim() ? [raw.trim().toLowerCase().replace(/^@/, "")] : []);

  let connectedRows = [];
  if (userId && userId !== "anonymous" && listIntegrations) {
    try { connectedRows = await listIntegrations(env, userId); } catch {}
  }
  const connectedSet = new Set((connectedRows || []).map((r) => String(r.app_name || r.app || r.provider || "").toLowerCase()).filter(Boolean));

  const catalogMap = new Map();
  for (const [id, info] of Object.entries(pluginRegistry || {})) {
    const key = id.toLowerCase();
    catalogMap.set(key, {
      id, name: id.charAt(0).toUpperCase() + id.slice(1), source: "oauth_plugin",
      tools: (info?.tools || []).map((t) => ({ name: t.name, description: t.description || "", risk: classifyActionRisk(t.name).level })),
      authType: "oauth2", connectUrl: `${workerBase}/oauth/${encodeURIComponent(id)}`, oauthAction: "integration_connect"
    });
  }
  const mcpList = Array.isArray(mcpConnectors) ? mcpConnectors : Object.values(mcpConnectors || {});
  for (const c of mcpList) {
    if (!c || !c.id) continue;
    const key = String(c.id).toLowerCase();
    if (catalogMap.has(key)) {
      const existing = catalogMap.get(key);
      existing.mcpAvailable = true;
      existing.mcpOauthAction = "mcp_oauth_start";
    } else {
      catalogMap.set(key, {
        id: c.id, name: c.name || c.id, source: "mcp_gateway",
        tools: [], authType: c.auth || "oauth2", oauthReady: c.oauthReady !== false,
        note: c.note || null, oauthAction: "mcp_oauth_start"
      });
    }
  }
  if (userId && userId !== "anonymous" && listCustomMcps) {
    try {
      const cm = await listCustomMcps(env, userId);
      for (const c of (cm?.connectors || [])) {
        catalogMap.set(String(c.id).toLowerCase(), { id: c.id, name: c.name || c.id, source: "custom_mcp", tools: [], authType: "custom", oauthAction: "mcp_custom_oauth_start", connectedOverride: true });
      }
    } catch {}
  }

  const matched = [];
  for (const [key, item] of catalogMap.entries()) {
    const hit = !filterTerms.length || filterTerms.some((term) => key.includes(term) || String(item.name).toLowerCase().includes(term));
    if (hit) matched.push(item);
  }

  const connected = [];
  const unconnected = [];
  for (const m of matched.slice(0, 20)) {
    const isConn = !!m.connectedOverride || connectedSet.has(m.id.toLowerCase());
    const risk = classifyActionRisk("", raw);
    const enriched = {
      ...m, connected: isConn,
      connectCta: isConn ? null : { label: `Connect ${m.name}`, action: m.oauthAction, connector: m.id, url: m.connectUrl || null },
      riskLevel: risk.level
    };
    if (isConn) connected.push(enriched);
    else unconnected.push(enriched);
  }

  const risk = classifyActionRisk("", raw);
  const confirmation = (mentions.length && risk.requiresConfirmation)
    ? { required: true, targetApp: (connected[0] || unconnected[0])?.id || mentions[0], riskLevel: risk.level, reason: risk.reason, preview: raw.slice(0, 240) }
    : null;

  return { mentions, isAutocomplete, connected, unconnected, confirmation };
}

export async function handleAppDiscover(env, auth, body, deps) {
  const res = await discoverAppsForInput({
    env, userId: auth?.userId, query: body.query || body.message || body.q || "",
    pluginRegistry: deps.pluginRegistry, mcpConnectors: deps.mcpConnectors,
    listIntegrations: deps.listIntegrations, listCustomMcps: deps.listCustomMcps,
    workerBase: deps.workerUrl
  });
  return jsonRes({ success: true, action: "app_discover", ...res, schemaVersion: 2 });
}

export async function handleAppActionConfirm(env, auth, body, deps) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const app = sanitizeText(body.app || body.connector || "", 60);
  const actionName = sanitizeText(body.tool || body.appAction || "", 80);
  if (!app || !actionName) return errRes("APP_ACTION_REQUIRED", "app and tool are required", 400);
  const risk = classifyActionRisk(actionName, JSON.stringify(body.params || {}));
  const approval = {
    id: uid("apr"),
    userId: auth.userId,
    workflowId: `app:${app}`,
    workflowName: `@${app} · ${actionName}`,
    runId: uid("call"),
    stepIndex: 0,
    stepName: `${app}.${actionName}`,
    stepType: "app_action_confirm",
    action: actionName,
    params: body.params || {},
    riskLevel: risk.level,
    preview: `${risk.level.toUpperCase()} risk — Execute ${app}.${actionName}: ${JSON.stringify(body.params || {}).slice(0, 180)}`,
    status: "pending",
    decision: null,
    createdAt: nowIso(),
    decidedAt: null
  };
  if (deps.saveApproval) await deps.saveApproval(env, auth.userId, approval);
  return jsonRes({ success: true, action: "app_action_confirm", risk, approval, schemaVersion: 2 });
}

// ═══════════════════════════════════════════════════════════════════════════
// #17 TABLE-AWARE HIGH-FIDELITY DOC PARSER (RAG v2: CSV/MD/JSON/HTML/DOCX/XLSX/PDF)
// ═══════════════════════════════════════════════════════════════════════════

/** RFC-4180 CSV / TSV parser supporting quotes, escaped quotes, and multiline cells. */
export function parseDelimitedTable(text, delimiter = null) {
  const src = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!delimiter) {
    const firstLine = src.split("\n")[0] || "";
    const tabs = (firstLine.match(/\t/g) || []).length;
    const commas = (firstLine.match(/,/g) || []).length;
    const semis = (firstLine.match(/;/g) || []).length;
    delimiter = tabs > commas ? "\t" : (semis > commas ? ";" : ",");
  }
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== "")) rows.push(row);
  if (!rows.length) return null;
  return { name: "Sheet1", headers: rows[0], rows: rows.slice(1) };
}

export function extractMarkdownTables(text) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  const tables = [];
  let i = 0;
  while (i < lines.length - 1) {
    if (lines[i].includes("|") && /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/.test(lines[i + 1])) {
      const splitRow = (ln) => ln.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
      const headers = splitRow(lines[i]);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].includes("|")) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      if (headers.length && rows.length) tables.push({ name: `Table${tables.length + 1}`, headers, rows });
      continue;
    }
    i++;
  }
  return tables;
}

function decodeXmlEntities(s) {
  return String(s || "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");
}

async function decompressStreamBytes(bytes, format = "deflate-raw") {
  const ds = new DecompressionStream(format);
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const ab = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(ab);
}

/** Pure JS ZIP reader (reads Central Directory, supports stored=0 & deflate=8 via Web DecompressionStream). */
export async function readZipEntries(zipBytes) {
  const dv = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  let eocd = -1;
  for (let i = zipBytes.length - 22; i >= Math.max(0, zipBytes.length - 65558); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Invalid ZIP (no EOCD)");
  const cdOffset = dv.getUint32(eocd + 16, true);
  const total = dv.getUint16(eocd + 10, true);
  const td = new TextDecoder("utf-8");
  const files = new Map();
  let ptr = cdOffset;
  for (let i = 0; i < total && ptr + 46 <= zipBytes.length; i++) {
    if (dv.getUint32(ptr, true) !== 0x02014b50) break;
    const method = dv.getUint16(ptr + 10, true);
    const compSize = dv.getUint32(ptr + 20, true);
    const nameLen = dv.getUint16(ptr + 28, true);
    const extraLen = dv.getUint16(ptr + 30, true);
    const commentLen = dv.getUint16(ptr + 32, true);
    const localOffset = dv.getUint32(ptr + 42, true);
    const name = td.decode(zipBytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/") || compSize > 8 * 1024 * 1024) continue;
    const lhNameLen = dv.getUint16(localOffset + 26, true);
    const lhExtraLen = dv.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
    const compSlice = zipBytes.subarray(dataStart, dataStart + compSize);
    files.set(name, async () => {
      if (method === 0) return td.decode(compSlice);
      if (method === 8) return td.decode(await decompressStreamBytes(compSlice, "deflate-raw"));
      throw new Error(`Unsupported ZIP method ${method}`);
    });
  }
  return files;
}

function colLettersToIndex(ref) {
  const letters = (String(ref || "").match(/^[A-Z]+/i) || [""])[0].toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i++) idx = idx * 26 + (letters.charCodeAt(i) - 64);
  return Math.max(0, idx - 1);
}

export async function parseXlsxBase64(b64) {
  const entries = await readZipEntries(b64ToBytes(b64));
  const sharedStrings = [];
  if (entries.has("xl/sharedStrings.xml")) {
    const ssXml = await entries.get("xl/sharedStrings.xml")();
    for (const m of ssXml.matchAll(/<si[\s\S]*?>([\s\S]*?)<\/si>/g)) {
      const txt = [...m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => decodeXmlEntities(t[1])).join("");
      sharedStrings.push(txt);
    }
  }
  const sheetNames = {};
  if (entries.has("xl/workbook.xml")) {
    const wbXml = await entries.get("xl/workbook.xml")();
    let idx = 1;
    for (const m of wbXml.matchAll(/<sheet\s[^>]*name="([^"]+)"/g)) {
      sheetNames[`xl/worksheets/sheet${idx}.xml`] = decodeXmlEntities(m[1]);
      idx++;
    }
  }
  const tables = [];
  for (const name of entries.keys()) {
    if (!/^xl\/worksheets\/sheet\d+\.xml$/i.test(name)) continue;
    const xml = await entries.get(name)();
    const gridRows = [];
    for (const rm of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const rowArr = [];
      for (const cm of rm[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)) {
        const attrs = cm[1];
        const inner = cm[2];
        const ref = (attrs.match(/\br="([A-Z]+\d+)"/i) || [])[1];
        const cType = (attrs.match(/\bt="([^"]+)"/i) || [])[1] || "";
        const colIdx = ref ? colLettersToIndex(ref) : rowArr.length;
        let val = "";
        if (cType === "s") {
          const v = (inner.match(/<v>([^<]*)<\/v>/) || [])[1];
          val = sharedStrings[Number(v)] ?? "";
        } else if (cType === "inlineStr") {
          val = [...inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => decodeXmlEntities(t[1])).join("");
        } else {
          const v = (inner.match(/<v>([^<]*)<\/v>/) || [])[1];
          val = v !== undefined ? decodeXmlEntities(v) : "";
        }
        rowArr[colIdx] = String(val).trim();
      }
      if (rowArr.some((x) => x !== undefined && x !== "")) {
        gridRows.push(rowArr.map((x) => x ?? ""));
      }
    }
    if (gridRows.length) {
      const maxCols = Math.max(...gridRows.map((r) => r.length));
      const norm = gridRows.map((r) => Array.from({ length: maxCols }, (_, i) => r[i] ?? ""));
      tables.push({ name: sheetNames[name] || name.split("/").pop().replace(".xml", ""), headers: norm[0], rows: norm.slice(1) });
    }
  }
  return { format: "xlsx", tables, pages: tables.map((t, i) => ({ page: i + 1, text: `Sheet: ${t.name}\n${[t.headers, ...t.rows].map((r) => r.join(" | ")).join("\n")}` })) };
}

export async function parseDocxBase64(b64) {
  const entries = await readZipEntries(b64ToBytes(b64));
  if (!entries.has("word/document.xml")) throw new Error("DOCX missing word/document.xml");
  const xml = await entries.get("word/document.xml")();
  const tables = [];
  for (const tm of xml.matchAll(/<w:tbl[\s\S]*?>([\s\S]*?)<\/w:tbl>/g)) {
    const rows = [];
    for (const rm of tm[1].matchAll(/<w:tr[\s\S]*?>([\s\S]*?)<\/w:tr>/g)) {
      const cells = [];
      for (const cm of rm[1].matchAll(/<w:tc[\s\S]*?>([\s\S]*?)<\/w:tc>/g)) {
        const txt = [...cm[1].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((t) => decodeXmlEntities(t[1])).join("").trim();
        cells.push(txt);
      }
      if (cells.length) rows.push(cells);
    }
    if (rows.length >= 2) tables.push({ name: `DocTable${tables.length + 1}`, headers: rows[0], rows: rows.slice(1) });
  }
  const paras = [...xml.matchAll(/<w:p[\s\S]*?>([\s\S]*?)<\/w:p>/g)]
    .map((pm) => [...pm[1].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((t) => decodeXmlEntities(t[1])).join("").trim())
    .filter(Boolean);
  return { format: "docx", tables, pages: [{ page: 1, text: paras.join("\n") }] };
}

export async function parsePdfBase64(b64) {
  const bytes = b64ToBytes(b64);
  const latin = new TextDecoder("latin1").decode(bytes);
  const extracted = [];
  // Extract uncompressed & FlateDecode text streams
  for (const sm of latin.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    const headerSlice = latin.slice(Math.max(0, sm.index - 220), sm.index);
    const startByte = sm.index + sm[0].indexOf("\n") + 1;
    const rawStr = sm[1];
    let content = rawStr;
    if (/\/FlateDecode\b/.test(headerSlice)) {
      try {
        const rawBytes = bytes.subarray(startByte, startByte + rawStr.length);
        const dec = await decompressStreamBytes(rawBytes, "deflate");
        content = new TextDecoder("latin1").decode(dec);
      } catch { continue; }
    }
    if (!content.includes("BT") || !content.includes("ET")) continue;
    const parts = [];
    for (const tm of content.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj|\[([^\]]*)\]\s*TJ/g)) {
      if (tm[1] !== undefined) parts.push(tm[1].replace(/\\([()\\])/g, "$1"));
      else if (tm[2]) {
        parts.push([...tm[2].matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g)].map((x) => x[1].replace(/\\([()\\])/g, "$1")).join(""));
      }
    }
    const line = parts.join(" ").replace(/\s+/g, " ").trim();
    if (line) extracted.push(line);
  }
  const pages = extracted.length
    ? extracted.map((t, i) => ({ page: i + 1, text: t }))
    : [{ page: 1, text: "" }];
  return { format: "pdf", tables: extractMarkdownTables(pages.map((p) => p.text).join("\n")), pages };
}

export async function parseStructuredDocument({ content = "", base64 = "", filename = "", mimeType = "", format = "" }) {
  const fn = String(filename || "").toLowerCase();
  const fmt = String(format || "").toLowerCase();
  const mime = String(mimeType || "").toLowerCase();

  if (base64 && (fmt === "xlsx" || fn.endsWith(".xlsx") || mime.includes("spreadsheetml"))) {
    return await parseXlsxBase64(base64);
  }
  if (base64 && (fmt === "docx" || fn.endsWith(".docx") || mime.includes("wordprocessingml"))) {
    return await parseDocxBase64(base64);
  }
  if (base64 && (fmt === "pdf" || fn.endsWith(".pdf") || mime.includes("pdf"))) {
    return await parsePdfBase64(base64);
  }

  const text = String(content || "").trim();
  if (fmt === "csv" || fmt === "tsv" || fn.endsWith(".csv") || fn.endsWith(".tsv") || mime.includes("csv")) {
    const tbl = parseDelimitedTable(text, fmt === "tsv" || fn.endsWith(".tsv") ? "\t" : null);
    return { format: "csv", tables: tbl ? [tbl] : [], pages: [{ page: 1, text }] };
  }
  if (fmt === "json" || fn.endsWith(".json") || mime.includes("json")) {
    const parsed = safeParseJson(text, null);
    const tables = [];
    if (Array.isArray(parsed) && parsed.length && typeof parsed[0] === "object") {
      const headers = [...new Set(parsed.flatMap((o) => Object.keys(o || {})))].slice(0, 30);
      tables.push({ name: "JSON", headers, rows: parsed.map((o) => headers.map((h) => String(o?.[h] ?? ""))) });
    }
    return { format: "json", tables, pages: [{ page: 1, text }] };
  }
  if (fmt === "html" || fn.endsWith(".html") || /<table\b/i.test(text)) {
    const tables = [];
    for (const tm of text.matchAll(/<table[\s\S]*?>([\s\S]*?)<\/table>/gi)) {
      const rows = [];
      for (const rm of tm[1].matchAll(/<tr[\s\S]*?>([\s\S]*?)<\/tr>/gi)) {
        const cells = [...rm[1].matchAll(/<(?:th|td)[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)].map((c) => decodeXmlEntities(c[1].replace(/<[^>]+>/g, "")).trim());
        if (cells.length) rows.push(cells);
      }
      if (rows.length >= 2) tables.push({ name: `HTMLTable${tables.length + 1}`, headers: rows[0], rows: rows.slice(1) });
    }
    const stripped = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return { format: "html", tables, pages: [{ page: 1, text: stripped }] };
  }

  // Plain text / Markdown with optional page markers (--- Page N --- or \f)
  const rawPages = text.split(/\f|\n-{2,}\s*Page\s+\d+\s*-{2,}\n/i).map((p) => p.trim()).filter(Boolean);
  const pages = (rawPages.length ? rawPages : [text]).map((t, i) => ({ page: i + 1, text: t }));
  const mdTables = extractMarkdownTables(text);
  return { format: "text", tables: mdTables, pages };
}

/** Header-preserving chunker that tags exact sheet/page/row citations. */
export function buildStructuredRagChunks(docTitle, parsed, maxChunks = 24) {
  const chunks = [];
  for (const tbl of (parsed.tables || [])) {
    const headers = tbl.headers || [];
    const headerLine = `| ${headers.join(" | ")} |`;
    const sepLine = `| ${headers.map(() => "---").join(" | ")} |`;
    const batchSize = 15;
    for (let r = 0; r < (tbl.rows || []).length && chunks.length < maxChunks; r += batchSize) {
      const slice = tbl.rows.slice(r, r + batchSize);
      const rowStart = r + 2; // 1-indexed spreadsheet rows (header = row 1)
      const rowEnd = r + slice.length + 1;
      const bodyLines = slice.map((rw, idx) => `R${rowStart + idx}: | ${rw.join(" | ")} |`);
      const text = `Table "${tbl.name}" (rows ${rowStart}-${rowEnd}):\n${headerLine}\n${sepLine}\n${bodyLines.join("\n")}`;
      chunks.push({
        index: chunks.length,
        kind: "table",
        sheet: tbl.name,
        rowStart,
        rowEnd,
        headers,
        citation: `[doc:${docTitle}|sheet:${tbl.name}|rows:${rowStart}-${rowEnd}]`,
        text: text.slice(0, 1200)
      });
    }
  }
  for (const pg of (parsed.pages || [])) {
    const clean = String(pg.text || "").trim();
    if (!clean) continue;
    let start = 0;
    while (start < clean.length && chunks.length < maxChunks) {
      let end = Math.min(start + 900, clean.length);
      if (end < clean.length) {
        const bp = clean.lastIndexOf("\n", end);
        if (bp > start + 450) end = bp;
      }
      const piece = clean.slice(start, end).trim();
      if (piece) {
        chunks.push({
          index: chunks.length,
          kind: "text",
          page: pg.page || 1,
          citation: `[doc:${docTitle}|page:${pg.page || 1}#${chunks.length}]`,
          text: piece
        });
      }
      if (end >= clean.length) break;
      start = Math.max(start + 1, end - 120);
    }
  }
  return chunks.slice(0, maxChunks);
}

/** Deterministic SQL-free filter/sort/aggregate over parsed RAG tables. */
export function queryTableRows(table, { whereColumn, whereEquals, whereContains, aggregate, aggColumn, sortBy, sortDir = "asc", limit = 25 } = {}) {
  const headers = table?.headers || [];
  let rows = (table?.rows || []).map((r, i) => {
    const obj = { _row: i + 2 };
    headers.forEach((h, c) => { obj[h] = r[c] ?? ""; });
    return obj;
  });
  if (whereColumn) {
    if (whereEquals !== undefined) {
      const target = String(whereEquals).toLowerCase();
      rows = rows.filter((o) => String(o[whereColumn] ?? "").toLowerCase() === target);
    }
    if (whereContains !== undefined) {
      const target = String(whereContains).toLowerCase();
      rows = rows.filter((o) => String(o[whereColumn] ?? "").toLowerCase().includes(target));
    }
  }
  let aggResult = null;
  if (aggregate && aggColumn) {
    const nums = rows.map((o) => Number(String(o[aggColumn] ?? "").replace(/[₹$,%\s,]/g, ""))).filter((n) => Number.isFinite(n));
    const op = String(aggregate).toLowerCase();
    if (op === "count") aggResult = rows.length;
    else if (op === "sum") aggResult = nums.reduce((a, b) => a + b, 0);
    else if (op === "avg") aggResult = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
    else if (op === "min") aggResult = nums.length ? Math.min(...nums) : null;
    else if (op === "max") aggResult = nums.length ? Math.max(...nums) : null;
  }
  if (sortBy && headers.includes(sortBy)) {
    const mul = String(sortDir).toLowerCase() === "desc" ? -1 : 1;
    rows.sort((a, b) => {
      const na = Number(String(a[sortBy]).replace(/[₹$,%\s,]/g, ""));
      const nb = Number(String(b[sortBy]).replace(/[₹$,%\s,]/g, ""));
      if (Number.isFinite(na) && Number.isFinite(nb)) return (na - nb) * mul;
      return String(a[sortBy]).localeCompare(String(b[sortBy])) * mul;
    });
  }
  return { sheet: table?.name || "Sheet1", headers, totalMatched: rows.length, aggregate: aggregate ? { op: aggregate, column: aggColumn, value: aggResult } : null, rows: rows.slice(0, Math.min(Math.max(Number(limit) || 25, 1), 100)) };
}

export async function handleRagParsePreview(body) {
  try {
    const parsed = await parseStructuredDocument({
      content: body.content || body.text || "",
      base64: body.base64 || body.fileBase64 || "",
      filename: body.filename || body.title || "",
      mimeType: body.mimeType || "",
      format: body.format || ""
    });
    const chunks = buildStructuredRagChunks(body.title || body.filename || "Document", parsed, 24);
    return jsonRes({
      success: true,
      action: "rag_parse_preview",
      format: parsed.format,
      tableCount: parsed.tables.length,
      pageCount: parsed.pages.length,
      tables: parsed.tables.map((t) => ({ name: t.name, headers: t.headers, rowCount: t.rows.length, sampleRows: t.rows.slice(0, 5) })),
      chunks: chunks.slice(0, 10),
      totalChunks: chunks.length,
      schemaVersion: 2
    });
  } catch (e) {
    return errRes("RAG_PARSE_FAILED", e?.message || "Failed to parse document", 400);
  }
}

export async function handleRagQueryTable(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const docId = String(body.docId || body.id || "").trim();
  if (!docId) return errRes("DOC_ID_REQUIRED", "docId is required", 400);
  const doc = await env.KV.get(`rag_doc:${auth.userId}:${docId}`, { type: "json" }).catch(() => null);
  if (!doc) return errRes("DOC_NOT_FOUND", "Document not found", 404);
  const tables = Array.isArray(doc.tables) ? doc.tables : [];
  if (!tables.length) return errRes("NO_TABLES", "Document has no parsed tables", 404);
  const table = body.sheet
    ? tables.find((t) => String(t.name).toLowerCase() === String(body.sheet).toLowerCase()) || tables[0]
    : tables[0];
  const result = queryTableRows(table, body);
  return jsonRes({ success: true, action: "rag_query_table", docId, title: doc.title, ...result, schemaVersion: 2 });
}
