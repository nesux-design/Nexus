/**
 * NEXUS Universal Connector Visual Engine
 * - Generates sleek, organized per-entity architecture & resource cards + interactive
 *   flow maps for ANY built-in OR custom MCP connector (never hardcoded to one provider).
 * - Only emits a visual payload when the tool returned rich structured data AND
 *   the user's intent benefits from a visual overview/map/cards.
 * - Never fabricates fields and always masks secret values: every card, row, dot, and
 *   node comes strictly from live JSON returned by the connected MCP tool.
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

const VISUAL_INTENT_RE = /\b(list|show|dekho|dekhna|dikhao|overview|map|diagram|architecture|arch|bindings?|variables?|vars?|env|secrets?|routes?|domains?|triggers?|crons?|logs?|traces?|structure|graph|flow|inspect|details?|status|deployed|deployments?|config|settings?|schema|workers?|repos?|sites?|projects?|databases?|tables?|issues?|pages?|services?|endpoints?|summary|saare|sare|all|kitne|kitni|full|info|batao)\b/i;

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

function isSensitiveKey(key) {
  return /secret|token|password|api[_-]?key|private[_-]?key|auth[_-]?key|cookie|credential|session[_-]?string/i.test(String(key || ""));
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
  "sites", "projects", "deployments", "databases", "d1_databases", "kv_namespaces",
  "r2_buckets", "vectorize_indexes", "pages_projects", "tables", "issues", "tasks",
  "pages", "zones", "domains", "records", "endpoints", "workflows", "nodes",
  "channels", "designs", "files", "buckets", "namespaces", "entries", "data"
];

function extractEntities(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) {
    // Handle [{ account, workers: [...] }] wrapper returned by multi-account MCP calls
    const flattened = [];
    let foundNested = false;
    for (const entry of payload) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      for (const key of ARRAY_KEYS) {
        if (Array.isArray(entry[key]) && entry[key].some((x) => x && typeof x === "object")) {
          foundNested = true;
          for (const child of entry[key]) {
            if (child && typeof child === "object" && !Array.isArray(child)) {
              flattened.push(entry.account && !child.account ? { ...child, account: entry.account } : child);
            }
          }
          break;
        }
      }
    }
    if (foundNested && flattened.length) return flattened;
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
    if (SKIP_KEYS.has(k) || isSensitiveKey(k)) continue;
    if (Array.isArray(v) && v.length && v.every((x) => x && typeof x === "object" && !Array.isArray(x))) {
      return v;
    }
  }
  // Single rich entity object
  const keys = Object.keys(payload).filter((k) => !SKIP_KEYS.has(k) && !isSensitiveKey(k));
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

function prettyBindingType(rawType) {
  const t = String(rawType || "").toLowerCase().trim();
  const MAP = {
    service: "Service",
    worker: "Service",
    ai: "AI",
    d1: "D1",
    d1_database: "D1",
    kv: "KV",
    kv_namespace: "KV",
    r2: "R2",
    r2_bucket: "R2",
    durable_object_namespace: "DO",
    durable_object: "DO",
    do: "DO",
    vectorize: "Vectorize",
    queue: "Queue",
    hyperdrive: "Hyperdrive",
    analytics_engine: "Analytics",
    browser: "Browser",
    plain_text: "Var",
    json: "JSON",
    var: "Var",
    env: "Var",
    secret: "Secret",
    secret_text: "Secret",
    mtls_certificate: "mTLS",
    rate_limit: "RateLimit",
    workflow: "Workflow"
  };
  return MAP[t] || humanizeKey(rawType || "Detail").slice(0, 14);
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
  const candidates = [obj.html_url, obj.url, obj.ssl_url, obj.admin_url, obj.deploy_url, obj.link, obj.permalink, obj.permalink_url, obj.webUrl, obj.dashboard_url];
  for (const c of candidates) {
    const safe = safeHttpsUrl(c);
    if (safe) return safe;
  }
  if (Array.isArray(obj.domains) && obj.domains.length) {
    const first = typeof obj.domains[0] === "string" ? obj.domains[0] : (obj.domains[0]?.hostname || obj.domains[0]?.pattern);
    if (first) return safeHttpsUrl(String(first).startsWith("http") ? first : `https://${first}`);
  }
  return null;
}

function extractDomains(obj) {
  const out = [];
  const push = (v, on = true) => {
    const s = String(v || "").replace(/^https?:\/\//i, "").replace(/\/$/, "").trim();
    if (s && !out.some((x) => x.label === s)) out.push({ label: s.slice(0, 76), state: on ? "on" : "off" });
  };
  if (Array.isArray(obj.domains)) obj.domains.forEach((d) => push(typeof d === "string" ? d : d?.hostname || d?.pattern || d?.domain, d?.enabled !== false));
  if (Array.isArray(obj.routes)) obj.routes.forEach((r) => push(typeof r === "string" ? r : r?.pattern || r?.hostname || r?.route, r?.enabled !== false));
  for (const k of ["url", "custom_domain", "default_domain", "hostname", "domain", "ssl_url", "homepage"]) {
    if (typeof obj[k] === "string" && obj[k].trim()) {
      const cleaned = obj[k].replace(/^https?:\/\//i, "").replace(/\/$/, "");
      if (cleaned && cleaned.includes(".")) push(cleaned, true);
    }
  }
  return out.slice(0, 8);
}

function extractTriggers(obj) {
  const out = [];
  const t = obj.triggers ?? obj.crons ?? obj.schedules ?? obj.events ?? obj.hooks ?? obj.webhooks;
  if (Array.isArray(t)) {
    for (const item of t.slice(0, 6)) {
      if (typeof item === "string") out.push({ key: "Cron", value: item });
      else if (item && typeof item === "object") {
        out.push({
          key: humanizeKey(item.type || item.kind || "Trigger").slice(0, 14),
          value: formatCompactVal(item.cron || item.schedule || item.event || item.target || item.name || item.pattern || item.value)
        });
      }
    }
  } else if (t && typeof t === "object") {
    for (const [k, v] of Object.entries(t).slice(0, 6)) {
      const val = formatCompactVal(v);
      if (val) out.push({ key: humanizeKey(k).slice(0, 14), value: val });
    }
  }
  if (!out.length && typeof obj.default_branch === "string") {
    out.push({ key: "Branch", value: obj.default_branch });
  }
  return out.filter((r) => r.value);
}

function extractBindings(obj) {
  const out = [];
  const raw = obj.bindings ?? obj.dependencies ?? obj.relations ?? obj.services ?? obj.links ?? obj.resources ?? obj.columns;
  if (Array.isArray(raw)) {
    for (const b of raw.slice(0, 16)) {
      if (!b || typeof b !== "object") continue;
      const bTypeRaw = String(b.type || b.kind || b.category || "Binding");
      const bTypeLow = bTypeRaw.toLowerCase();
      const bName = String(b.name || b.binding || b.key || "").trim();
      const isInfraBinding = /^(service|worker|ai|d1|d1_database|kv|kv_namespace|r2|r2_bucket|durable_object_namespace|durable_object|do|vectorize|queue|hyperdrive|analytics_engine|browser|workflow|rate_limit|mtls_certificate)$/.test(bTypeLow);
      const isSecret = /secret/i.test(bTypeLow) || (!isInfraBinding && isSensitiveKey(bName));
      // Skip raw secret values completely; for explicit secret_text bindings show name only!
      if (isSecret && !/secret/i.test(bTypeLow)) continue;
      const typeLabel = prettyBindingType(bTypeRaw);
      let target = isSecret
        ? "Encrypted"
        : String(
          b.target ||
          b.service ||
          b.database_name ||
          b.bucket_name ||
          b.index_name ||
          b.class_name ||
          b.queue_name ||
          b.namespace_name ||
          b.namespace_id ||
          b.database_id ||
          (bTypeLow === "ai" ? "Workers AI" : "") ||
          b.text ||
          b.value ||
          ""
        ).trim();
      if (target && !isInfraBinding && isSensitiveKey(target)) target = "Encrypted";
      if (bName || target) {
        out.push({
          key: typeLabel,
          value: bName || target,
          target: target && target !== bName ? target.slice(0, 46) : (bTypeRaw === "ai" ? "Workers AI" : (bTypeRaw === "kv_namespace" ? bName : "")),
          ...(isSecret ? { isSecret: true } : {})
        });
      }
    }
  } else if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw).slice(0, 10)) {
      if (isSensitiveKey(k)) {
        out.push({ key: "Secret", value: k, target: "Encrypted", isSecret: true });
        continue;
      }
      const val = formatCompactVal(v);
      if (val) out.push({ key: humanizeKey(k).slice(0, 14), value: k, target: val.slice(0, 46) });
    }
  }
  // Safe non-secret env_vars / vars object support (e.g. { ENVIRONMENT: "production" })
  const envObj = obj.env_vars || obj.vars || (obj.env && !Array.isArray(obj.env) ? obj.env : null);
  if (envObj && typeof envObj === "object") {
    for (const [k, v] of Object.entries(envObj).slice(0, 10)) {
      if (out.some((r) => r.value === k)) continue;
      if (isSensitiveKey(k)) {
        out.push({ key: "Secret", value: k, target: "Encrypted", isSecret: true });
      } else {
        const val = formatCompactVal(v);
        if (val) out.push({ key: "Var", value: k, target: val.slice(0, 42) });
      }
    }
  }
  // Explicit secret names list (names only!)
  if (Array.isArray(obj.secrets)) {
    for (const s of obj.secrets.slice(0, 8)) {
      const sName = typeof s === "string" ? s : String(s?.name || "").trim();
      if (!sName || out.some((r) => r.value === sName)) continue;
      out.push({ key: "Secret", value: sName, target: "Encrypted", isSecret: true });
    }
  }
  return out.slice(0, 14);
}

function extractMetaDots(obj) {
  const dots = [];
  const pairs = [
    ["Logs", obj.observability?.logs?.enabled ?? obj.logs_enabled ?? obj.logs],
    ["Traces", obj.observability?.traces?.enabled ?? obj.traces_enabled ?? obj.traces],
    ["Status", obj.status ?? obj.state ?? obj.phase ?? obj.health],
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
    if (SKIP_KEYS.has(k) || alreadyUsedKeys.has(k)) continue;
    if (isSensitiveKey(k)) continue;
    if (v === null || v === undefined || v === "") continue;
    if (typeof v === "object" && !Array.isArray(v)) continue;
    const val = formatCompactVal(v);
    if (!val) continue;
    rows.push({ key: humanizeKey(k).slice(0, 16), value: val });
    if (rows.length >= 8) break;
  }
  return rows;
}

function detectSharedKeys(cards) {
  const countMap = new Map();
  for (const card of cards) {
    const seen = new Set();
    for (const sec of card.sections || []) {
      if (sec.id !== "bindings" && sec.id !== "details") continue;
      for (const row of sec.rows || []) {
        if (row.isSecret) continue;
        const label = String(row.target || row.value || "").trim();
        if (!label || label.length < 2 || /^(on|off|true|false|encrypted|workers ai|\d+)$/i.test(label)) continue;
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
  const allEntities = extractEntities(payload);
  const entities = allEntities.slice(0, 8);
  if (!entities.length) return null;

  const cleanConn = String(connector || "").trim();
  const baseKey = cleanConn.replace(/^custom\//i, "").toLowerCase();
  const displayName = String(connectorName || humanizeKey(baseKey || "Connector")).trim();

  const cards = entities.map((obj, idx) => {
    const title = detectEntityTitle(obj, idx);
    const url = detectEntityUrl(obj);
    const deployedRaw = obj.deployed_on || obj.modified_on || obj.updated_at || obj.updatedAt || obj.deployed_at || obj.created_at || obj.createdAt || null;
    const deployedStr = deployedRaw && !Number.isNaN(Date.parse(String(deployedRaw)))
      ? new Date(String(deployedRaw)).toLocaleDateString("en-US", { month: "short", day: "numeric" })
      : null;
    const shortSha = typeof obj.deployment_sha === "string"
      ? obj.deployment_sha.slice(0, 8)
      : (typeof obj.etag === "string" ? obj.etag.slice(0, 8) : (typeof obj.sha === "string" ? obj.sha.slice(0, 7) : (typeof obj.version === "string" ? obj.version.slice(0, 12) : null)));
    const subtitle = [
      deployedStr && shortSha ? `Deployed ${shortSha} · ${deployedStr}` : "",
      !shortSha && deployedStr ? `Updated ${deployedStr}` : "",
      !deployedStr && shortSha ? `v ${shortSha}` : "",
      typeof obj.language === "string" ? obj.language : "",
      typeof obj.runtime === "string" ? obj.runtime : "",
      typeof obj.compatibility_date === "string" && !deployedStr ? `compat ${obj.compatibility_date}` : ""
    ].filter(Boolean).join(" · ") || (tool ? tool.replace(/[_-]+/g, " ") : displayName);

    const domains = extractDomains(obj);
    const triggers = extractTriggers(obj);
    const bindings = extractBindings(obj);
    const used = new Set([
      "name", "title", "id", "script_name", "scriptName", "full_name", "fullName",
      "domains", "routes", "triggers", "crons", "schedules", "events", "hooks", "webhooks",
      "bindings", "env", "env_vars", "vars", "secrets", "dependencies", "relations", "services",
      "links", "resources", "html_url", "url", "ssl_url", "admin_url", "deploy_url", "homepage",
      "deployed_on", "deployment_sha", "modified_on", "updated_at", "updatedAt", "created_at",
      "createdAt", "etag", "sha", "language", "runtime", "observability", "default_branch"
    ]);
    const details = extractDetailRows(obj, used);

    const sections = [];
    if (domains.length) sections.push({ id: "domains", label: "Domains & routes", kind: "pills", items: domains });
    if (triggers.length) sections.push({ id: "triggers", label: "Triggers", kind: "kv", rows: triggers });
    if (bindings.length) sections.push({ id: "bindings", label: "Bindings", kind: "binding", rows: bindings });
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

  // Reverse cross-entity caller inference (e.g. Worker nexus-a1 -> nexus-mcp-server adds Trigger "Worker nexus-a1")
  const cardByName = new Map(cards.map((c) => [c.title.toLowerCase(), c]));
  for (const caller of cards) {
    const bSec = caller.sections.find((s) => s.id === "bindings");
    if (!bSec || !Array.isArray(bSec.rows)) continue;
    for (const row of bSec.rows) {
      const targetKey = String(row.target || "").toLowerCase();
      if (!targetKey || targetKey === caller.title.toLowerCase()) continue;
      const targetCard = cardByName.get(targetKey);
      if (!targetCard) continue;
      let tSec = targetCard.sections.find((s) => s.id === "triggers");
      if (!tSec) {
        tSec = { id: "triggers", label: "Triggers", kind: "kv", rows: [] };
        targetCard.sections.push(tSec);
      }
      const callerLabel = /service|worker/i.test(row.key) ? "Worker" : "Caller";
      if (!tSec.rows.some((r) => r.value === caller.title)) {
        tSec.rows.push({ key: callerLabel, value: caller.title });
      }
    }
  }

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
      for (const row of bindingSec.rows.slice(0, 6)) {
        if (row.isSecret) continue;
        const nodeId = `res-${row.key}-${row.target || row.value}`.toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
        if (!flowNodes.some((n) => n.id === nodeId)) {
          const isService = /service|worker|api|rpc/i.test(row.key);
          flowNodes.push({
            id: nodeId,
            kind: isService ? "service" : "resource",
            title: row.target || row.value,
            subtitle: `${row.key}${row.target && row.target !== row.value ? ` · ${row.value}` : ""}`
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
    totalEntities: allEntities.length,
    sharedSummary: sharedItems.length ? {
      count: sharedItems.length,
      label: `${sharedItems.length} shared ${sharedItems.length === 1 ? "resource" : "resources"}`,
      items: sharedItems
    } : null,
    cards,
    flowNodes: flowNodes.slice(0, 16)
  };
}
