/**
 * NEXUS A1 → nexus-mcp-server client (Streamable HTTP MCP)
 * Uses service binding NEXUS_MCP_SERVER when available, else MCP_SERVER_URL.
 * Auth: X-Nexus-User-Id + X-Nexus-Signature (HMAC-SHA256 of userId).
 */
const DEFAULT_MCP_URL = "https://nexus-mcp-server.apikeyakhilka.workers.dev";

import { MCP_GATEWAY_CONNECTORS, listMcpGatewayCatalog, mcpOAuthStartPath } from "./mcp-gateway-connectors.js";

function encoder() {
  return new TextEncoder();
}

async function hmacHex(secret, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder().encode(value));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signNexusUser(userId, secret) {
  if (!userId || !secret) return null;
  return hmacHex(secret, String(userId));
}

function mcpBase(env) {
  return (env && env.MCP_SERVER_URL) || DEFAULT_MCP_URL;
}

function parseMcpBody(text, contentType = "", expectedId = null) {
  if (!text) return null;
  const ct = String(contentType || "").toLowerCase();
  if (ct.includes("application/json")) {
    try { return JSON.parse(text); } catch { return { raw: text }; }
  }
  const trimmed = String(text).trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try { return JSON.parse(trimmed); } catch {}
  }
  // Parse SSE (text/event-stream) payloads returned by Streamable HTTP MCP servers
  const messages = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const value = line.slice(5).trim();
    if (!value || value === "[DONE]") continue;
    try { messages.push(JSON.parse(value)); } catch {}
  }
  if (messages.length) {
    if (expectedId != null) {
      const exact = messages.find((m) => m && String(m.id) === String(expectedId) && (m.result !== undefined || m.error !== undefined));
      if (exact) return exact;
    }
    const rpcMsg = [...messages].reverse().find((m) => m && (m.result !== undefined || m.error !== undefined));
    return rpcMsg || messages[messages.length - 1];
  }
  try { return JSON.parse(text); } catch { return { raw: text }; }
}

const MCP_PROTOCOL_VERSION = "2026-07-28";
const MCP_LEGACY_PROTOCOL_VERSION = "2025-11-25";

function safeHdrVal(v, maxLen = 256) {
  return String(v ?? "").replace(/[\r\n\0\t]+/g, " ").replace(/[^\x20-\x7E]/g, "").trim().slice(0, maxLen);
}

export function buildMcpHeaders(method, params = null, protocolVersion = MCP_PROTOCOL_VERSION, sessionId = null) {
  const h = { "MCP-Protocol-Version": safeHdrVal(protocolVersion || MCP_PROTOCOL_VERSION, 32) };
  if (method) h["Mcp-Method"] = safeHdrVal(method, 128);
  if (method === "tools/call" || method === "prompts/get") {
    if (params?.name) h["Mcp-Name"] = safeHdrVal(params.name, 512);
  } else if (method === "resources/read") {
    if (params?.uri) h["Mcp-Name"] = safeHdrVal(params.uri, 512);
  }
  if (sessionId) h["Mcp-Session-Id"] = safeHdrVal(sessionId, 256);
  return h;
}

function withMcpMeta(rpc, protocolVersion = MCP_PROTOCOL_VERSION) {
  if (!rpc || typeof rpc !== "object") return rpc;
  const params = rpc.params && typeof rpc.params === "object" && !Array.isArray(rpc.params) ? { ...rpc.params } : {};
  const meta = params._meta && typeof params._meta === "object" ? params._meta : {};
  params._meta = {
    ...meta,
    protocolVersion: meta.protocolVersion || protocolVersion,
    clientInfo: meta.clientInfo || { name: "nexus-a1", version: "2.1.0" }
  };
  return { ...rpc, params };
}

const DESTRUCTIVE_TOOL_RE = /(?:^|[_.\-/:\s])(delete|remove|drop|destroy|purge|revoke|terminate|wipe|erase|reset|force_push|nuke|truncate|uninstall|cancel_subscription|refund)(?:$|[_.\-/:\s])/i;
const WRITE_TOOL_RE = /(?:^|[_.\-/:\s])(create|update|edit|modify|write|put|patch|post|send|publish|deploy|merge|fork|close|reopen|assign|invite|share|upload|rename|move|set|add|append|execute|run|trigger|charge|transfer|approve|comment|reply)(?:$|[_.\-/:\s])/i;
const READ_TOOL_RE = /(?:^|[_.\-/:\s])(list|get|fetch|read|search|find|query|lookup|describe|inspect|view|show|check|status|ping|whoami|me|info|count|export|preview|health|validate|diff|log|logs|history)(?:$|[_.\-/:\s])/i;

export function classifyMcpToolRisk(tool) {
  if (tool?.risk === "read" || tool?.risk === "write" || tool?.risk === "destructive") return tool.risk;
  const ann = tool?.annotations && typeof tool.annotations === "object" ? tool.annotations : {};
  if (ann.destructiveHint === true) return "destructive";
  if (ann.readOnlyHint === true) return "read";
  const name = String(tool?.name || "");
  if (DESTRUCTIVE_TOOL_RE.test(name)) return "destructive";
  if (READ_TOOL_RE.test(name) && !WRITE_TOOL_RE.test(name)) return "read";
  return "write";
}

export function canAutoContinueMcpToolChain({ tool, result, callKey, seenCalls, completedSteps, maxSteps = 3 } = {}) {
  if (!result || result.success === false || result.oauth_required) return false;
  if (!Number.isInteger(completedSteps) || !Number.isInteger(maxSteps) || completedSteps >= maxSteps) return false;
  if (classifyMcpToolRisk(tool) !== "read") return false;
  return !(seenCalls instanceof Set && seenCalls.has(callKey));
}

export function normalizeMcpResult(result) {
  if (result == null) return { isError: false, text: "", images: [], resourceLinks: [], resources: [], structuredContent: null };
  if (typeof result === "string") return { isError: false, text: result, images: [], resourceLinks: [], resources: [], structuredContent: null };
  const isError = Boolean(result.isError);
  const content = Array.isArray(result.content) ? result.content : [];
  const textParts = [];
  const images = [];
  const resourceLinks = [];
  const resources = [];
  for (const b of content) {
    if (!b || typeof b !== "object") continue;
    if (b.type === "text" && typeof b.text === "string") textParts.push(b.text);
    else if (b.type === "image") images.push({ mimeType: b.mimeType || "image/png", data: b.data || null, url: b.url || null });
    else if (b.type === "resource_link" && b.uri) {
      resourceLinks.push({ uri: b.uri, name: b.name || b.uri, description: b.description || "" });
      textParts.push(`[${b.name || b.uri}](${b.uri})`);
    } else if (b.type === "resource" && b.resource) {
      resources.push(b.resource);
      if (typeof b.resource.text === "string") textParts.push(b.resource.text);
    }
  }
  const structuredContent = result.structuredContent ?? result.structured_content ?? null;
  const text = textParts.join("\n\n").trim() || (structuredContent != null ? JSON.stringify(structuredContent, null, 2) : "");
  return { isError, text, images, resourceLinks, resources, structuredContent };
}

function isOauthRequiredResponse(r) {
  const errStr = String(
    r?.error ||
    r?.data?.error?.message ||
    r?.data?.error ||
    r?.data?.message ||
    ""
  );
  return r?.status === 401 || /provider_authorization_required|oauth_required|authorization required|unauthorized/i.test(errStr);
}

function needsMcpSessionHandshake(r) {
  if (r?.status === 400 || r?.status === 404 || r?.status === 406 || r?.status === 415) return true;
  const errStr = String(r?.data?.error?.message || r?.data?.error || r?.error || r?.data?.raw || "");
  return /not initialized|session|mcp-session-id|initialize|unsupported.*version/i.test(errStr);
}

function extractRpcError(data) {
  if (data?.error) {
    if (typeof data.error === "string") return data.error;
    return data.error.message || JSON.stringify(data.error);
  }
  if (data?.result?.isError) {
    const blocks = Array.isArray(data.result.content) ? data.result.content : [];
    const txt = blocks.filter((b) => b?.type === "text" && b.text).map((b) => b.text).join("\n").trim();
    return txt || "MCP tool returned an error";
  }
  return null;
}

async function sendMcpRpc(env, userId, connector, rpc) {
  const path = "/mcp/" + String(connector || "").split("/").filter(Boolean).map(encodeURIComponent).join("/");
  const modernRpc = withMcpMeta(rpc, MCP_PROTOCOL_VERSION);
  const modernHeaders = buildMcpHeaders(modernRpc.method, modernRpc.params, MCP_PROTOCOL_VERSION);
  const first = await mcpGatewayFetch(env, userId, path, {
    method: "POST",
    body: modernRpc,
    headers: modernHeaders,
    expectedId: modernRpc.id
  });
  if ((first.ok && !first.data?.error) || isOauthRequiredResponse(first) || !needsMcpSessionHandshake(first)) {
    return first;
  }

  // Legacy 2025-* Streamable HTTP handshake fallback: initialize → notifications/initialized → retry RPC
  const initId = crypto.randomUUID();
  const initRes = await mcpGatewayFetch(env, userId, path, {
    method: "POST",
    headers: buildMcpHeaders("initialize", null, MCP_LEGACY_PROTOCOL_VERSION),
    expectedId: initId,
    body: {
      jsonrpc: "2.0",
      id: initId,
      method: "initialize",
      params: {
        protocolVersion: MCP_LEGACY_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "nexus-a1", version: "2.1.0" }
      }
    }
  });
  if (!initRes.ok || initRes.data?.error) {
    return first;
  }
  const sessionId = initRes.headers?.["mcp-session-id"] || null;
  const negotiatedVersion = initRes.data?.result?.protocolVersion || MCP_LEGACY_PROTOCOL_VERSION;
  await mcpGatewayFetch(env, userId, path, {
    method: "POST",
    headers: buildMcpHeaders("notifications/initialized", null, negotiatedVersion, sessionId),
    body: { jsonrpc: "2.0", method: "notifications/initialized" }
  }).catch(() => null);

  return await mcpGatewayFetch(env, userId, path, {
    method: "POST",
    headers: buildMcpHeaders(rpc.method, rpc.params, negotiatedVersion, sessionId),
    body: rpc,
    expectedId: rpc.id
  });
}

export async function mcpGatewayFetch(env, userId, path, options = {}) {
  const { method = "GET", body = null, headers = {}, expectedId = null } = options;
  const secret = env?.NEXUS_INTERNAL_AUTH_SECRET || env?.NEXUS_AUTH_SECRET || env?.MCP_AUTH_SECRET || env?.NEXUS_HMAC_SECRET;
  const signature = await signNexusUser(userId, secret);
  if (!userId || !signature) {
    return { ok: false, status: 401, error: "Missing NEXUS_INTERNAL_AUTH_SECRET or userId", data: null };
  }
  const h = {
    ...headers,
    Accept: "application/json, text/event-stream",
    "X-Nexus-User-Id": String(userId),
    "X-Nexus-Signature": signature
  };
  let payload = body;
  if (body != null && typeof body === "object" && !(body instanceof ArrayBuffer)) {
    h["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const pathClean = path.startsWith("/") ? path : `/${path}`;
  const redirectMode = options.redirect || "follow";
  let res;
  try {
    if (env?.NEXUS_MCP_SERVER && typeof env.NEXUS_MCP_SERVER.fetch === "function") {
      // PHASE_B_DAY37 — use public MCP host (not mcp-internal) so OAuth redirect_uri is valid
      const base = String(mcpBase(env)).replace(/\/$/, "");
      res = await env.NEXUS_MCP_SERVER.fetch(`${base}${pathClean}`, {
        method,
        headers: h,
        body: method === "GET" || method === "HEAD" ? undefined : payload,
        redirect: redirectMode
      });
    } else {
      res = await fetch(`${mcpBase(env)}${pathClean}`, {
        method,
        headers: h,
        body: method === "GET" || method === "HEAD" ? undefined : payload,
        redirect: redirectMode
      });
    }
  } catch (e) {
    return { ok: false, status: 0, error: e?.message || String(e), data: null };
  }
  const location = res.headers.get("location") || null;
  const contentType = res.headers.get("content-type") || "";
  const text = await res.text();
  const data = parseMcpBody(text, contentType, expectedId);
  // 3xx with Location is a successful OAuth redirect handshake, not an error body
  const isRedirect = res.status >= 300 && res.status < 400 && !!location;
  const rpcErr = extractRpcError(data);
  return {
    ok: res.ok || isRedirect,
    status: res.status,
    error: (res.ok || isRedirect) ? (rpcErr || null) : (rpcErr || data?.error || data?.message || `HTTP ${res.status}`),
    data,
    headers: Object.fromEntries(res.headers.entries()),
    wwwAuthenticate: res.headers.get("www-authenticate") || null,
    location: res.headers.get("location") || null
  };
}

export async function listMcpConnectors(env, userId) {
  const secret = env?.NEXUS_INTERNAL_AUTH_SECRET || env?.NEXUS_AUTH_SECRET || env?.MCP_AUTH_SECRET || env?.NEXUS_HMAC_SECRET;
  if (secret && userId) {
    const r = await mcpGatewayFetch(env, userId, "/connectors", { method: "GET" });
    if (r.ok) return r.data?.connectors || r.data || [];
  }
  try {
    const res = await fetch(`${mcpBase(env)}/connectors`);
    const data = await res.json();
    return data?.connectors || [];
  } catch (e) {
    return [];
  }
}

function gatewayPath(connector, op) {
  const raw = String(connector || "").replace(/^\/+/, "");
  if (raw.startsWith("custom/")) {
    const id = raw.slice(7);
    return `/gateway/custom/${encodeURIComponent(id)}/${op}`;
  }
  return `/gateway/${encodeURIComponent(raw)}/${op}`;
}

export async function listMcpTools(env, userId, connector, opts = {}) {
  const gw = await mcpGatewayFetch(env, userId, gatewayPath(connector, "tools"), {
    method: "POST",
    body: { ...(opts.refresh ? { refresh: true } : {}), ...(opts.cursor ? { cursor: opts.cursor } : {}) }
  });
  // Fallback to direct /mcp/:connector if gateway route is unavailable on an older deployment
  const r = gw.status === 404 && !gw.data?.error
    ? await sendMcpRpc(env, userId, connector, { jsonrpc: "2.0", id: crypto.randomUUID(), method: "tools/list", params: {} })
    : gw;
  const rpcError = extractRpcError(r.data);
  if (!r.ok || rpcError) {
    const oauthNeeded = isOauthRequiredResponse(r);
    let authorize_url = null;
    if (oauthNeeded && !String(connector || "").startsWith("custom/")) {
      try {
        const start = await getMcpOAuthStart(env, userId, connector);
        if (start && start.success && start.authorize_url) authorize_url = start.authorize_url;
      } catch (_) {}
    }
    return {
      success: false,
      status: r.status,
      error: rpcError || r.error || "MCP tools/list failed",
      oauth_required: oauthNeeded,
      authorize_url,
      wwwAuthenticate: r.wwwAuthenticate,
      tools: []
    };
  }
  const rawTools =
    r.data?.tools ||
    r.data?.result?.tools ||
    (Array.isArray(r.data?.result) ? r.data.result : []) ||
    [];
  const tools = (Array.isArray(rawTools) ? rawTools : []).map((t) => ({
    ...t,
    risk: t?.risk || classifyMcpToolRisk(t)
  }));
  return {
    success: true,
    tools,
    protocolVersion: r.data?.protocolVersion || r.headers?.["mcp-protocol-version"] || MCP_PROTOCOL_VERSION,
    transport: r.data?.transport || "stateless-2026",
    latencyMs: r.data?.latencyMs ?? null,
    cacheStatus: r.headers?.["x-mcp-cache"] || null,
    data: r.data
  };
}

export async function callMcpTool(env, userId, connector, name, args = {}) {
  const safeArgs = args && typeof args === "object" ? args : {};
  const t0 = Date.now();
  const gw = await mcpGatewayFetch(env, userId, gatewayPath(connector, "call"), {
    method: "POST",
    body: { id: crypto.randomUUID(), name, arguments: safeArgs }
  });
  const r = gw.status === 404 && !gw.data?.error
    ? await sendMcpRpc(env, userId, connector, { jsonrpc: "2.0", id: crypto.randomUUID(), method: "tools/call", params: { name, arguments: safeArgs } })
    : gw;
  const rpcError = extractRpcError(r.data);
  if (!r.ok || rpcError) {
    const oauthNeeded = isOauthRequiredResponse(r);
    let authorize_url = null;
    if (oauthNeeded && !String(connector || "").startsWith("custom/")) {
      try {
        const start = await getMcpOAuthStart(env, userId, connector);
        if (start && start.success && start.authorize_url) authorize_url = start.authorize_url;
      } catch (_) {}
    }
    return {
      success: false,
      status: r.status,
      error: rpcError || r.error || "MCP tools/call failed",
      oauth_required: oauthNeeded,
      authorize_url,
      wwwAuthenticate: r.wwwAuthenticate,
      latencyMs: r.data?.latencyMs ?? (Date.now() - t0),
      data: r.data
    };
  }
  const rawResult = r.data?.result || r.data;
  const normalized = r.data?.normalized || normalizeMcpResult(rawResult);
  return {
    success: true,
    data: rawResult,
    normalized,
    isError: Boolean(r.data?.isError || normalized?.isError),
    protocolVersion: r.data?.protocolVersion || r.headers?.["mcp-protocol-version"] || MCP_PROTOCOL_VERSION,
    transport: r.data?.transport || "stateless-2026",
    latencyMs: r.data?.latencyMs ?? (Date.now() - t0),
    raw: r.data
  };
}

export async function listMcpResources(env, userId, connector, { isCustom = false, cursor = null } = {}) {
  const target = isCustom && !String(connector).startsWith("custom/") ? `custom/${connector}` : connector;
  const r = await mcpGatewayFetch(env, userId, gatewayPath(target, "resources"), {
    method: "POST",
    body: cursor ? { cursor } : {}
  });
  if (!r.ok || r.data?.error) {
    return { success: false, status: r.status, error: extractRpcError(r.data) || r.error || "resources/list failed", oauth_required: isOauthRequiredResponse(r), resources: [] };
  }
  const resources = r.data?.resources || r.data?.result?.resources || [];
  return { success: true, resources: Array.isArray(resources) ? resources : [], protocolVersion: r.data?.protocolVersion || MCP_PROTOCOL_VERSION, latencyMs: r.data?.latencyMs ?? null };
}

export async function readMcpResource(env, userId, connector, uri, { isCustom = false } = {}) {
  if (!uri) return { success: false, error: "uri required" };
  const target = isCustom && !String(connector).startsWith("custom/") ? `custom/${connector}` : connector;
  const r = await mcpGatewayFetch(env, userId, gatewayPath(target, "resources/read"), {
    method: "POST",
    body: { uri: String(uri) }
  });
  if (!r.ok || r.data?.error) {
    return { success: false, status: r.status, error: extractRpcError(r.data) || r.error || "resources/read failed", oauth_required: isOauthRequiredResponse(r) };
  }
  return { success: true, contents: r.data?.result?.contents || r.data?.contents || [], latencyMs: r.data?.latencyMs ?? null, data: r.data };
}

export async function listMcpPrompts(env, userId, connector, { isCustom = false, cursor = null } = {}) {
  const target = isCustom && !String(connector).startsWith("custom/") ? `custom/${connector}` : connector;
  const r = await mcpGatewayFetch(env, userId, gatewayPath(target, "prompts"), {
    method: "POST",
    body: cursor ? { cursor } : {}
  });
  if (!r.ok || r.data?.error) {
    return { success: false, status: r.status, error: extractRpcError(r.data) || r.error || "prompts/list failed", oauth_required: isOauthRequiredResponse(r), prompts: [] };
  }
  const prompts = r.data?.prompts || r.data?.result?.prompts || [];
  return { success: true, prompts: Array.isArray(prompts) ? prompts : [], protocolVersion: r.data?.protocolVersion || MCP_PROTOCOL_VERSION, latencyMs: r.data?.latencyMs ?? null };
}

export async function getMcpPrompt(env, userId, connector, name, args = {}, { isCustom = false } = {}) {
  if (!name) return { success: false, error: "name required" };
  const target = isCustom && !String(connector).startsWith("custom/") ? `custom/${connector}` : connector;
  const r = await mcpGatewayFetch(env, userId, gatewayPath(target, "prompts/get"), {
    method: "POST",
    body: { name: String(name), arguments: args && typeof args === "object" ? args : {} }
  });
  if (!r.ok || r.data?.error) {
    return { success: false, status: r.status, error: extractRpcError(r.data) || r.error || "prompts/get failed", oauth_required: isOauthRequiredResponse(r) };
  }
  return { success: true, description: r.data?.result?.description || "", messages: r.data?.result?.messages || [], latencyMs: r.data?.latencyMs ?? null, data: r.data };
}

export async function getMcpServerHealth(env, userId, connector, { isCustom = false } = {}) {
  const target = isCustom && !String(connector).startsWith("custom/") ? `custom/${connector}` : connector;
  const r = await mcpGatewayFetch(env, userId, gatewayPath(target, "health"), {
    method: "POST",
    body: {}
  });
  if (!r.ok && !r.data) {
    return { success: false, healthy: false, status: r.status, error: r.error || "health check failed" };
  }
  return { success: true, ...(r.data || {}) };
}

function shortHash(input) {
  let h = 2166136261;
  const s = String(input || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).slice(0, 6);
}

export function mcpFunctionName(connector, toolName) {
  const c = String(connector || "").replace(/[^a-zA-Z0-9_]/g, "_");
  const t = String(toolName || "").replace(/[^a-zA-Z0-9_]/g, "_");
  const full = `mcp_${c}_${t}`;
  if (full.length <= 64) return full;
  const suffix = "_" + shortHash(`${connector}:${toolName}`);
  return full.slice(0, 64 - suffix.length) + suffix;
}

export function parseMcpFunctionName(name) {
  const n = String(name || "");
  if (!n.startsWith("mcp_")) return null;
  const rest = n.slice(4);
  const i = rest.indexOf("_");
  if (i < 0) return null;
  return { connector: rest.slice(0, i), tool: rest.slice(i + 1) };
}

export function mcpToolsToGeminiDeclarations(mcpTools) {
  const decls = [];
  const nameMap = {};
  for (const t of mcpTools || []) {
    if (!t?.name || !t?.connector) continue;
    const fn = mcpFunctionName(t.connector, t.name);
    nameMap[fn] = { connector: t.connector, tool: t.name };
    const schema = t.inputSchema || t.input_schema || { type: "object", properties: {} };
    decls.push({
      name: fn,
      description: `[MCP:${t.connector}] ${t.description || t.name}. Live tool from remote MCP server.`,
      parameters: schema.type ? schema : { type: "object", properties: schema.properties || {} }
    });
  }
  return { decls, nameMap };
}

export function mcpToolsToOpenAITools(mcpTools) {
  const { decls } = mcpToolsToGeminiDeclarations(mcpTools);
  return decls.map((d) => ({
    type: "function",
    function: { name: d.name, description: d.description, parameters: d.parameters }
  }));
}

export async function loadMcpToolsForUser(env, userId, { connectors = null, limit = 6, message = "" } = {}) {
  if (!(env?.NEXUS_INTERNAL_AUTH_SECRET || env?.NEXUS_AUTH_SECRET || env?.MCP_AUTH_SECRET || env?.NEXUS_HMAC_SECRET) || !userId) {
    return { tools: [], nameMap: {}, connectors: [], notes: ["MCP secret or userId missing"] };
  }
  let list = connectors;
  if (!list || !list.length) {
    list = await listMcpConnectors(env, userId);
  }
  const priority = ["perplexity", "exa", "firecrawl", "cloudflare", "cloudflareDocs", "deepwiki", "github", "context7", "twentyFirst", "higgsfield", "huggingface", "supabase", "vercel", "netlify", "notion", "linear", "airtable", "atlassian", "sentry"];
  const listedItems = (list || []).filter((c) => {
    if (typeof c === "string") return Boolean(c);
    if (!c || !c.id) return false;
    // Prefer connected, API-key ready, or zero-auth open connectors when auto-discovering for chat
    if (connectors && connectors.length) return true;
    return Boolean(c.connected || c.hasCredentials || c.auth === "open" || c.usable);
  });
  const listedIds = listedItems
    .map((c) => (typeof c === "string" ? c : c.id))
    .filter(Boolean)
    .sort((a, b) => {
      const ia = priority.indexOf(a);
      const ib = priority.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  const builtInIds = listedIds.filter((id) => !String(id).startsWith("custom/"));

  const tools = [];
  const notes = [];
  let customIds = listedIds.filter((id) => String(id).startsWith("custom/")).slice(0, Math.max(0, limit));
  const customNames = new Map();

  if (!connectors || !connectors.length) {
    try {
      const customRes = await listCustomMcps(env, userId);
      if (customRes?.success === false) notes.push(`custom MCPs: ${customRes.error || "list failed"}`);
      const query = String(message || "").toLowerCase();
      const customServers = (customRes?.connectors || [])
        .filter((item) => item?.id && (item.connected || item.usable || item.authMode === "none" || item.authMode === "unknown"))
        .sort((a, b) => {
          const matches = (item) => {
            const name = String(item.name || "").toLowerCase();
            const host = (() => {
              try { return new URL(item.url).hostname.toLowerCase(); } catch { return ""; }
            })();
            return Number(Boolean(query && (query.includes(name) || (host && query.includes(host)))));
          };
          return matches(b) - matches(a);
        });
      const selectedCustom = customServers.slice(0, Math.min(6, Math.max(0, limit)));
      customIds = selectedCustom.map((item) => `custom/${item.id}`);
      for (const item of selectedCustom) customNames.set(`custom/${item.id}`, item.name || item.id);
    } catch (e) {
      notes.push(`custom MCPs: ${e?.message || e}`);
    }
  }

  const ids = [
    ...customIds,
    ...builtInIds.filter((id) => !String(id).startsWith("custom/")).slice(0, Math.max(0, limit - customIds.length))
  ];

  await Promise.all(
    ids.map(async (id) => {
      try {
        const res = await listMcpTools(env, userId, id);
        if (res.oauth_required) {
          notes.push(`${id}: authorization required`);
          return;
        }
        if (!res.success) {
          notes.push(`${id}: ${res.error || "failed"}`);
          return;
        }
        const availableTools = String(id).startsWith("custom/") ? (res.tools || []).slice(0, 20) : (res.tools || []);
        for (const tool of availableTools) {
          tools.push({
            connector: id,
            ...(customNames.has(id) ? { connectorName: customNames.get(id) } : {}),
            name: tool.name,
            description: tool.description || tool.name,
            inputSchema: tool.inputSchema || tool.input_schema
          });
        }
      } catch (e) {
        notes.push(`${id}: ${e?.message || e}`);
      }
    })
  );

  const { decls, nameMap } = mcpToolsToGeminiDeclarations(tools);
  return { tools, decls, nameMap, connectors: ids, notes };
}

export function buildMcpThinkingSteps({ message, connector, tool, result, durationMs, argsPreview }) {
  const steps = [];
  if (message) steps.push({ title: "Understanding request", detail: String(message).slice(0, 120), status: "done" });
  steps.push({
    title: "Connected MCP Gateway",
    detail: connector ? `${connector} via Streamable HTTP` : "nexus-mcp-server",
    connector: connector || undefined,
    tag: "MCP",
    status: "done"
  });
  if (tool) {
    steps.push({
      title: `Called ${tool}`,
      detail: argsPreview ? String(argsPreview).slice(0, 140) : (connector ? `Live tool on ${connector}` : "Executing live MCP tool"),
      connector: connector || undefined,
      tool,
      durationMs: typeof durationMs === "number" ? durationMs : undefined,
      status: result ? (result.oauth_required ? "blocked" : result.success === false ? "error" : "done") : "running"
    });
  }
  if (result) {
    if (result.oauth_required) {
      steps.push({ title: "Authorization required", detail: "Provider consent required", connector: connector || undefined, status: "blocked" });
    } else if (result.success === false) {
      steps.push({ title: "Tool execution error", detail: String(result.error || "").slice(0, 160), connector: connector || undefined, tool: tool || undefined, status: "error" });
    } else {
      const textLen = String(result?.normalized?.text || result?.text || "").length;
      steps.push({
        title: "Synthesizing grounded answer",
        detail: textLen ? `Verified ${textLen.toLocaleString()} chars from live tool response` : "Using live MCP response",
        connector: connector || undefined,
        status: "done"
      });
    }
  }
  return steps;
}

export function buildMcpAnswerPrompt(userMessage, connector, tool, data, opts = {}) {
  const hasVisualCard = Boolean(opts?.hasVisualCard);
  const norm = data?.normalized || (data?.content ? normalizeMcpResult(data) : null);
  const payload = norm?.text
    ? (norm.structuredContent != null ? `${norm.text}\n\nStructured:\n${JSON.stringify(norm.structuredContent, null, 2)}` : norm.text)
    : (typeof data === "string" ? data : JSON.stringify(data, null, 2));
  const visualRule = hasVisualCard
    ? `\n- IMPORTANT: Live interactive architecture/resource cards with exact bindings, domains, routes, triggers, variables, and status badges are ALREADY rendered directly above your reply. Write a crisp, helpful 2–5 sentence summary highlighting what was found, how resources connect to each other, and any shared dependencies (like shared KV/DB/service bindings). Do NOT duplicate all rows into a big Markdown table and do NOT draw ASCII trees.`
    : `\n- Use clean GitHub Flavored Markdown: \`##\` headings only for multi-section replies, \`-\` bullets for short lists, and compact Markdown tables only when there are 3+ records with simple scalar fields.`;
  return `You are NEXUS, answering from a live remote MCP server (${connector}.${tool}).

User asked: "${userMessage}"

Live MCP tool result (use ONLY facts present here; NEVER invent values, IDs, account IDs, domains, bindings, variables, or URLs):
\`\`\`json
${String(payload).substring(0, 18000)}
\`\`\`

Formatting & quality rules:
- Reply in the exact same language as the user (English, Hindi, or Hinglish).
- Lead immediately with the direct answer in 1–2 crisp sentences.${visualRule}
- Format identifiers, resource names, and code snippets with backticks or fenced code blocks (\`\`\`lang).
- NEVER write raw HTML tags like \`<br>\` inside tables or prose, and NEVER draw ASCII/Unicode box-drawing trees (\`├──\`, \`└──\`).
- Turn URLs into concise clickable Markdown links \`[Title](url)\`.
- Preserve exact IDs, emails, timestamps, counts, and error details accurately. Never dump raw JSON.
- CRITICAL: The user's account is ALREADY connected via OAuth MCP. NEVER ask the user for an API token, Bearer token, or \`{ACCOUNT_ID}\`, and NEVER output a generic \`fetch()\` / \`curl\` snippet with placeholders telling them to run it themselves.
- If OAuth authorization is required or the tool returned an error (such as a missing required ID like \`siteId\`, \`projectId\`, \`owner\`, \`repo\`, or \`zoneId\`), state clearly in 1–2 crisp sentences what is missing and offer to fetch the list right away (never dump generic dashboard setup steps unless the user explicitly asks).`;
}

export async function getMcpOAuthStart(env, userId, connectorId, returnTo = "https://nexus-a1.apikeyakhilka.workers.dev/app") {
  // PILLAR1_OAUTH_BRIDGE
  const connector = String(connectorId || "").trim();
  if (!connector) return { success: false, error: "connector required" };
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(connector)) {
    return { success: false, error: "Invalid MCP connector: " + connector };
  }
  const secret = env?.NEXUS_INTERNAL_AUTH_SECRET || env?.NEXUS_AUTH_SECRET || env?.MCP_AUTH_SECRET || env?.NEXUS_HMAC_SECRET;
  const signature = await signNexusUser(userId, secret);
  if (!userId || !signature) {
    return { success: false, connector, error: "Missing NEXUS_INTERNAL_AUTH_SECRET or userId" };
  }
  const base = String(mcpBase(env)).replace(/\/$/, "");
  const rt = encodeURIComponent(String(returnTo || "https://nexus-a1.apikeyakhilka.workers.dev/app"));
  const path = `${mcpOAuthStartPath(connector)}?return_to=${rt}`;
  let result = { ok: false, status: 0, error: null, data: null, location: null, headers: {} };
  const hasBinding = Boolean(env?.NEXUS_MCP_SERVER && typeof env.NEXUS_MCP_SERVER.fetch === "function");
  if (hasBinding) {
    result = await mcpGatewayFetch(env, userId, path, { method: "GET", redirect: "manual" });
  }
  if (!hasBinding || (result.status === 0 && !result.location)) {
    try {
      const res = await fetch(base + path, {
        method: "GET",
        headers: { Accept: "application/json", "X-Nexus-User-Id": String(userId), "X-Nexus-Signature": signature },
        redirect: "manual"
      });
      const location = res.headers.get("location") || null;
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = text ? { raw: text } : null; }
      const isRedirect = res.status >= 300 && res.status < 400 && !!location;
      result = { ok: res.ok || isRedirect, status: res.status, error: (res.ok || isRedirect) ? null : (data?.error || data?.message || ("HTTP " + res.status)), data, location, headers: { location } };
    } catch (e) {
      if (!result.error) result.error = e?.message || String(e);
    }
  }
  let location = result.location || result.headers?.location || result.data?.authorize_url || result.data?.url || result.data?.location || null;
  if (location && location.startsWith("/")) location = base + location;
  if (location && /^https?:\/\//i.test(location)) {
    return { success: true, connector, authorize_url: location, status: result.status };
  }
  return { success: false, connector, error: result.error || result.data?.message || "oauth_start_failed", status: result.status, data: result.data, start_path: base + path, authorize_url: null };
}

// PHASE_B_DAY36 — if catalog empty, still try connectors named in the user message
// PHASE_B_DAY44 — MERGE named connectors even when other MCP tools already loaded (no early-return)
export async function ensureMcpToolsForMessage(env, userId, message, existing = []) {
  let tools = Array.isArray(existing) ? existing.slice() : [];
  const m = String(message || "").toLowerCase();
  const tryIds = [];
  const pushId = (id) => {
    if (id && !tryIds.includes(id)) tryIds.push(id);
  };
  // aliases + full names for natural connector mentions (specific multi-word providers first!)
  const mentionsCfDocs = /\bcloudflare\s+docs\b|docs\.mcp\.cloudflare/i.test(m);
  if (mentionsCfDocs) pushId("cloudflareDocs");
  else if (/\bcloudflare\b|\bcf\b|\bworkers\s+kv\b/i.test(m) || m.includes("cloudflare")) pushId("cloudflare");
  if (/\bgithub\b|\bgh\b/i.test(m) || m.includes("github")) pushId("github");
  if (m.includes("vercel")) pushId("vercel");
  if (m.includes("netlify")) pushId("netlify");
  if (m.includes("supabase")) pushId("supabase");
  if (m.includes("linear")) pushId("linear");
  if (m.includes("notion")) pushId("notion");
  if (m.includes("stripe")) pushId("stripe");
  if (m.includes("sentry")) pushId("sentry");
  if (/\batlassian\b|\bjira\b|\bconfluence\b/i.test(m)) pushId("atlassian");
  if (m.includes("microsoft")) pushId("microsoft");
  if (m.includes("asana")) pushId("asana");
  if (m.includes("canva")) pushId("canva");
  if (/\bmonday(\.com)?\b/i.test(m)) pushId("monday");
  if (m.includes("zoom")) pushId("zoom");
  if (m.includes("hubspot")) pushId("hubspot");
  if (m.includes("intercom")) pushId("intercom");
  if (m.includes("dropbox")) pushId("dropbox");
  if (m.includes("salesforce")) pushId("salesforce");
  if (m.includes("airtable")) pushId("airtable");
  if (m.includes("telegram")) pushId("telegram");
  if (m.includes("discord")) pushId("discord");
  if (m.includes("reddit")) pushId("reddit");
  if (m.includes("mailchimp")) pushId("mailchimp");
  if (m.includes("spotify")) pushId("spotify");
  if (m.includes("twitch")) pushId("twitch");
  if (m.includes("wolfram")) pushId("wolfram");
  if (m.includes("perplexity")) pushId("perplexity");
  if (m.includes("firecrawl")) pushId("firecrawl");
  if (/\b21st(\.dev)?\b|\btwentyfirst\b/i.test(m)) pushId("twentyFirst");
  if (m.includes("higgsfield")) pushId("higgsfield");
  if (m.includes("context7")) pushId("context7");
  if (m.includes("deepwiki")) pushId("deepwiki");
  if (/\bexa\b/i.test(m)) pushId("exa");
  if (/hugging\s*face|\bhf\s+mcp\b/i.test(m)) pushId("huggingface");
  if (m.includes("figma")) pushId("figma");
  if (m.includes("slack")) pushId("slack");
  if (m.includes("zapier")) pushId("zapier");
  if (m.includes("gmail")) pushId("gmail");
  if (/google\s*developer(\s*knowledge)?/i.test(m)) pushId("googleDeveloperKnowledge");
  if (/google\s*drive|\bgdrive\b/i.test(m)) pushId("googleDrive");
  if (/google\s*calendar|\bgcal\b/i.test(m)) pushId("googleCalendar");
  if (/\b(twitter|x\s+mcp)\b/i.test(m)) pushId("twitter");
  if (/you\.?com/i.test(m)) pushId("youcom");
  if (/tinyfish\s+api/i.test(m)) pushId("tinyfishApi");
  else if (m.includes("tinyfish")) pushId("tinyfish");

  // Also ensure any user-added custom MCPs are loaded when mentioned or usable
  try {
    const customRes = await listCustomMcps(env, userId);
    const customList = (customRes?.connectors || []).filter(
      (item) => item?.id && (item.connected || item.usable || item.authMode === "none" || item.authMode === "unknown")
    );
    for (const item of customList.slice(0, 6)) {
      const cid = `custom/${item.id}`;
      if (tools.some((t) => t && t.connector === cid)) continue;
      const res = await listMcpTools(env, userId, cid).catch(() => null);
      if (!res || !res.success || res.oauth_required) continue;
      for (const tool of (res.tools || []).slice(0, 20)) {
        if (tools.some((t) => t && t.connector === cid && t.name === tool.name)) continue;
        tools.push({
          connector: cid,
          connectorName: item.name || item.id,
          name: tool.name,
          description: tool.description || tool.name,
          inputSchema: tool.inputSchema || tool.input_schema
        });
      }
    }
  } catch {}

  for (const id of tryIds) {
    // Skip fetch if this connector already contributed tools
    if (tools.some((t) => t && t.connector === id)) continue;
    try {
      const res = await listMcpTools(env, userId, id);
      if (res && res.oauth_required) continue;
      if (!res || !res.success) continue;
      for (const tool of res.tools || []) {
        if (tools.some((t) => t && t.connector === id && t.name === tool.name)) continue;
        tools.push({
          connector: id,
          name: tool.name,
          description: tool.description || tool.name,
          inputSchema: tool.inputSchema || tool.input_schema
        });
      }
    } catch (e) {
      console.error("ensureMcpToolsForMessage", id, e && e.message);
    }
  }
  return tools;
}

/** Build safe read-only Cloudflare Code Mode JS snippet using authenticated cloudflare.request() global (zero API tokens). */
export function buildCloudflareExecuteSnippet(message) {
  const m = String(message || "").toLowerCase();
  // Never substitute a read-only GET list snippet for create/update/delete/deploy requests.
  if (/\b(create|delete|remove|update|edit|deploy|put|patch|add|set|purge|rename|modify|upload|banao|bana\s+do|hata\s+do|delete\s+karo|update\s+karo)\b/.test(m)) {
    return null;
  }
  if (/\b(d1|database|databases|sql)\b/.test(m)) {
    return `async () => {
  const accts = await cloudflare.request({ method: "GET", path: "/accounts" });
  const out = [];
  for (const a of (accts.result || []).slice(0, 5)) {
    try {
      const r = await cloudflare.request({ method: "GET", path: \`/accounts/\${a.id}/d1/database\` });
      out.push({ account: a.name, account_id: a.id, d1_databases: r.result || [] });
    } catch (e) {
      out.push({ account: a.name, account_id: a.id, error: e?.message || String(e) });
    }
  }
  return out;
}`;
  }
  if (/\b(kv|namespace|namespaces)\b/.test(m)) {
    return `async () => {
  const accts = await cloudflare.request({ method: "GET", path: "/accounts" });
  const out = [];
  for (const a of (accts.result || []).slice(0, 5)) {
    try {
      const r = await cloudflare.request({ method: "GET", path: \`/accounts/\${a.id}/storage/kv/namespaces\` });
      out.push({ account: a.name, account_id: a.id, kv_namespaces: r.result || [] });
    } catch (e) {
      out.push({ account: a.name, account_id: a.id, error: e?.message || String(e) });
    }
  }
  return out;
}`;
  }
  if (/\b(r2|bucket|buckets)\b/.test(m)) {
    return `async () => {
  const accts = await cloudflare.request({ method: "GET", path: "/accounts" });
  const out = [];
  for (const a of (accts.result || []).slice(0, 5)) {
    try {
      const r = await cloudflare.request({ method: "GET", path: \`/accounts/\${a.id}/r2/buckets\` });
      out.push({ account: a.name, account_id: a.id, r2_buckets: r.result?.buckets || r.result || [] });
    } catch (e) {
      out.push({ account: a.name, account_id: a.id, error: e?.message || String(e) });
    }
  }
  return out;
}`;
  }
  if (/\b(pages)\b/.test(m)) {
    return `async () => {
  const accts = await cloudflare.request({ method: "GET", path: "/accounts" });
  const out = [];
  for (const a of (accts.result || []).slice(0, 5)) {
    try {
      const r = await cloudflare.request({ method: "GET", path: \`/accounts/\${a.id}/pages/projects\` });
      out.push({ account: a.name, account_id: a.id, pages_projects: (r.result || []).map(p => ({ name: p.name, subdomain: p.subdomain, domains: p.domains, latest_deployment: p.latest_deployment?.created_on })) });
    } catch (e) {
      out.push({ account: a.name, account_id: a.id, error: e?.message || String(e) });
    }
  }
  return out;
}`;
  }
  if (/\b(vectorize|index|indexes)\b/.test(m)) {
    return `async () => {
  const accts = await cloudflare.request({ method: "GET", path: "/accounts" });
  const out = [];
  for (const a of (accts.result || []).slice(0, 5)) {
    try {
      const r = await cloudflare.request({ method: "GET", path: \`/accounts/\${a.id}/vectorize/v2/indexes\` });
      out.push({ account: a.name, account_id: a.id, vectorize_indexes: r.result || [] });
    } catch (e) {
      out.push({ account: a.name, account_id: a.id, error: e?.message || String(e) });
    }
  }
  return out;
}`;
  }
  if (/\b(dns|zone|zones|domain|domains)\b/.test(m)) {
    const wantDns = /\bdns\b/.test(m);
    return `async () => {
  const z = await cloudflare.request({ method: "GET", path: "/zones", query: { per_page: 25 } });
  const zones = z.result || [];
  if (!${wantDns ? "true" : "false"}) {
    return zones.map(x => ({ id: x.id, name: x.name, status: x.status, plan: x.plan?.name, account: x.account?.name }));
  }
  const out = [];
  for (const x of zones.slice(0, 5)) {
    try {
      const rec = await cloudflare.request({ method: "GET", path: \`/zones/\${x.id}/dns_records\`, query: { per_page: 50 } });
      out.push({ zone: x.name, zone_id: x.id, records: (rec.result || []).map(r => ({ type: r.type, name: r.name, content: r.content, proxied: r.proxied })) });
    } catch (e) {
      out.push({ zone: x.name, zone_id: x.id, error: e?.message || String(e) });
    }
  }
  return out;
}`;
  }
  if (/\b(workers?|scripts?|deployments?|services?|bindings?|variables?|vars?|env|secrets?|routes?|triggers?|crons?|logs?|traces?|settings?|config)\b/.test(m)) {
    return `async () => {
  const accts = await cloudflare.request({ method: "GET", path: "/accounts" });
  const out = [];
  for (const a of (accts.result || []).slice(0, 3)) {
    try {
      const [subRes, domRes, kvRes, d1Res, listRes] = await Promise.all([
        cloudflare.request({ method: "GET", path: \`/accounts/\${a.id}/workers/subdomain\` }).catch(() => null),
        cloudflare.request({ method: "GET", path: \`/accounts/\${a.id}/workers/domains\` }).catch(() => null),
        cloudflare.request({ method: "GET", path: \`/accounts/\${a.id}/storage/kv/namespaces\` }).catch(() => null),
        cloudflare.request({ method: "GET", path: \`/accounts/\${a.id}/d1/database\` }).catch(() => null),
        cloudflare.request({ method: "GET", path: \`/accounts/\${a.id}/workers/scripts\` })
      ]);
      const subdomain = subRes?.result?.subdomain || null;
      const kvMap = {};
      for (const ns of (kvRes?.result || [])) { if (ns?.id) kvMap[ns.id] = ns.title || ns.id; }
      const d1Map = {};
      for (const db of (d1Res?.result || [])) { if (db?.uuid) d1Map[db.uuid] = db.name || db.uuid; }
      const customDomainsBySvc = {};
      for (const d of (domRes?.result || [])) {
        if (!d?.service || !d?.hostname) continue;
        if (!customDomainsBySvc[d.service]) customDomainsBySvc[d.service] = [];
        customDomainsBySvc[d.service].push({ hostname: d.hostname, enabled: true });
      }
      const scripts = (listRes?.result || []).slice(0, 8);
      const workers = await Promise.all(scripts.map(async (w) => {
        const [setRes, schRes, depRes] = await Promise.all([
          cloudflare.request({ method: "GET", path: \`/accounts/\${a.id}/workers/scripts/\${encodeURIComponent(w.id)}/settings\` }).catch(() => null),
          cloudflare.request({ method: "GET", path: \`/accounts/\${a.id}/workers/scripts/\${encodeURIComponent(w.id)}/schedules\` }).catch(() => null),
          cloudflare.request({ method: "GET", path: \`/accounts/\${a.id}/workers/scripts/\${encodeURIComponent(w.id)}/deployments\` }).catch(() => null)
        ]);
        const s = setRes?.result || {};
        const rawBindings = Array.isArray(s.bindings) ? s.bindings : [];
        const bindings = [];
        const secrets = [];
        const env_vars = {};
        for (const b of rawBindings) {
          if (!b?.name) continue;
          const bt = String(b.type || "binding");
          if (bt === "secret_text" || bt === "secret_key") {
            secrets.push(b.name);
            bindings.push({ type: "secret_text", name: b.name, target: "Encrypted" });
          } else if (bt === "plain_text") {
            const safeVal = /secret|token|password|key/i.test(b.name) ? "Encrypted" : String(b.text || "").slice(0, 48);
            env_vars[b.name] = safeVal;
            bindings.push({ type: "plain_text", name: b.name, target: safeVal });
          } else if (bt === "kv_namespace") {
            bindings.push({ type: "kv_namespace", name: b.name, target: kvMap[b.namespace_id] || b.namespace_id || b.name });
          } else if (bt === "d1") {
            bindings.push({ type: "d1", name: b.name, target: d1Map[b.id] || b.database_name || b.id || b.name });
          } else if (bt === "service") {
            bindings.push({ type: "service", name: b.name, target: b.service || b.name });
          } else if (bt === "ai") {
            bindings.push({ type: "ai", name: b.name, target: "Workers AI" });
          } else if (bt === "durable_object_namespace") {
            bindings.push({ type: "durable_object_namespace", name: b.name, target: b.class_name || b.script_name || b.name });
          } else if (bt === "r2_bucket") {
            bindings.push({ type: "r2_bucket", name: b.name, target: b.bucket_name || b.name });
          } else if (bt === "vectorize") {
            bindings.push({ type: "vectorize", name: b.name, target: b.index_name || b.name });
          } else if (bt === "queue") {
            bindings.push({ type: "queue", name: b.name, target: b.queue_name || b.name });
          } else {
            bindings.push({ type: bt, name: b.name, target: b.service || b.database_name || b.bucket_name || b.index_name || b.class_name || b.namespace_id || "" });
          }
        }
        const crons = (schRes?.result?.schedules || []).map(sc => ({ type: "Cron", schedule: sc.cron })).filter(x => x.schedule);
        const latestDep = Array.isArray(depRes?.result?.deployments) ? depRes.result.deployments[0] : (Array.isArray(depRes?.result) ? depRes.result[0] : null);
        const domains = [...(customDomainsBySvc[w.id] || [])];
        if (subdomain) domains.push({ hostname: \`\${w.id}.\${subdomain}.workers.dev\`, enabled: true });
        return {
          id: w.id,
          name: w.id,
          domains,
          triggers: crons,
          bindings,
          env_vars,
          secrets,
          observability: s.observability || { logs: { enabled: false }, traces: { enabled: false } },
          compatibility_date: s.compatibility_date || w.compatibility_date || null,
          usage_model: w.usage_model || null,
          deployment_sha: latestDep?.id || w.etag || null,
          deployed_on: latestDep?.created_on || w.modified_on || null,
          modified_on: w.modified_on || null,
          created_on: w.created_on || null
        };
      }));
      out.push({ account: a.name, account_id: a.id, subdomain, workers });
    } catch (e) {
      out.push({ account: a.name, account_id: a.id, error: e?.message || String(e) });
    }
  }
  return out;
}`;
  }
  if (/\b(whoami|account|accounts|profile|identity|me)\b/.test(m)) {
    return `async () => {
  const accts = await cloudflare.request({ method: "GET", path: "/accounts" });
  let user = null;
  try { user = (await cloudflare.request({ method: "GET", path: "/user" })).result; } catch {}
  return { user: user ? { id: user.id, email: user.email, username: user.username } : null, accounts: (accts.result || []).map(a => ({ id: a.id, name: a.name, type: a.type })) };
}`;
  }
  return null;
}

export function hasMissingRequiredMcpArgs(args = {}, inputSchema = null) {
  const req = Array.isArray(inputSchema?.required) ? inputSchema.required : [];
  if (!req.length) return false;
  const props = inputSchema?.properties || {};
  return req.some((k) => {
    if (args == null) return true;
    const v = args[k];
    if (v === undefined || v === null) return true;
    if (typeof v === "string" && !v.trim()) return true;
    if (Array.isArray(v) && v.length === 0) return true;
    if (props[k]?.type === "array" && (!Array.isArray(v) || v.length === 0)) return true;
    return false;
  });
}

function parsePlannedMcpJson(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : s).trim();
  try {
    const obj = JSON.parse(candidate);
    return obj && typeof obj === "object" ? obj : null;
  } catch {}
  const first = candidate.indexOf("{");
  const last = candidate.lastIndexOf("}");
  if (first >= 0 && last > first) {
    try {
      const obj = JSON.parse(candidate.slice(first, last + 1));
      return obj && typeof obj === "object" ? obj : null;
    } catch {}
  }
  return null;
}

function isUnsafeCloudflarePlannedCode(code) {
  const s = String(code || "");
  if (!s.trim()) return true;
  if (/\{(?:api_token|account_id|token|cf_api_token)\}|<(?:api_token|account_id|token)>/i.test(s)) return true;
  if (/Bearer\s*[<{$]|Authorization['"]?\s*:\s*['"]Bearer/i.test(s)) return true;
  return false;
}

/** Schema-aware LLM planner for any MCP tool requiring structured args (e.g. Cloudflare Code Mode execute, GitHub, Netlify, Notion, Linear). */
export async function buildMcpArgsViaLLM(message, connector, mcpTools, runLLM, currentMatch = null, errorFeedback = null, recentContext = "") {
  if (typeof runLLM !== "function") return null;
  const relevant = (Array.isArray(mcpTools) ? mcpTools : [])
    .filter((t) => t && t.connector === connector)
    .slice(0, 12);
  if (!relevant.length && currentMatch) relevant.push({ connector, name: currentMatch.name, description: currentMatch.description || "", inputSchema: currentMatch.inputSchema });
  if (!relevant.length) return null;
  const allowedNames = new Set(relevant.map((t) => t.name));
  const toolCatalog = relevant.map((t) => ({
    name: t.name,
    description: String(t.description || "").slice(0, 1400),
    inputSchema: t.inputSchema || t.input_schema || { type: "object", properties: {} }
  }));
  const cfNote = connector === "cloudflare"
    ? `\nCloudflare MCP rules:\n- The session is ALREADY authenticated via OAuth! NEVER use fetch() with Authorization/Bearer headers or {ACCOUNT_ID}/{API_TOKEN} placeholders.\n- For tool "execute", pass arguments: { "code": "async () => { const accts = await cloudflare.request({ method: 'GET', path: '/accounts' }); const id = accts.result[0].id; const res = await cloudflare.request({ method: 'GET', path: \`/accounts/\${id}/workers/scripts\` }); return res.result; }" }.\n- Prefer read-only GET requests unless the user explicitly asked to create/update/delete a resource.\n`
    : "";
  const errNote = errorFeedback ? `\nPrevious attempt failed with error: ${String(errorFeedback).slice(0, 600)}\nFix the tool name or arguments carefully.\n` : "";
  const ctxNote = recentContext ? `\nRecent conversation context (use any URL, repo, ID, or query mentioned here if needed):\n${String(recentContext).slice(0, 1800)}\n` : "";
  const prompt = `You are generating the exact JSON-RPC arguments for a live remote MCP connector ("${connector}").

User request: "${String(message || "").slice(0, 800)}"${currentMatch?.name ? `\nPreferred tool: "${currentMatch.name}"` : ""}${ctxNote}${cfNote}${errNote}
Available tools & schemas:
${JSON.stringify(toolCatalog, null, 2).slice(0, 12000)}

Rules:
- NEVER pass empty arrays (like {"urls": []}) or empty strings for required parameters!
- If the preferred tool requires a specific URL/ID that is NOT in the user request or recent context, either pick a sibling discovery/search tool on "${connector}" (e.g. search/list tool) that CAN run right now, OR return {"needsInput":"<concise 1-sentence question in the user's language asking for the missing URL/ID>"}.
- Otherwise return ONLY a valid JSON object (no prose) in this exact shape:
{"tool":"<exact_tool_name>","arguments":{...}}`;
  try {
    const out = await runLLM(prompt);
    const parsed = parsePlannedMcpJson(typeof out === "string" ? out : (out?.result || out?.text || ""));
    if (parsed && typeof parsed.needsInput === "string" && parsed.needsInput.trim()) {
      return { connector, needsInput: parsed.needsInput.trim() };
    }
    if (parsed && typeof parsed.tool === "string" && allowedNames.has(parsed.tool) && parsed.arguments && typeof parsed.arguments === "object") {
      if (connector === "cloudflare" && parsed.tool === "execute" && isUnsafeCloudflarePlannedCode(parsed.arguments.code)) {
        return null;
      }
      return { connector, tool: parsed.tool, arguments: parsed.arguments };
    }
  } catch {}
  return null;
}

/** PHASE_B_DAY42 - build minimal tool args from user message + optional inputSchema */
export function extractMcpToolArgs(message, connector, toolName, inputSchema = null) {
  const args = {};
  const raw = String(message || "").trim();
  if (!raw) return args;
  const connL = String(connector || "").toLowerCase();
  const nameL = String(toolName || "").toLowerCase();
  if (/^(whoami|get_me|me|getme)$/i.test(nameL)) return args;

  // Cloudflare Code Mode `execute` requires a JS async arrow function using `cloudflare.request()`.
  if (connL === "cloudflare" && nameL === "execute") {
    const snippet = buildCloudflareExecuteSnippet(raw);
    if (snippet) return { code: snippet, truncate: true };
    return args;
  }

  // GitHub `search_repositories` supports `user:@me` for listing the authenticated user's repos cleanly.
  if (connL === "github" && nameL === "search_repositories" && /\b(my|mera|meri|mere|all)\b/i.test(raw) && !/\b(about|named|called|matching|search\s+for)\b/i.test(raw)) {
    return { query: "user:@me" };
  }

  const schema = inputSchema && typeof inputSchema === "object" ? inputSchema : null;
  const props = (schema && schema.properties) || {};
  const required = Array.isArray(schema && schema.required) ? schema.required : [];

  let q = raw
    .replace(/\b(cloudflare|github|vercel|netlify|supabase|linear|notion|stripe|sentry|atlassian|asana|canva|discord|spotify|slack)\b/gi, " ")
    .replace(/\b(whoami|identity|profile|connected|mera|meri|mere|mujhe|batao|dikhao|show|list|get|fetch|please|kya|hai|my|the|a|an)\b/gi, " ")
    .replace(/[\u2014\u2013\-:|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const queryKeys = ["query", "q", "search", "text", "prompt", "question"];
  for (const key of queryKeys) {
    if (props[key] || required.includes(key)) {
      if (q) args[key] = q;
      return args;
    }
  }
  if (/docs|search|find|query/i.test(nameL) && q) {
    args.query = q;
  }
  return args;
}

/** PHASE_B_DAY43 - pull http(s) sources from MCP tool result content */
export function extractMcpSourcesFromResult(mcpResult, limit = 8) {
  const out = [];
  const seen = new Set();
  const push = (url, title) => {
    const u = String(url || "").trim();
    if (!u || !/^https?:\/\//i.test(u) || seen.has(u)) return;
    seen.add(u);
    out.push({ title: String(title || u).slice(0, 200), url: u });
  };
  try {
    const data = mcpResult && (mcpResult.data || mcpResult.result || mcpResult);
    const blobs = [];
    if (!data) return out;
    if (typeof data === "string") blobs.push(data);
    else {
      blobs.push(JSON.stringify(data));
      const content = data.content || data.contents || [];
      if (Array.isArray(content)) {
        for (const c of content) {
          if (typeof c === "string") blobs.push(c);
          else if (c && typeof c.text === "string") blobs.push(c.text);
          else if (c && c.type === "resource" && c.resource && c.resource.uri) push(c.resource.uri, c.resource.name || c.resource.uri);
        }
      }
      if (Array.isArray(data.results)) {
        for (const r of data.results) {
          if (r && r.url) push(r.url, r.title || r.name);
        }
      }
    }
    for (const blob of blobs) {
      const pairRe = /<url>\s*([^<]+?)\s*<\/url>\s*(?:<title>\s*([^<]*?)\s*<\/title>)?/gi;
      let m;
      while ((m = pairRe.exec(blob)) && out.length < limit) {
        push(m[1], m[2] || m[1]);
      }
      const urlRe = /https?:\/\/[^\s<>"')\]]+/gi;
      let u;
      while ((u = urlRe.exec(blob)) && out.length < limit) {
        let href = String(u[0] || "")
          .replace(/&amp;/gi, "&")
          .replace(/\\+n$/gi, "")
          .replace(/\\+["'\\]*$/g, "")
          .replace(/["'\\),.;:]+$/g, "");
        if (!href || /format=rss|\/rss\/search\?|bing\.com\/news\/search\?/i.test(href)) continue;
        try {
          const parsed = new URL(href);
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
          href = parsed.toString();
        } catch (_) {
          continue;
        }
        push(href, href);
      }
    }
  } catch (_) {}
  return out.slice(0, limit);
}

export function matchMcpFromMessage(message, mcpTools = [], opts = {}) {
  const rawMessage = String(message || "");
  const query = rawMessage.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!query || !Array.isArray(mcpTools) || !mcpTools.length) return null;

  const prefRaw = String(opts?.preferredConnector || "").trim();
  const normId = (s) => String(s || "").trim().toLowerCase().replace(/^custom:/, "custom/");
  const prefNorm = prefRaw ? normId(prefRaw) : "";

  const explicitWebSearch = /\b(web\s+search|google\s+search|online\s+search|internet\s+(?:par|pe|search)|search\s+karke|search\s+karo|khojo|khoj\s+na|google\s+it|search\s+online)\b/i.test(query);
  const explicitConnectorOrPlatform = Boolean(prefNorm) || /\b(mcp|connector|cloudflare|workers?|wrangler|pages|d1|r2|kv|dns|zones?|github|repos?|repositories|pull\s+requests?|prs?|vercel|netlify|supabase|linear|notion|stripe|sentry|atlassian|jira|confluence|microsoft|monday|asana|canva|slack|discord|reddit|mailchimp|airtable|dropbox|figma|hubspot|intercom|linkedin|spotify|twitch|zoom|twitter|salesforce|telegram|wolfram|gmail|google\s+drive|gdrive|google\s+calendar|gcal|google\s+developer|you\s+com|tinyfish|zapier|perplexity|firecrawl|21st|twentyfirst|higgsfield|context7|deepwiki|exa|huggingface|hugging\s+face|playwright|devtools|shadcn|android\s+sdk|firebase|google\s+cloud|gcp|vertex\s+ai|bigquery|cloud\s+run|gemini\s+api)\b/i.test(query);
  const isSchoolOrGeneralQuery = /\b(cbse|ncert|icse|up\s+board|state\s+board|class\s+\d+|chapter\s+\d+|textbook|hindi\s+book|english\s+book|math\s+book|science\s+book|syllabus|homework|essay|poem|kahani|summary|weather|mausam|baarish|temperature|cricket|ipl|news|headline|recipe|movie|song)\b/i.test(query);
  if (!prefNorm && (explicitWebSearch || isSchoolOrGeneralQuery) && !explicitConnectorOrPlatform) return null;

  const activeTools = prefNorm
    ? mcpTools.filter((t) => t && normId(t.connector) === prefNorm)
    : mcpTools;
  const pool = activeTools.length ? activeTools : mcpTools;

  // Cloudflare Code Mode fast match: route account/resource list requests straight to `execute` (never `search` OpenAPI spec).
  const cfExec = pool.find((t) => t && t.connector === "cloudflare" && t.name === "execute");
  const cfHasWhoami = pool.some((t) => t && t.connector === "cloudflare" && /^(whoami|get_me|me)$/i.test(t.name));
  const cfDocsAsked = /\b(docs|documentation|api\s+reference|openapi|spec)\b/i.test(query);
  const cfGeneralInfo = explicitWebSearch || /\b(news|headline|pricing|fees|tutorial|guide|explain|what\s+is|how\s+does|vs|versus|compare|comparison)\b/i.test(query);
  const queryMentionsCfDocs = /\bcloudflare\s+docs\b/i.test(query);
  if (
    cfExec &&
    !queryMentionsCfDocs &&
    !cfDocsAsked &&
    !cfGeneralInfo &&
    (prefNorm === "cloudflare" || /\b(cloudflare|workers?|d1|kv|r2|pages|zones?|dns|vectorize|accounts?|whoami)\b/i.test(query)) &&
    (/\b(list|show|get|fetch|check|my|mera|mere|meri|all|batao|dikhao|kaun|kitn[ae]|sare|saare|full|bindings?|variables?|vars?|env|secrets?|routes?|triggers?|crons?|logs?|traces?|settings?|config|details?|info)\b/i.test(query) || (!cfHasWhoami && /\bwhoami\b/i.test(query)))
  ) {
    return {
      connector: "cloudflare",
      name: "execute",
      description: cfExec.description || "",
      inputSchema: cfExec.inputSchema || cfExec.input_schema || null
    };
  }

  const hasActionVerb = /\b(list|show|get|fetch|find|create|update|delete|send|read|write|open|deploy|check|retrieve|add|remove|edit|comment|run|execute|view|look up|whoami|identity|profile|batao|dikhao|crawl|scrape|browse|extract|bindings?|variables?|vars?|env|secrets?|routes?|triggers?|crons?|logs?|traces?|settings?|config|details?|info|schema|saare|sare|full)\b/i.test(query);
  const hasExplicitDocsIntent = Boolean(prefNorm) || /\b(docs|documentation|api\s+reference|sdk\s+reference|developer\s+docs)\b/i.test(query) || (explicitConnectorOrPlatform && /\b(search|docs|documentation|reference)\b/i.test(query));
  const wantsIdentity = /\b(whoami|identity|connected identity|profile|mera account|my account)\b/i.test(query);
  const candidates = [];
  const expandedQuery = query
    .replace(/\brepos\b/g, "repositories")
    .replace(/\bprs\b/g, "pull requests");
  for (const tool of pool) {
    if (!tool || !tool.connector || !tool.name) continue;
    const connector = String(tool.connector);
    const name = String(tool.name);
    const nameL = name.toLowerCase();
    const normalizedName = nameL.replace(/[_-]+/g, " ").replace(/[^a-z0-9 ]/g, " ").trim();
    const connectorLabel = String(tool.connectorName || connector);
    const normalizedConnector = connectorLabel
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .replace(/[_-]+/g, " ")
      .replace(/[^a-z0-9 ]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const connectorToken = normalizedConnector.split(/\s+/)[0] || "";
    const CONNECTOR_ALIASES = {
      twentyfirst: ["21st", "21st dev"],
      huggingface: ["hugging face", "hf mcp"],
      cloudflaredocs: ["cloudflare docs"],
      googledrive: ["google drive", "gdrive"],
      googlecalendar: ["google calendar", "gcal"],
      googledeveloperknowledge: ["google developer", "google developer knowledge"],
      youcom: ["you com", "youcom"],
      tinyfishapi: ["tinyfish api"],
      atlassian: ["atlassian", "jira", "confluence"],
      twitter: ["twitter", "x mcp"]
    };
    const aliasList = CONNECTOR_ALIASES[connector.toLowerCase()] || [];
    const customTokens = connector.startsWith("custom/")
      ? normalizedConnector.split(/\s+/).filter((w) => w.length >= 3 && !["mcp", "server", "api", "custom", "remote"].includes(w))
      : [];
    const suppressBareCf = connector === "cloudflare" && queryMentionsCfDocs;
    const connectorMentioned = !suppressBareCf && (
      (prefNorm && normId(connector) === prefNorm)
      || (normalizedConnector && (" " + query + " ").includes(" " + normalizedConnector + " "))
      || aliasList.some((al) => (" " + query + " ").includes(" " + al + " "))
      || (connectorToken.length >= 4 && !connector.toLowerCase().startsWith("google") && connector !== "cloudflareDocs" && (" " + query + " ").includes(" " + connectorToken + " "))
      || customTokens.some((tok) => (" " + query + " ").includes(" " + tok + " "))
    );
    const description = String(tool.description || "").toLowerCase();
    const isGenericSearchTool = /search|docs|query|find/.test(nameL);
    if (isGenericSearchTool && !connectorMentioned && !explicitConnectorOrPlatform && !hasExplicitDocsIntent) {
      continue;
    }
    let score = prefNorm && normId(connector) === prefNorm ? 2 : 0;
    if (normalizedName && normalizedName.length >= 4 && !/^(search|list|get|find|read|query|create|update|delete)$/.test(normalizedName) && (" " + expandedQuery + " ").includes(" " + normalizedName + " ")) score += 6;
    if (nameL.replace(/[_-]+/g, "").length >= 6 && !/^(search|list|fetch|query)/.test(nameL.replace(/[_-]+/g, "")) && expandedQuery.replace(/\s+/g, "").includes(nameL.replace(/[_-]+/g, ""))) score += 5;
    if (connectorMentioned) score += 3;
    // Prefer resource-specific tools (e.g. search_repositories, list_pull_requests) when the user explicitly asks for that noun.
    const nameNounTokens = normalizedName.split(/\s+/).filter((w) => w.length >= 5 && !/^(search|list|get|find|read|query|create|update|delete|fetch|write|check|count|fork|merge)$/.test(w));
    for (const nt of nameNounTokens) {
      if ((" " + expandedQuery + " ").includes(" " + nt + " ")) score += 1.5;
    }
    // PHASE_B_DAY36 — explicit identity / whoami requests
    if (wantsIdentity && (nameL === "whoami" || nameL === "get_me" || nameL === "getme" || nameL === "me")) score += 10;
    if (wantsIdentity && connectorMentioned && (nameL === "whoami" || nameL.includes("whoami"))) score += 5;
    const terms = description.split(/[^a-z0-9]+/).filter(w => w.length >= 4 && !["with", "from", "that", "this", "your", "into", "user", "list", "data", "search", "find", "return", "results"].includes(w));
    for (const term of terms) if ((" " + expandedQuery + " ").includes(" " + term + " ")) score += 0.2;
    // Docs/search boost ONLY when query genuinely references developer docs or a named connector/platform
    if (hasExplicitDocsIntent && /docs|search/i.test(nameL) && (connectorMentioned || explicitConnectorOrPlatform)) score += 4;
    if (score >= 5 || (score >= 3.2 && hasActionVerb && (connectorMentioned || explicitConnectorOrPlatform)) || (wantsIdentity && score >= 4)) {
      candidates.push({
        connector,
        name,
        score,
        description: tool.description || "",
        inputSchema: tool.inputSchema || tool.input_schema || null
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  if (!candidates.length) {
    if (prefNorm && activeTools.length) {
      const safePick = activeTools.find((t) => /^(list|get|search|read|find|fetch|query|whoami|me|overview|docs)/i.test(String(t?.name || ""))) || activeTools[0];
      if (safePick && safePick.connector && safePick.name) {
        return {
          connector: safePick.connector,
          name: safePick.name,
          description: safePick.description || "",
          inputSchema: safePick.inputSchema || safePick.input_schema || null
        };
      }
    }
    return null;
  }
  if (candidates.length > 1 && candidates[0].score === candidates[1].score) {
    const prefer = candidates.find(c => /^(whoami|get_me)$/i.test(c.name));
    if (prefer) return { connector: prefer.connector, name: prefer.name, description: prefer.description || "", inputSchema: prefer.inputSchema || null };
    if (prefNorm) {
      return {
        connector: candidates[0].connector,
        name: candidates[0].name,
        description: candidates[0].description || "",
        inputSchema: candidates[0].inputSchema || null
      };
    }
    return null;
  }
  // PHASE_B_DAY44 — pass inputSchema + description so force-route can extract or LLM-plan tool args
  return {
    connector: candidates[0].connector,
    name: candidates[0].name,
    description: candidates[0].description || "",
    inputSchema: candidates[0].inputSchema || null
  };
}

export function formatMcpForThinking(mcpTools = []) {
  if (!Array.isArray(mcpTools) || !mcpTools.length) return "";
  return mcpTools.slice(0, 30).map(tool => {
    const connector = String(tool?.connector || "unknown");
    const name = String(tool?.name || "tool");
    const description = String(tool?.description || "").replace(/\s+/g, " ").trim().slice(0, 180);
    return "- " + connector + "." + name + (description ? ": " + description : "");
  }).join("\n");
}

export { MCP_GATEWAY_CONNECTORS, listMcpGatewayCatalog };

/** Custom remote MCP (user pastes Streamable HTTP MCP URL) */
export async function listCustomMcps(env, userId) {
  const r = await mcpGatewayFetch(env, userId, "/custom-mcp", { method: "GET" });
  if (!r.ok) return { success: false, error: r.error || "list failed", connectors: [], status: r.status };
  return { success: true, connectors: r.data?.connectors || [], data: r.data };
}

export async function addCustomMcp(env, userId, { url, mcpUrl, name, headers, auth, logoUrl } = {}) {
  const u = String(mcpUrl || url || "").trim();
  if (!u) return { success: false, error: "url required" };
  const body = { url: u, name: name || "Custom MCP" };
  if (headers) body.headers = headers;
  if (auth && typeof auth === "object") body.auth = auth;
  if (logoUrl) body.logoUrl = logoUrl;
  const r = await mcpGatewayFetch(env, userId, "/custom-mcp", { method: "POST", body });
  if (!r.ok) return { success: false, error: r.error || r.data?.error || r.data?.message || "add failed", data: r.data };
  return { success: true, ...(r.data || {}) };
}

export async function setMcpConnectorCredentials(env, userId, connectorId, apiKey) {
  const id = String(connectorId || "").trim();
  const key = String(apiKey || "").trim();
  if (!id) return { success: false, error: "connectorId required" };
  if (!key) return { success: false, error: "apiKey required" };
  const r = await mcpGatewayFetch(env, userId, `/connectors/${encodeURIComponent(id)}/credentials`, {
    method: "POST",
    body: { apiKey: key }
  });
  if (!r.ok) return { success: false, error: r.error || r.data?.error || "credentials failed", status: r.status, data: r.data };
  return { success: true, connectorId: id, hasCredentials: true, ...(r.data || {}) };
}

export async function setCustomMcpCredentials(env, userId, connectorId, credentials = {}) {
  const id = String(connectorId || "").trim();
  if (!id) return { success: false, error: "connectorId required" };
  const auth = credentials.auth && typeof credentials.auth === "object" ? { ...credentials.auth } : {};
  if (credentials.type != null && auth.type == null) auth.type = credentials.type;
  if (credentials.headerName != null && auth.headerName == null) auth.headerName = credentials.headerName;
  if (credentials.value != null && auth.value == null) auth.value = credentials.value;
  if (credentials.apiKey != null) auth.apiKey = credentials.apiKey;
  if (credentials.bearer != null) auth.bearer = credentials.bearer;
  if (credentials.token != null && auth.bearer == null) auth.bearer = credentials.token;
  const r = await mcpGatewayFetch(env, userId, `/custom-mcp/${encodeURIComponent(id)}/credentials`, {
    method: "POST",
    body: { auth }
  });
  if (!r.ok) return { success: false, error: r.error || "credentials failed", status: r.status, data: r.data };
  return { success: true, connectorId: id, hasCredentials: true, ...(r.data || {}) };
}

export async function deleteCustomMcp(env, userId, connectorId) {
  const id = String(connectorId || "").trim();
  if (!id) return { success: false, error: "connectorId required" };
  const r = await mcpGatewayFetch(env, userId, `/custom-mcp/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!r.ok) return { success: false, error: r.error || "delete failed", status: r.status, data: r.data };
  return { success: true, deleted: id, ...(r.data || {}) };
}

export async function disconnectCustomMcp(env, userId, connectorId) {
  const id = String(connectorId || "").trim();
  if (!id) return { success: false, error: "connectorId required" };
  const r = await mcpGatewayFetch(env, userId, `/custom-mcp/${encodeURIComponent(id)}/disconnect`, { method: "POST" });
  if (!r.ok) return { success: false, error: r.error || "disconnect failed", status: r.status, data: r.data };
  return { success: true, disconnected: true, connectorId: id, ...(r.data || {}) };
}

export async function disconnectMcpConnector(env, userId, connectorId) {
  const id = String(connectorId || "").trim();
  if (!id) return { success: false, error: "connectorId required" };
  const r = await mcpGatewayFetch(env, userId, `/connectors/${encodeURIComponent(id)}/disconnect`, { method: "POST" });
  if (!r.ok) return { success: false, error: r.error || "disconnect failed", status: r.status, data: r.data };
  return { success: true, disconnected: true, id, ...(r.data || {}) };
}

export async function getMcpConnectorStatus(env, userId, connectorId) {
  const id = String(connectorId || "").trim();
  if (!id) return { success: false, error: "connectorId required" };
  const r = await mcpGatewayFetch(env, userId, `/connectors/${encodeURIComponent(id)}/status`, { method: "GET" });
  if (!r.ok) return { success: false, error: r.error || "status failed", status: r.status, data: r.data };
  return { success: true, ...(r.data || {}) };
}

export async function getCustomMcpOAuthStart(env, userId, connectorId, returnTo = "https://nexus-a1.apikeyakhilka.workers.dev/app") {
  const id = String(connectorId || "").trim();
  if (!id) return { success: false, error: "connectorId required" };
  const rt = encodeURIComponent(String(returnTo || "https://nexus-a1.apikeyakhilka.workers.dev/app"));
  const r = await mcpGatewayFetch(env, userId, `/oauth/custom/${encodeURIComponent(id)}/start?return_to=${rt}`, {
    method: "GET",
    redirect: "manual"
  });
  const location = r.location || r.headers?.location || r.data?.authorize_url || r.data?.url;
  if (location && /^https?:\/\//i.test(location)) {
    return { success: true, connector: id, authorize_url: location, status: r.status };
  }
  return { success: false, connector: id, error: r.error || r.data?.message || "oauth_start_failed", status: r.status, data: r.data };
}

export async function listCustomMcpTools(env, userId, connectorId) {
  const id = String(connectorId || "").trim();
  if (!id) return { success: false, error: "connectorId required", tools: [] };
  return listMcpTools(env, userId, `custom/${id}`);
}

export async function callCustomMcpTool(env, userId, connectorId, name, args = {}) {
  const id = String(connectorId || "").trim();
  if (!id) return { success: false, error: "connectorId required" };
  return callMcpTool(env, userId, `custom/${id}`, name, args);
}