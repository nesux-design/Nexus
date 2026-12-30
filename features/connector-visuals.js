/**
 * NEXUS Universal Connector Visual Engine
 * - Generates structured live resource cards + interactive architecture flow maps
 *   for ANY built-in OR custom MCP connector (never hardcoded to one provider).
 * - Only emits a visual payload when the tool returned rich structured data AND
 *   the user's intent benefits from a visual overview/map/cards.
 * - Never fabricates fields: every card, row, dot, and node comes strictly from live JSON.
 */

const PROVIDER_DASHBOARDS = {
  cloudflare: "https://dash.cloudflare.com",
  github: "https://github.com",
  netlify: "https://app.netlify.com",
  vercel: "https://vercel.com/dashboard",
  supabase: "https://supabase.com/dashboard",
  linear: "https://linear.app",
  notion: "https://www.notion.so",
  stripe: "https://dashboard.stripe.com",
  sentry: "https://sentry.io",
  asana: "https://app.asana.com",
  figma: "https://www.figma.com",
  canva: "https://www.canva.com",
  slack: "https://app.slack.com",
  hubspot: "https://app.hubspot.com",
  airtable: "https://airtable.com",
  dropbox: "https://www.dropbox.com/home",
  atlassian: "https://home.atlassian.com",
  jira: "https://home.atlassian.com",
  googleDrive: "https://drive.google.com",
  googleCalendar: "https://calendar.google.com",
  gmail: "https://mail.google.com",
  telegram: "https://web.telegram.org"
};

const VISUAL_INTENT_RE = /\b(list|show|dekho|dekhna|dikhao|overview|map|diagram|architecture|arch|binding|bindings|routes?|domains?|triggers?|structure|graph|flow|inspect|details?|status|deployed|config|schema|workers?|repos?|sites?|projects?|databases?|tables?|issues?|pages?|services?|endpoints?|summary|saare|sare|all|kitne|kitni)\b/i;

const SUPPRESS_VISUAL_RE = /\b(only\s+text|plain\s+text|no\s+card|no\s+diagram|just\s+one\s+line|sirf\s+naam)\b/i;

const SKIP_KEYS = new Set([
  "raw", "content", "token", "secret", "password", "apiKey", "api_key", "accessToken",
  "access_token", "refreshToken", "refresh_token", "authorization", "privateKey", "private_key",
  "sessionString", "session_string", "cookie", "headers"
]);

function safeHttpsUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function redactIfSensitiveKey(key) {
  return /secret|token|password|api[_-]?key|private|auth|cookie|credential|session/i.test(String(key || ""));
}

function tryParseJson(val) {
  if (!val) return null;
  if (typeof val === "object") return val;
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function unwrapToolPayload(raw) {
  if (!raw) return null;
  if (raw.structuredContent && typeof raw.structuredContent === "object") return raw.structuredContent;
  if (raw.normalized?.structuredContent && typeof raw.normalized.structuredContent === "object") {
    return raw.normalized.structuredContent;
  }
  if (raw.data !== undefined) {
    const inner = unwrapToolPayload(raw.data);
    if (inner !== null) return inner;
  }
  if (raw.result !== undefined) {
    const inner = unwrapToolPayload(raw.result);
    if (inner !== null) return inner;
  }
  if (typeof raw.normalized?.text === "string") {
    const parsed = tryParseJson(raw.normalized.text);
    if (parsed !== null) return parsed;
  }
  if (Array.isArray(raw.content)) {
    for (const part of raw.content) {
      if (part?.type === "text" && typeof part.text === "string") {
        const parsed = tryParseJson(part.text);
        if (parsed !== null) return parsed;
      }
    }
  }
  if (typeof raw === "string") return tryParseJson(raw);
  return typeof raw === "object" ? raw : null;
}

const ARRAY_KEYS = [
  "workers", "scripts", "services", "items", "results", "repos", "repositories",
  "sites", "projects", "deployments", "databases", "tables", "issues", "tasks",
  "pages", "zones", "domains", "records", "endpoints", "workflows", "nodes",
  "channels", "designs", "files", "buckets", "namespaces", "entries", "data"
];

function extractEntities(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) {
    return payload.filter((x) => x && typeof x === "object" && !Array.isArray(x));
  }
  if (typeof payload !== "object") return [];

  for (const key of ARRAY_KEYS) {
    const v = payload[key];
    if (Array.isArray(v) && v.length && v.some((x) => x && typeof x === "object" && !Array.isArray(x))) {
      return v.filter((x) => x && typeof x === "object" && !Array.isArray(x));
    }
  }
  // Fallback: first array-of-objects property
  for (const [k, v] of Object.entries(payload)) {
    if (SKIP_KEYS.has(k) || redactIfSensitiveKey(k)) continue;
    if (Array.isArray(v) && v.length && v.every((x) => x && typeof x === "object" && !Array.isArray(x))) {
      return v;
    }
  }
  // Single rich entity object
  const keys = Object.keys(payload).filter((k) => !SKIP_KEYS.has(k) && !redactIfSensitiveKey(k));
  if (keys.length >= 2) return [payload];
  return [];
}

function humanizeKey(key) {
  return String(key || "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function formatCompactVal(v) {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "boolean") return v ? "On" : "Off";
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return v.length > 72 ? v.slice(0, 69) + "…" : v;
  if (Array.isArray(v)) {
    if (!v.length) return "";
    const first = v[0];
    if (typeof first === "string" || typeof first === "number") {
      return v.slice(0, 3).join(", ") + (v.length > 3 ? ` +${v.length - 3}` : "");
    }
    return `${v.length} items`;
  }
  if (typeof v === "object") {
    return v.name || v.title || v.id || v.url || v.type || `${Object.keys(v).length} fields`;
  }
  return "";
}

function detectEntityTitle(obj, idx) {
  const candidates = [
    obj.name, obj.title, obj.id, obj.script_name, obj.scriptName, obj.full_name,
    obj.fullName, obj.slug, obj.subdomain, obj.hostname, obj.domain, obj.identifier, obj.key
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c.trim().slice(0, 72);
    if (typeof c === "number") return String(c);
  }
  return `Resource ${idx + 1}`;
}

function detectEntityUrl(obj) {
  const candidates = [obj.html_url, obj.url, obj.ssl_url, obj.admin_url, obj.deploy_url, obj.link, obj.permalink, obj.permalink_url, obj.webUrl];
  for (const c of candidates) {
    const safe = safeHttpsUrl(c);
    if (safe) return safe;
  }
  if (Array.isArray(obj.domains) && typeof obj.domains[0] === "string") {
    const d = obj.domains[0];
    return safeHttpsUrl(d.startsWith("http") ? d : `https://${d}`);
  }
  return null;
}

function extractDomains(obj) {
  const out = [];
  const push = (v, on = true) => {
    const s = String(v || "").trim();
    if (s && !out.some((x) => x.label === s)) out.push({ label: s.slice(0, 68), state: on ? "on" : "off" });
  };
  if (Array.isArray(obj.domains)) obj.domains.forEach((d) => push(typeof d === "string" ? d : d?.hostname || d?.pattern || d?.domain, d?.enabled !== false));
  if (Array.isArray(obj.routes)) obj.routes.forEach((r) => push(typeof r === "string" ? r : r?.pattern || r?.hostname || r?.route, r?.enabled !== false));
  for (const k of ["url", "custom_domain", "default_domain", "hostname", "domain", "ssl_url", "subdomain"]) {
    if (typeof obj[k] === "string" && obj[k].trim()) {
      const cleaned = obj[k].replace(/^https?:\/\//i, "").replace(/\/$/, "");
      if (cleaned && cleaned.includes(".")) push(cleaned, true);
    }
  }
  return out.slice(0, 6);
}

function extractTriggers(obj) {
  const out = [];
  const t = obj.triggers ?? obj.crons ?? obj.schedules ?? obj.events ?? obj.hooks;
  if (Array.isArray(t)) {
    for (const item of t.slice(0, 5)) {
      if (typeof item === "string") out.push({ key: "Cron", value: item });
      else if (item && typeof item === "object") {
        out.push({
          key: humanizeKey(item.type || item.kind || "Trigger"),
          value: formatCompactVal(item.cron || item.schedule || item.event || item.target || item.name || item.pattern || item.value)
        });
      }
    }
  } else if (t && typeof t === "object") {
    for (const [k, v] of Object.entries(t).slice(0, 5)) {
      const val = formatCompactVal(v);
      if (val) out.push({ key: humanizeKey(k), value: val });
    }
  }
  return out.filter((r) => r.value);
}

function extractBindings(obj) {
  const out = [];
  const raw = obj.bindings ?? obj.env ?? obj.dependencies ?? obj.relations ?? obj.services ?? obj.links ?? obj.resources;
  if (Array.isArray(raw)) {
    for (const b of raw.slice(0, 10)) {
      if (!b || typeof b !== "object") continue;
      if (redactIfSensitiveKey(b.name || b.key || b.type)) continue;
      const typeLabel = humanizeKey(b.type || b.kind || b.service || b.category || "Binding");
      const name = String(b.name || b.binding || b.key || "").trim();
      const target = String(b.service || b.namespace_id || b.database_name || b.database_id || b.bucket_name || b.index_name || b.target || b.class_name || b.value || "").trim();
      if (name || target) {
        out.push({
          key: typeLabel.replace(/\s+/g, " ").slice(0, 16),
          value: name || target,
          target: target && target !== name ? target.slice(0, 44) : ""
        });
      }
    }
  } else if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw).slice(0, 8)) {
      if (redactIfSensitiveKey(k)) continue;
      const val = formatCompactVal(v);
      if (val) out.push({ key: humanizeKey(k).slice(0, 16), value: val, target: "" });
    }
  }
  return out;
}

function extractMetaDots(obj) {
  const dots = [];
  const pairs = [
    ["Status", obj.status ?? obj.state ?? obj.phase],
    ["Logs", obj.observability?.logs?.enabled ?? obj.logs_enabled ?? obj.logs],
    ["Traces", obj.observability?.traces?.enabled ?? obj.traces_enabled ?? obj.traces],
    ["Private", obj.private],
    ["Active", obj.active ?? obj.enabled]
  ];
  for (const [label, val] of pairs) {
    if (val === undefined || val === null || val === "") continue;
    if (typeof val === "boolean") {
      dots.push({ label, value: val ? "On" : "Off", state: val ? "on" : "off" });
    } else if (typeof val === "string") {
      const low = val.toLowerCase();
      const state = /(active|ready|online|on|ok|success|healthy|live|open|deployed|published)/i.test(low)
        ? "on"
        : /(fail|error|down|off|disabled|paused|inactive|closed|archived)/i.test(low)
          ? "off"
          : "info";
      dots.push({ label, value: val.slice(0, 20), state });
    }
  }
  return dots.slice(0, 4);
}

function extractDetailRows(obj, alreadyUsedKeys) {
  const rows = [];
  for (const [k, v] of Object.entries(obj)) {
    if (SKIP_KEYS.has(k) || alreadyUsedKeys.has(k) || redactIfSensitiveKey(k)) continue;
    if (v === null || v === undefined || v === "") continue;
    if (typeof v === "object" && !Array.isArray(v)) continue;
    const val = formatCompactVal(v);
    if (!val) continue;
    rows.push({ key: humanizeKey(k).slice(0, 20), value: val });
    if (rows.length >= 6) break;
  }
  return rows;
}

function detectSharedKeys(cards) {
  const countMap = new Map();
  for (const card of cards) {
    const seen = new Set();
    for (const sec of card.sections || []) {
      for (const row of sec.rows || []) {
        const label = String(row.target || row.value || "").trim();
        if (!label || label.length < 2 || /^(on|off|true|false|\d+)$/i.test(label)) continue;
        if (!seen.has(label)) {
          seen.add(label);
          countMap.set(label, (countMap.get(label) || 0) + 1);
        }
      }
    }
  }
  return [...countMap.entries()].filter(([, c]) => c >= 2).map(([k]) => k).slice(0, 6);
}

export function shouldEmitConnectorVisual({ userMessage = "", data = null, tool = "" }) {
  if (SUPPRESS_VISUAL_RE.test(String(userMessage || ""))) return false;
  const payload = unwrapToolPayload(data);
  const entities = extractEntities(payload);
  if (!entities.length) return false;

  const hasRichStructure = entities.some((e) => {
    const b = extractBindings(e);
    const d = extractDomains(e);
    const t = extractTriggers(e);
    return b.length > 0 || d.length > 0 || t.length > 0;
  });

  if (hasRichStructure) return true;
  if (entities.length >= 2 && VISUAL_INTENT_RE.test(`${userMessage} ${tool}`)) return true;
  if (entities.length >= 1 && Object.keys(entities[0]).length >= 4 && VISUAL_INTENT_RE.test(String(userMessage || ""))) return true;
  return false;
}

export function buildConnectorVisual({ connector = "", connectorName = "", tool = "", data = null, userMessage = "" }) {
  if (!shouldEmitConnectorVisual({ userMessage, data, tool })) return null;
  const payload = unwrapToolPayload(data);
  const entities = extractEntities(payload).slice(0, 6);
  if (!entities.length) return null;

  const cleanConn = String(connector || "").trim();
  const baseKey = cleanConn.replace(/^custom\//i, "").toLowerCase();
  const displayName = String(connectorName || humanizeKey(baseKey || "Connector")).trim();

  const cards = entities.map((obj, idx) => {
    const title = detectEntityTitle(obj, idx);
    const url = detectEntityUrl(obj);
    const deployedRaw = obj.modified_on || obj.updated_at || obj.updatedAt || obj.deployed_at || obj.created_at || obj.createdAt || null;
    const deployedStr = deployedRaw && !Number.isNaN(Date.parse(String(deployedRaw)))
      ? new Date(String(deployedRaw)).toLocaleDateString("en-US", { month: "short", day: "numeric" })
      : null;
    const shortSha = typeof obj.etag === "string" ? obj.etag.slice(0, 7) : (typeof obj.sha === "string" ? obj.sha.slice(0, 7) : (typeof obj.version === "string" ? obj.version.slice(0, 12) : null));
    const subtitle = [
      shortSha ? `v ${shortSha}` : "",
      deployedStr ? `Updated ${deployedStr}` : "",
      typeof obj.language === "string" ? obj.language : "",
      typeof obj.runtime === "string" ? obj.runtime : ""
    ].filter(Boolean).join(" · ") || (tool ? tool.replace(/[_-]+/g, " ") : displayName);

    const domains = extractDomains(obj);
    const triggers = extractTriggers(obj);
    const bindings = extractBindings(obj);
    const used = new Set([
      "name", "title", "id", "script_name", "scriptName", "full_name", "fullName",
      "domains", "routes", "triggers", "crons", "schedules", "events", "hooks",
      "bindings", "env", "dependencies", "relations", "services", "links", "resources",
      "html_url", "url", "ssl_url", "admin_url", "deploy_url", "modified_on", "updated_at",
      "updatedAt", "created_at", "createdAt", "etag", "sha", "language", "runtime"
    ]);
    const details = extractDetailRows(obj, used);

    const sections = [];
    if (domains.length) sections.push({ id: "domains", label: "Domains & Routes", kind: "pills", items: domains });
    if (triggers.length) sections.push({ id: "triggers", label: "Triggers", kind: "kv", rows: triggers });
    if (bindings.length) sections.push({ id: "bindings", label: "Bindings & Links", kind: "binding", rows: bindings });
    if (!bindings.length && details.length) sections.push({ id: "details", label: "Details", kind: "kv", rows: details });

    return {
      id: String(obj.id || obj.name || `entity-${idx}`),
      title,
      subtitle,
      url,
      metaDots: extractMetaDots(obj),
      sections
    };
  });

  // Build universal architecture flow diagram nodes for "Full map"
  const flowNodes = [];
  const sharedItems = detectSharedKeys(cards);

  if (cards.some((c) => c.sections.some((s) => s.id === "domains"))) {
    const firstDomain = cards.flatMap((c) => c.sections.find((s) => s.id === "domains")?.items || [])[0]?.label;
    flowNodes.push({
      id: "entry",
      kind: "entry",
      title: firstDomain ? firstDomain.split(".").slice(-2).join(".") : "Incoming Traffic",
      subtitle: "Entry endpoint"
    });
  }

  for (const card of cards) {
    flowNodes.push({
      id: `card-${card.id}`,
      kind: "primary",
      title: card.title,
      subtitle: card.subtitle
    });
    const bindingSec = card.sections.find((s) => s.id === "bindings");
    if (bindingSec && Array.isArray(bindingSec.rows)) {
      for (const row of bindingSec.rows.slice(0, 5)) {
        const nodeId = `res-${row.key}-${row.target || row.value}`.toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
        if (!flowNodes.some((n) => n.id === nodeId)) {
          const isService = /service|worker|api|rpc/i.test(row.key);
          flowNodes.push({
            id: nodeId,
            kind: isService ? "service" : "resource",
            title: row.target || row.value,
            subtitle: `${row.key}${row.target ? ` · ${row.value}` : ""}`
          });
        }
      }
    }
  }

  const dashboardUrl =
    cards.find((c) => c.url)?.url ||
    PROVIDER_DASHBOARDS[cleanConn] ||
    PROVIDER_DASHBOARDS[baseKey] ||
    null;

  return {
    connector: cleanConn,
    connectorName: displayName,
    tool: String(tool || ""),
    dashboardUrl,
    totalEntities: extractEntities(payload).length,
    sharedSummary: sharedItems.length ? {
      count: sharedItems.length,
      label: `${sharedItems.length} shared ${sharedItems.length === 1 ? "resource" : "resources"}`,
      items: sharedItems
    } : null,
    cards,
    flowNodes: flowNodes.slice(0, 14)
  };
}
