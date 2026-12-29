import { useEffect, useMemo, useState } from "react";
import {
  Activity, BookOpen, CheckCircle2, ChevronDown, ChevronUp, ExternalLink,
  FileText, KeyRound, MessageSquare, Play, Plug, Plus, RefreshCw,
  Search, ShieldAlert, Sparkles, Trash2, Unplug, Wrench, X, Zap
} from "lucide-react";
import { api } from "../lib/api";
import type { ToastFn } from "../lib/types";
import { ConnectorLogo } from "../components/ConnectorLogo";

interface Props {
  toast: ToastFn;
  onRunInChat?: (prompt: string) => void;
  refreshSignal?: number;
}

type InspectorTab = "tools" | "resources" | "prompts" | "health";

const CATEGORIES = [
  { id: "all", label: "All Apps" },
  { id: "connected", label: "Connected" },
  { id: "featured", label: "Featured" },
  { id: "dev", label: "Dev & Cloud" },
  { id: "productivity", label: "Productivity" },
  { id: "design", label: "Design" },
  { id: "communication", label: "Communication" },
  { id: "crm", label: "CRM & Billing" },
  { id: "search", label: "Search & AI" },
  { id: "automation", label: "Automation" }
];

const BUILTIN_SHORT: Record<string, string> = {
  cloudflare: "Cloudflare",
  vercel: "Vercel",
  netlify: "Netlify",
  atlassian: "Atlassian",
  microsoft: "Microsoft",
  googleDeveloperKnowledge: "Google Dev Docs",
  googleDrive: "Google Drive",
  googleCalendar: "Google Calendar",
  gmail: "Gmail",
  github: "GitHub",
  notion: "Notion",
  linear: "Linear",
  asana: "Asana",
  figma: "Figma",
  canva: "Canva",
  monday: "monday.com",
  hubspot: "HubSpot",
  intercom: "Intercom",
  stripe: "Stripe",
  slack: "Slack",
  dropbox: "Dropbox",
  zapier: "Zapier",
  airtable: "Airtable",
  supabase: "Supabase",
  sentry: "Sentry",
  youcom: "You.com",
  tinyfish: "TinyFish",
  tinyfishApi: "TinyFish API",
  twitter: "X (Twitter)",
  zoom: "Zoom",
  salesforce: "Salesforce",
  telegram: "Telegram"
};

function cleanName(c: any): string {
  const id = String(c?.id || "");
  return c?.shortName || BUILTIN_SHORT[id] || String(c?.name || id).replace(/\s*(API\s*)?MCP$/i, "").trim();
}

function resolveRisk(t: any): "read" | "write" | "destructive" {
  if (t?.risk === "read" || t?.risk === "write" || t?.risk === "destructive") return t.risk;
  if (t?.annotations?.destructiveHint === true) return "destructive";
  if (t?.annotations?.readOnlyHint === true) return "read";
  const name = String(t?.name || "").toLowerCase();
  if (/(delete|remove|drop|destroy|purge|revoke|terminate|wipe|erase|reset|refund)/.test(name)) return "destructive";
  if (/(^|_)(list|get|fetch|read|search|find|query|status|ping|whoami|me|info|check|health|history)/.test(name)) return "read";
  return "write";
}

function RiskBadge({ risk }: { risk: "read" | "write" | "destructive" }) {
  const label = risk === "read" ? "Read-only" : risk === "destructive" ? "Destructive" : "Write";
  return <span className={`nx-risk-badge ${risk}`}>{label}</span>;
}

function SkeletonCards({ count = 6 }: { count?: number }) {
  return (
    <div className="nx-apps-grid" aria-busy="true" aria-label="Loading apps">
      {Array.from({ length: count }).map((_, i) => (
        <div className="nx-skeleton-card" key={i}>
          <div className="nx-row-nowrap" style={{ gap: 10 }}>
            <div className="nx-skeleton" style={{ width: 40, height: 40, borderRadius: 11, flexShrink: 0 }} />
            <div className="nx-col" style={{ gap: 6, flex: 1 }}>
              <div className="nx-skeleton" style={{ width: "52%", height: 14 }} />
              <div className="nx-skeleton" style={{ width: "86%", height: 11 }} />
            </div>
          </div>
          <div className="nx-row-nowrap" style={{ gap: 8, marginTop: 4 }}>
            <div className="nx-skeleton" style={{ width: 78, height: 28, borderRadius: 8 }} />
            <div className="nx-skeleton" style={{ width: 64, height: 28, borderRadius: 8 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function ToolSchemaForm({
  tool,
  running,
  onExecute,
}: {
  tool: any;
  running: boolean;
  onExecute: (args: Record<string, any>) => void;
}) {
  const props: Record<string, any> = tool?.inputSchema?.properties || {};
  const required: string[] = Array.isArray(tool?.inputSchema?.required) ? tool.inputSchema.required : [];
  const propKeys = Object.keys(props);
  const [useRaw, setUseRaw] = useState(propKeys.length === 0);
  const [values, setValues] = useState<Record<string, any>>({});
  const [rawJson, setRawJson] = useState("{}");
  const [jsonErr, setJsonErr] = useState("");

  const handleRun = () => {
    setJsonErr("");
    if (useRaw) {
      try {
        const parsed = rawJson.trim() ? JSON.parse(rawJson) : {};
        onExecute(parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {});
      } catch {
        setJsonErr("Enter valid JSON object arguments.");
      }
      return;
    }
    const built: Record<string, any> = {};
    for (const key of propKeys) {
      const schema = props[key] || {};
      const val = values[key];
      if (val === undefined || val === "") continue;
      if (schema.type === "number" || schema.type === "integer") {
        const num = Number(val);
        if (!Number.isNaN(num)) built[key] = num;
      } else if (schema.type === "boolean") {
        built[key] = Boolean(val);
      } else if (schema.type === "object" || schema.type === "array") {
        try { built[key] = JSON.parse(String(val)); } catch { built[key] = val; }
      } else {
        built[key] = val;
      }
    }
    onExecute(built);
  };

  const risk = resolveRisk(tool);

  return (
    <div className="nx-schema-form">
      <div className="nx-row-nowrap" style={{ justifyContent: "space-between", gap: 8 }}>
        <span className="nx-muted" style={{ fontSize: 11.5, fontWeight: 560 }}>
          {propKeys.length ? `Parameters (${propKeys.length})` : "Arguments (JSON)"}
        </span>
        {propKeys.length > 0 && (
          <button className="nx-chip" type="button" onClick={() => setUseRaw((v) => !v)}>
            {useRaw ? "Form view" : "JSON view"}
          </button>
        )}
      </div>

      {useRaw ? (
        <textarea
          className="nx-input nx-schema-json"
          rows={3}
          value={rawJson}
          onChange={(e) => setRawJson(e.target.value)}
          placeholder='{"key": "value"}'
        />
      ) : (
        <div className="nx-schema-fields">
          {propKeys.map((key) => {
            const schema = props[key] || {};
            const isReq = required.includes(key);
            const hasEnum = Array.isArray(schema.enum) && schema.enum.length > 0;
            return (
              <label className="nx-schema-field" key={key}>
                <span className="nx-schema-label">
                  <code>{key}</code>
                  {isReq && <span className="nx-req-dot" title="Required">*</span>}
                  {schema.type && <span className="nx-schema-type">{Array.isArray(schema.type) ? schema.type.join("|") : schema.type}</span>}
                </span>
                {schema.description && <span className="nx-schema-hint">{String(schema.description).slice(0, 120)}</span>}
                {hasEnum ? (
                  <select
                    className="nx-input"
                    value={values[key] ?? ""}
                    onChange={(e) => setValues((p) => ({ ...p, [key]: e.target.value }))}
                  >
                    <option value="">Select…</option>
                    {schema.enum.map((opt: any) => (
                      <option key={String(opt)} value={String(opt)}>{String(opt)}</option>
                    ))}
                  </select>
                ) : schema.type === "boolean" ? (
                  <label className="nx-row-nowrap" style={{ gap: 8, fontSize: 12.5 }}>
                    <input
                      type="checkbox"
                      checked={Boolean(values[key])}
                      onChange={(e) => setValues((p) => ({ ...p, [key]: e.target.checked }))}
                    />
                    <span>{values[key] ? "true" : "false"}</span>
                  </label>
                ) : schema.type === "object" || schema.type === "array" ? (
                  <textarea
                    className="nx-input nx-schema-json"
                    rows={2}
                    placeholder={schema.type === "array" ? '["item"]' : '{"key": "val"}'}
                    value={values[key] ?? ""}
                    onChange={(e) => setValues((p) => ({ ...p, [key]: e.target.value }))}
                  />
                ) : (
                  <input
                    className="nx-input"
                    type={schema.type === "number" || schema.type === "integer" ? "number" : "text"}
                    placeholder={schema.default !== undefined ? String(schema.default) : (isReq ? "Required" : "Optional")}
                    value={values[key] ?? ""}
                    onChange={(e) => setValues((p) => ({ ...p, [key]: e.target.value }))}
                  />
                )}
              </label>
            );
          })}
        </div>
      )}

      {jsonErr && <div className="nx-auth-app-err">{jsonErr}</div>}

      <div className="nx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
        <button
          className={`nx-btn sm${risk === "destructive" ? " danger" : " primary"}`}
          type="button"
          disabled={running}
          onClick={handleRun}
        >
          <Play size={12} /> {running ? "Running…" : risk === "destructive" ? "Run (Destructive)" : "Run Tool"}
        </button>
      </div>
    </div>
  );
}

function NormalizedToolOutput({ result }: { result: any }) {
  if (!result) return null;
  if (result.loading) return <div className="nx-skeleton" style={{ height: 48, borderRadius: 10 }} />;
  const norm = result.normalized;
  const isErr = Boolean(result.isError || result.success === false || result.error);
  const text = norm?.text || (result.error ? String(result.error) : "");
  const images = Array.isArray(norm?.images) ? norm.images : [];
  const links = Array.isArray(norm?.resourceLinks) ? norm.resourceLinks : [];

  return (
    <div className={`nx-col`} style={{ gap: 8 }}>
      <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
        <span className={`nx-status-tag ${isErr ? "warn" : "ok"}`}>{isErr ? "Error" : "200 OK"}</span>
        {typeof result.latencyMs === "number" && <span className="nx-status-tag subtle">{result.latencyMs}ms</span>}
        {result.protocolVersion && <span className="nx-status-tag subtle">MCP {result.protocolVersion}</span>}
        {result.transport && <span className="nx-status-tag subtle">{result.transport === "session-fallback" ? "Session" : "Stateless"}</span>}
      </div>

      {images.length > 0 && (
        <div className="nx-row" style={{ gap: 8, flexWrap: "wrap" }}>
          {images.map((img: any, i: number) => {
            const src = img.url || (img.data ? `data:${img.mimeType || "image/png"};base64,${img.data}` : null);
            return src ? <img key={i} src={src} alt="MCP output" style={{ maxWidth: 220, borderRadius: 10, border: "1px solid var(--border)" }} /> : null;
          })}
        </div>
      )}

      {links.length > 0 && (
        <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
          {links.map((lk: any, i: number) => (
            <a key={i} href={lk.uri} target="_blank" rel="noopener noreferrer" className="nx-chip" style={{ textDecoration: "none" }}>
              <ExternalLink size={11} /> {lk.name || lk.uri}
            </a>
          ))}
        </div>
      )}

      {text ? (
        <pre className="nx-pre" style={{ maxHeight: 200 }}>{text.slice(0, 8000)}</pre>
      ) : (
        <pre className="nx-pre" style={{ maxHeight: 200 }}>{JSON.stringify(result.data || result, null, 2).slice(0, 8000)}</pre>
      )}
    </div>
  );
}

export function ConnectView({ toast, onRunInChat, refreshSignal = 0 }: Props) {
  const [tab, setTab] = useState<"mcp" | "plugins" | "custom" | "telegram">("mcp");
  const [mcpList, setMcpList] = useState<any[]>([]);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpFilter, setMcpFilter] = useState("");
  const [category, setCategory] = useState("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [plugins, setPlugins] = useState<any[]>([]);
  const [pluginsLoading, setPluginsLoading] = useState(false);
  const [customs, setCustoms] = useState<any[]>([]);
  const [customLoading, setCustomLoading] = useState(false);

  // Full 4-tab MCP Inspector modal
  const [toolsModal, setToolsModal] = useState<{ connector: string; name: string; isCustom?: boolean; data: any; loading: boolean } | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("tools");
  const [toolSearch, setToolSearch] = useState("");
  const [expandedTool, setExpandedTool] = useState<string | null>(null);
  const [toolCallResult, setToolCallResult] = useState<{ tool: string; result: any } | null>(null);
  const [runningTool, setRunningTool] = useState<string | null>(null);

  // Resources, Prompts, Health state inside Inspector
  const [resourcesState, setResourcesState] = useState<{ loading: boolean; loaded: boolean; items: any[]; error?: string; preview?: { uri: string; text: string } | null }>({ loading: false, loaded: false, items: [] });
  const [promptsState, setPromptsState] = useState<{ loading: boolean; loaded: boolean; items: any[]; error?: string; argsMap: Record<string, Record<string, string>>; preview?: { name: string; data: any } | null }>({ loading: false, loaded: false, items: [], argsMap: {} });
  const [healthState, setHealthState] = useState<{ loading: boolean; data: any | null }>({ loading: false, data: null });

  // Custom MCP add form
  const [cName, setCName] = useState("");
  const [cUrl, setCUrl] = useState("");
  const [cAuthType, setCAuthType] = useState<"auto" | "bearer" | "api_key" | "header" | "none">("auto");
  const [cAuthHeader, setCAuthHeader] = useState("X-API-Key");
  const [cAuthVal, setCAuthVal] = useState("");
  const [addingCustom, setAddingCustom] = useState(false);

  // Custom MCP edit-credentials modal
  const [credEdit, setCredEdit] = useState<{ id: string; name: string } | null>(null);
  // Friendly OAuth setup guidance modal (replaces raw oauth_start_failed toasts)
  const [setupModal, setSetupModal] = useState<{ name: string; reason: string; hint?: string } | null>(null);
  const [credType, setCredType] = useState<"bearer" | "api_key" | "header">("bearer");
  const [credHeader, setCredHeader] = useState("X-API-Key");
  const [credVal, setCredVal] = useState("");

  // Telegram
  const [tgOut, setTgOut] = useState("");
  const [tgHandle, setTgHandle] = useState("");
  const [tgQuiet, setTgQuiet] = useState(true);
  const [tgPhone, setTgPhone] = useState("");
  const [tgOtp, setTgOtp] = useState("");
  const [tgOtpSent, setTgOtpSent] = useState(false);
  const [tgBusy, setTgBusy] = useState(false);

  const loadMcp = async () => {
    setMcpLoading(true);
    const d = await api({ action: "mcp_connectors" });
    setMcpLoading(false);
    if (d && d.success === false && !d.connectors) {
      toast(d.error || "Failed to load connectors", "err");
      return;
    }
    setMcpList(d.connectors || d.items || []);
  };

  const loadPlugins = async () => {
    setPluginsLoading(true);
    const d = await api({ action: "integration_status" });
    setPluginsLoading(false);
    if (d && d.success === false && !d.integrations && !d.availableApps) {
      toast(d.error || "Failed to load plugins", "err");
      return;
    }
    const connectedMap = new Map<string, any>();
    const rawInt = d.integrations || d.providers || d.status || [];
    if (Array.isArray(rawInt)) {
      for (const item of rawInt) {
        const key = String(item?.id || item?.app || item?.provider || "").trim();
        if (key) connectedMap.set(key, { ...item, id: key, connected: item.connected !== false });
      }
    } else if (rawInt && typeof rawInt === "object") {
      for (const [k, v] of Object.entries(rawInt)) {
        connectedMap.set(k, { id: k, ...(typeof v === "object" && v ? v : { connected: !!v }) });
      }
    }
    if (d.connected_apps && typeof d.connected_apps === "object") {
      for (const [k, v] of Object.entries(d.connected_apps)) {
        if (v) connectedMap.set(k, { id: k, ...(typeof v === "object" ? v : {}), connected: true });
      }
    }
    const available: string[] = Array.isArray(d.availableApps) ? d.availableApps : [];
    const allIds = [...new Set([...connectedMap.keys(), ...available])];
    const merged = allIds
      .map((id) => connectedMap.get(id) || { id, name: BUILTIN_SHORT[id] || id, connected: false })
      .sort((a, b) => Number(Boolean(b.connected)) - Number(Boolean(a.connected)) || String(a.id).localeCompare(String(b.id)));
    setPlugins(merged);
  };

  const loadCustoms = async () => {
    setCustomLoading(true);
    try {
      const d = await api({ action: "mcp_custom_list" });
      if (d && d.success === false) {
        toast(d.error || "Failed to load custom MCPs", "err");
        return;
      }
      setCustoms(d?.servers || d?.connectors || d?.items || []);
    } catch {
      setCustoms([]);
    } finally {
      setCustomLoading(false);
    }
  };

  useEffect(() => {
    void loadMcp();
    void loadCustoms();
    void loadPlugins();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSignal]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (toolsModal) setToolsModal(null);
      else if (credEdit) setCredEdit(null);
      else if (setupModal) setSetupModal(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toolsModal, credEdit, setupModal]);

  const startMcpOAuth = async (c: any) => {
    const id = c.id || c.name;
    const nm = cleanName(c);
    if (c.configured === false || c.providerApprovedOnly) {
      setSetupModal({
        name: nm,
        reason: c.providerApprovedOnly
          ? `${nm} requires partner OAuth approval before one-click authorization can start.`
          : `${nm} requires OAuth client credentials on the server before one-click authorization can start.`,
        hint: `You can connect ${nm} right now via the Custom MCP tab using a Personal Access Token / Bearer token or self-hosted MCP endpoint.`
      });
      return;
    }
    setBusyId(id);
    const d = await api({ action: "mcp_oauth_start", connector: id });
    setBusyId(null);
    const url = d.authorize_url || d.url || d.location;
    if (url) {
      toast(`Redirecting to ${nm}…`, "ok");
      window.location.href = url;
    } else {
      const rawErr = String(d?.error || d?.code || d?.message || "").trim();
      const friendly = /oauth_start_failed|not_configured|client_id|unregistered|partner/i.test(rawErr)
        ? `${nm} requires OAuth app registration or partner approval before one-click authorization can start.`
        : (rawErr || `One-click OAuth is not available for ${nm} yet.`);
      setSetupModal({
        name: nm,
        reason: friendly,
        hint: `You can connect ${nm} right now via the Custom MCP tab using a Personal Access Token / Bearer token or self-hosted MCP endpoint.`
      });
    }
  };

  const disconnectMcp = async (c: any) => {
    const id = c.id || c.name;
    setBusyId(id);
    const d = await api({ action: "mcp_disconnect", connector: id });
    setBusyId(null);
    if (d?.success !== false) {
      toast(`Disconnected ${cleanName(c)}`, "ok");
      void loadMcp();
    } else {
      toast(d?.error || "Disconnect failed", "err");
    }
  };

  const openToolsModal = async (connector: string, name: string, isCustom = false, refresh = false) => {
    setToolCallResult(null);
    setExpandedTool(null);
    setToolSearch("");
    setInspectorTab("tools");
    setResourcesState({ loading: false, loaded: false, items: [], preview: null });
    setPromptsState({ loading: false, loaded: false, items: [], argsMap: {}, preview: null });
    setHealthState({ loading: false, data: null });
    setToolsModal({ connector, name, isCustom, data: null, loading: true });
    const d = await api({
      action: isCustom ? "mcp_custom_tools_list" : "mcp_tools_list",
      connector,
      id: connector,
      ...(refresh ? { refresh: true } : {})
    });
    setToolsModal({ connector, name, isCustom, data: d, loading: false });
    if (d?.oauth_required) toast(`Connect ${name} first to inspect live capabilities`, "info");
  };

  const loadInspectorResources = async (modal = toolsModal) => {
    if (!modal) return;
    setResourcesState((p) => ({ ...p, loading: true, error: undefined }));
    const d = await api({
      action: modal.isCustom ? "mcp_custom_resources_list" : "mcp_resources_list",
      connector: modal.connector,
      id: modal.connector,
      isCustom: Boolean(modal.isCustom)
    });
    setResourcesState({
      loading: false,
      loaded: true,
      items: Array.isArray(d?.resources) ? d.resources : [],
      error: d?.success === false ? (d.error || "Server does not expose resources") : undefined,
      preview: null
    });
  };

  const readResource = async (uri: string) => {
    if (!toolsModal) return;
    setResourcesState((p) => ({ ...p, preview: { uri, text: "Reading resource…" } }));
    const d = await api({
      action: toolsModal.isCustom ? "mcp_custom_resources_read" : "mcp_resources_read",
      connector: toolsModal.connector,
      id: toolsModal.connector,
      isCustom: Boolean(toolsModal.isCustom),
      uri
    });
    const first = Array.isArray(d?.contents) ? d.contents[0] : null;
    const text = first?.text || (d?.error ? `Error: ${d.error}` : JSON.stringify(d?.contents || d, null, 2));
    setResourcesState((p) => ({ ...p, preview: { uri, text: String(text).slice(0, 12000) } }));
  };

  const loadInspectorPrompts = async (modal = toolsModal) => {
    if (!modal) return;
    setPromptsState((p) => ({ ...p, loading: true, error: undefined }));
    const d = await api({
      action: modal.isCustom ? "mcp_custom_prompts_list" : "mcp_prompts_list",
      connector: modal.connector,
      id: modal.connector,
      isCustom: Boolean(modal.isCustom)
    });
    setPromptsState((p) => ({
      ...p,
      loading: false,
      loaded: true,
      items: Array.isArray(d?.prompts) ? d.prompts : [],
      error: d?.success === false ? (d.error || "Server does not expose prompts") : undefined,
      preview: null
    }));
  };

  const runHealthPing = async (modal = toolsModal) => {
    if (!modal) return;
    setHealthState({ loading: true, data: null });
    const d = await api({
      action: modal.isCustom ? "mcp_custom_health" : "mcp_server_health",
      connector: modal.connector,
      id: modal.connector,
      isCustom: Boolean(modal.isCustom)
    });
    setHealthState({ loading: false, data: d });
  };

  const switchInspectorTab = (next: InspectorTab) => {
    setInspectorTab(next);
    if (next === "resources" && !resourcesState.loaded && !resourcesState.loading) void loadInspectorResources();
    if (next === "prompts" && !promptsState.loaded && !promptsState.loading) void loadInspectorPrompts();
    if (next === "health" && !healthState.data && !healthState.loading) void runHealthPing();
  };

  const runToolTest = async (toolName: string, args: Record<string, any> = {}) => {
    if (!toolsModal) return;
    setRunningTool(toolName);
    setToolCallResult({ tool: toolName, result: { loading: true } });
    const d = await api({
      action: toolsModal.isCustom ? "mcp_custom_tools_call" : "mcp_tools_call",
      connector: toolsModal.connector,
      id: toolsModal.connector,
      name: toolName,
      arguments: args
    });
    setRunningTool(null);
    setToolCallResult({ tool: toolName, result: d });
  };

  const connectPlugin = async (id: string) => {
    const d = await api({ action: "integration_connect", provider: id, app: id });
    const url = d.authUrl || d.authorize_url || d.url;
    if (url) {
      window.location.href = url;
    } else {
      toast(d.error || d.message || `${id} unavailable`, "err");
    }
  };

  const addCustomServer = async () => {
    if (!cName.trim() || !cUrl.trim()) return toast("Name and HTTPS URL required", "err");
    let auth: Record<string, string> | undefined;
    if (cAuthType === "bearer" && cAuthVal.trim()) auth = { type: "bearer", token: cAuthVal.trim() };
    else if (cAuthType === "api_key" && cAuthVal.trim()) auth = { type: "api_key", headerName: cAuthHeader.trim() || "X-API-Key", apiKey: cAuthVal.trim() };
    else if (cAuthType === "header" && cAuthHeader.trim() && cAuthVal.trim()) auth = { type: "header", headerName: cAuthHeader.trim(), value: cAuthVal.trim() };
    else if (cAuthType === "none") auth = { type: "none" };

    setAddingCustom(true);
    const d = await api({
      action: "mcp_custom_add",
      name: cName.trim(),
      url: cUrl.trim(),
      mcpUrl: cUrl.trim(),
      ...(auth ? { auth } : {})
    });
    setAddingCustom(false);
    if (d?.success !== false) {
      toast(d.message || "Custom MCP added!", "ok");
      setCName("");
      setCUrl("");
      setCAuthVal("");
      setCAuthType("auto");
      void loadCustoms();
    } else {
      toast(d?.error || d?.data?.error || "Failed to add custom MCP", "err");
    }
  };

  const saveCredEdit = async () => {
    if (!credEdit || !credVal.trim()) return toast("Enter token or API key", "err");
    const auth = credType === "bearer"
      ? { type: "bearer", token: credVal.trim() }
      : credType === "api_key"
        ? { type: "api_key", headerName: credHeader.trim() || "X-API-Key", apiKey: credVal.trim() }
        : { type: "header", headerName: credHeader.trim(), value: credVal.trim() };
    const d = await api({ action: "mcp_custom_credentials", id: credEdit.id, auth });
    if (d?.success !== false) {
      toast(`Saved credentials for ${credEdit.name}`, "ok");
      setCredEdit(null);
      setCredVal("");
      void loadCustoms();
    } else {
      toast(d?.error || "Failed to save credentials", "err");
    }
  };

  // Organize connectors cleanly in the directory (non-MCP OAuth plugins stay under OAuth Plugins tab)
  const { visibleConnectors, connectedApps, pluginOnlyCount } = useMemo(() => {
    const q = mcpFilter.trim().toLowerCase();
    const remoteOrReal = mcpList.filter((c) => !c.usePlugin);
    const pluginOnly = mcpList.filter((c) => c.usePlugin);
    const conn = remoteOrReal.filter((c) => c.connected);
    const showActiveSection = category === "all" && !q && conn.length > 0;
    const filtered = remoteOrReal
      .filter((c) => {
        if (category === "connected") return Boolean(c.connected);
        if (category === "featured") return Boolean(c.featured);
        if (category !== "all") return c.category === category;
        if (showActiveSection && c.connected) return false;
        return true;
      })
      .filter((c) => !q || `${c.id} ${cleanName(c)} ${c.description || ""} ${c.category || ""}`.toLowerCase().includes(q))
      .sort((a, b) => {
        if (Boolean(a.connected) !== Boolean(b.connected)) return a.connected ? -1 : 1;
        if (Boolean(a.authReady) !== Boolean(b.authReady)) return a.authReady ? -1 : 1;
        if (Boolean(a.featured) !== Boolean(b.featured)) return a.featured ? -1 : 1;
        return cleanName(a).localeCompare(cleanName(b));
      });
    return { visibleConnectors: filtered, connectedApps: conn, pluginOnlyCount: pluginOnly.length };
  }, [mcpList, mcpFilter, category]);

  const toolsList: any[] = useMemo(() => {
    if (!toolsModal?.data) return [];
    const d = toolsModal.data;
    const raw = Array.isArray(d.tools) ? d.tools : Array.isArray(d.result?.tools) ? d.result.tools : [];
    const q = toolSearch.trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((t: any) => `${t.name || ""} ${t.description || ""} ${resolveRisk(t)}`.toLowerCase().includes(q));
  }, [toolsModal, toolSearch]);

  return (
    <div className="nx-page">
      <div className="nx-page-inner">
        <div className="nx-page-header" style={{ alignItems: "flex-start" }}>
          <div>
            <div className="nx-row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <h1 className="nx-page-title">Apps &amp; Connectors</h1>
              <span className="nx-proto-pill">MCP 2026-07-28</span>
            </div>
            <p className="nx-page-desc">Connect stateless Streamable HTTP MCP servers, OAuth 2.1 apps with CIMD discovery, or custom endpoints live in chat.</p>
          </div>
          <div className="nx-row-nowrap" style={{ gap: 8 }}>
            <span className={`nx-conn-pill${connectedApps.length + customs.filter((c) => c.connected).length > 0 ? " on" : ""}`}>
              <span className="nx-conn-dot" />
              {connectedApps.length + customs.filter((c) => c.connected).length} Connected
            </span>
            <button className="nx-icon-btn" title="Refresh status" onClick={() => { void loadMcp(); void loadCustoms(); }}>
              <RefreshCw size={15} className={mcpLoading || customLoading ? "nx-spin" : ""} />
            </button>
          </div>
        </div>

        <div className="nx-subtabs">
          <button className={`nx-subtab${tab === "mcp" ? " active" : ""}`} onClick={() => { setTab("mcp"); void loadMcp(); }}>
            Directory ({mcpList.filter((c) => !c.usePlugin).length || 33})
          </button>
          <button className={`nx-subtab${tab === "custom" ? " active" : ""}`} onClick={() => { setTab("custom"); void loadCustoms(); }}>
            Custom MCP ({customs.length})
          </button>
          <button className={`nx-subtab${tab === "plugins" ? " active" : ""}`} onClick={() => { setTab("plugins"); void loadPlugins(); }}>
            OAuth Plugins{plugins.length ? ` (${plugins.length})` : ""}
          </button>
          <button className={`nx-subtab${tab === "telegram" ? " active" : ""}`} onClick={() => setTab("telegram")}>
            Telegram Bot
          </button>
        </div>

        {tab === "mcp" && (
          <div className="nx-col" style={{ gap: 16 }}>
            <div className="nx-col" style={{ gap: 10 }}>
              <div className="nx-row-nowrap" style={{ position: "relative" }}>
                <Search size={15} style={{ position: "absolute", left: 13, color: "var(--text-muted)", pointerEvents: "none" }} />
                <input
                  className="nx-input"
                  style={{ width: "100%", paddingLeft: 38, height: 42, borderRadius: 12 }}
                  placeholder="Search apps (Netlify, GitHub, Slack, Notion, Cloudflare…)"
                  value={mcpFilter}
                  onChange={(e) => setMcpFilter(e.target.value)}
                />
              </div>
              <div className="nx-cat-rail">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    className={`nx-cat-pill${category === cat.id ? " active" : ""}`}
                    onClick={() => setCategory(cat.id)}
                  >
                    {cat.label}
                    {cat.id === "connected" && connectedApps.length > 0 && (
                      <span className="nx-cat-count">{connectedApps.length}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>

            {category === "all" && !mcpFilter.trim() && connectedApps.length > 0 && (
              <div className="nx-col" style={{ gap: 10 }}>
                <div className="nx-nav-label" style={{ padding: 0 }}>Active Connections</div>
                <div className="nx-apps-grid">
                  {connectedApps.map((c) => {
                    const name = cleanName(c);
                    return (
                      <div className="nx-app-card connected" key={`active-${c.id}`}>
                        <div className="nx-app-card-head">
                          <ConnectorLogo id={c.id} name={name} size={40} />
                          <div className="nx-app-card-meta">
                            <div className="nx-app-card-title">{name}</div>
                            <div className="nx-app-card-desc">{c.description || "Ready for live actions in chat"}</div>
                          </div>
                          <span className="nx-status-tag ok">
                            <CheckCircle2 size={11} /> {c.connectionSource === "api_key" ? "API Ready" : "Connected"}
                          </span>
                        </div>
                        <div className="nx-app-card-foot">
                          <button className="nx-btn sm" onClick={() => void openToolsModal(c.id, name, false)}>
                            <Wrench size={12} /> Inspect
                          </button>
                          {onRunInChat && (
                            <button className="nx-btn sm" onClick={() => onRunInChat(`Tum kya kya kar sakte ho ${name} mcp se?`)}>
                              <MessageSquare size={12} /> Use in Chat
                            </button>
                          )}
                          {c.connectionSource === "oauth" && (
                            <button className="nx-btn sm danger" disabled={busyId === c.id} onClick={() => void disconnectMcp(c)}>
                              <Unplug size={12} /> Disconnect
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {mcpLoading && !mcpList.length ? (
              <SkeletonCards count={9} />
            ) : visibleConnectors.length === 0 ? (
              <div className="nx-empty">
                {category === "connected"
                  ? "No apps connected yet. Switch to All Apps and click Connect on Netlify, GitHub, Cloudflare, or Notion."
                  : "No apps match your filter."}
              </div>
            ) : (
              <div className="nx-apps-grid">
                {visibleConnectors.map((c) => {
                  const id = c.id || c.name;
                  const name = cleanName(c);
                  const isApprovedOnly = Boolean(c.providerApprovedOnly);
                  const isBridge = c.auth === "bridge";
                  const isConnected = Boolean(c.connected);
                  const needsSecret = !isApprovedOnly && !isBridge && c.configured === false;
                  return (
                    <div className={`nx-app-card${isConnected ? " connected" : ""}${isApprovedOnly ? " muted" : ""}`} key={id}>
                      <div className="nx-app-card-head">
                        <ConnectorLogo id={id} name={name} size={40} />
                        <div className="nx-app-card-meta">
                          <div className="nx-app-card-title">{name}</div>
                          <div className="nx-app-card-desc">{c.description || c.note || "Connect to use in chat"}</div>
                        </div>
                        {isConnected ? (
                          <span className="nx-status-tag ok"><span className="nx-conn-dot" /> Live</span>
                        ) : isBridge ? (
                          <span className="nx-status-tag warn">Login Req</span>
                        ) : isApprovedOnly ? (
                          <span className="nx-status-tag subtle">Partner</span>
                        ) : needsSecret ? (
                          <span className="nx-status-tag warn">Setup</span>
                        ) : null}
                      </div>

                      {c.lastError?.message && !isConnected && (
                        <div className="nx-app-card-err">
                          <ShieldAlert size={12} style={{ flexShrink: 0 }} />
                          <span>{c.lastError.message}</span>
                        </div>
                      )}

                      <div className="nx-app-card-foot">
                        {isConnected ? (
                          <>
                            <button className="nx-btn sm" onClick={() => void openToolsModal(id, name, false)}>
                              <Wrench size={12} /> Inspect
                            </button>
                            {onRunInChat && (
                              <button className="nx-btn sm" onClick={() => onRunInChat(`Tum kya kya kar sakte ho ${name} mcp se?`)}>
                                <MessageSquare size={12} /> Chat
                              </button>
                            )}
                            {c.connectionSource === "oauth" && (
                              <button className="nx-btn sm danger" disabled={busyId === id} onClick={() => void disconnectMcp(c)}>
                                Disconnect
                              </button>
                            )}
                          </>
                        ) : isApprovedOnly ? (
                          <button className="nx-btn sm" onClick={() => setTab("plugins")}>
                            Use Plugin Tab
                          </button>
                        ) : isBridge ? (
                          <button className="nx-btn sm" onClick={() => setTab("telegram")}>
                            Configure Bridge
                          </button>
                        ) : (
                          <>
                            <button
                              className="nx-btn sm primary"
                              disabled={busyId === id}
                              onClick={() => void startMcpOAuth(c)}
                            >
                              <ExternalLink size={12} /> {busyId === id ? "Opening…" : "Connect"}
                            </button>
                            <button className="nx-btn sm" onClick={() => void openToolsModal(id, name, false)}>
                              <Wrench size={12} /> Inspect
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === "custom" && (
          <div className="nx-col" style={{ gap: 16 }}>
            <div className="nx-panel" style={{ gap: 10 }}>
              <div className="nx-row-nowrap" style={{ gap: 8 }}>
                <Zap size={15} color="var(--accent)" />
                <strong style={{ fontSize: 14 }}>How Custom MCP Works</strong>
              </div>
              <div className="nx-guide-grid">
                <div className="nx-guide-step">
                  <span className="nx-guide-num">1</span>
                  <div>
                    <div className="nx-guide-title">Paste HTTPS URL</div>
                    <div className="nx-muted" style={{ fontSize: 12 }}>Any Streamable HTTP MCP endpoint (2026-07-28 stateless or 2025-* session servers).</div>
                  </div>
                </div>
                <div className="nx-guide-step">
                  <span className="nx-guide-num">2</span>
                  <div>
                    <div className="nx-guide-title">Choose Auth</div>
                    <div className="nx-muted" style={{ fontSize: 12 }}>Auto-discovers OAuth 2.1 CIMD / DCR with PKCE S256 &amp; RFC 9207 issuer checks.</div>
                  </div>
                </div>
                <div className="nx-guide-step">
                  <span className="nx-guide-num">3</span>
                  <div>
                    <div className="nx-guide-title">Inspect &amp; Execute</div>
                    <div className="nx-muted" style={{ fontSize: 12 }}>Test <strong>Tools</strong>, <strong>Resources</strong>, <strong>Prompts</strong>, and live <strong>Ping Health</strong> in one modal.</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="nx-panel" style={{ gap: 12 }}>
              <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 7, fontSize: 14.5 }}>
                <Plug size={15} color="var(--accent)" /> Add Remote MCP Server
              </h3>
              <div className="nx-grid-2" style={{ gap: 10 }}>
                <input
                  className="nx-input"
                  placeholder="Display name (e.g. DeepWiki / Internal Ops)"
                  value={cName}
                  onChange={(e) => setCName(e.target.value)}
                />
                <input
                  className="nx-input"
                  placeholder="https://your-mcp-server.example.com/mcp"
                  value={cUrl}
                  onChange={(e) => setCUrl(e.target.value)}
                />
              </div>
              <div className="nx-row" style={{ gap: 8, flexWrap: "wrap" }}>
                <select
                  className="nx-input"
                  style={{ minWidth: 245, maxWidth: 320 }}
                  value={cAuthType}
                  onChange={(e) => setCAuthType(e.target.value as any)}
                >
                  <option value="auto">Auto-detect OAuth (CIMD/DCR)</option>
                  <option value="none">No Auth (Public MCP)</option>
                  <option value="bearer">Bearer Token</option>
                  <option value="api_key">API Key (Header)</option>
                  <option value="header">Custom Header</option>
                </select>
                {(cAuthType === "api_key" || cAuthType === "header") && (
                  <input
                    className="nx-input"
                    style={{ maxWidth: 180 }}
                    placeholder="Header (e.g. X-API-Key)"
                    value={cAuthHeader}
                    onChange={(e) => setCAuthHeader(e.target.value)}
                  />
                )}
                {(cAuthType === "bearer" || cAuthType === "api_key" || cAuthType === "header") && (
                  <input
                    className="nx-input"
                    type="password"
                    style={{ flex: 1, minWidth: 180 }}
                    placeholder={cAuthType === "bearer" ? "Paste Bearer token…" : "Paste secret value…"}
                    value={cAuthVal}
                    onChange={(e) => setCAuthVal(e.target.value)}
                  />
                )}
                <button className="nx-btn primary" disabled={addingCustom} onClick={() => void addCustomServer()}>
                  <Plus size={14} /> {addingCustom ? "Discovering…" : "Add Server"}
                </button>
              </div>
            </div>

            {customLoading && !customs.length ? (
              <SkeletonCards count={3} />
            ) : customs.length === 0 ? (
              <div className="nx-empty">
                No custom MCP servers added yet. Try a public HTTPS MCP server (like <code>https://mcp.deepwiki.com/mcp</code>) with <strong>No Auth</strong> to inspect live tools immediately!
              </div>
            ) : (
              <div className="nx-apps-grid">
                {customs.map((s) => (
                  <div className={`nx-app-card${s.connected ? " connected" : ""}`} key={s.id || s.name}>
                    <div className="nx-app-card-head">
                      <ConnectorLogo id={`custom:${s.id}`} name={s.name} logoUrl={s.logoUrl} mcpUrl={s.url || s.mcpUrl} size={40} />
                      <div className="nx-app-card-meta">
                        <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
                          <div className="nx-app-card-title">{s.name}</div>
                          {s.cimdSupported && <span className="nx-status-tag subtle">CIMD</span>}
                        </div>
                        <div className="nx-app-card-desc" style={{ fontFamily: "var(--font-mono)", fontSize: 11 }}>{s.url || s.mcpUrl}</div>
                      </div>
                      <span className={`nx-status-tag${s.connected ? " ok" : s.authMode === "oauth" ? " warn" : " subtle"}`}>
                        {s.connected
                          ? (s.connectionSource === "oauth" ? "OAuth Live" : "Key Saved")
                          : s.authMode === "oauth" ? "Needs OAuth" : s.authMode === "none" ? "Open" : "Unverified"}
                      </span>
                    </div>

                    {s.lastError?.message && (
                      <div className="nx-app-card-err">
                        <ShieldAlert size={12} style={{ flexShrink: 0 }} />
                        <span>{s.lastError.message}</span>
                      </div>
                    )}

                    <div className="nx-app-card-foot">
                      {s.authMode === "oauth" && s.oauthReady && !s.connected && (
                        <button
                          className="nx-btn sm primary"
                          onClick={async () => {
                            const d = await api({ action: "mcp_custom_oauth_start", id: s.id });
                            if (d?.authorize_url) window.location.href = d.authorize_url;
                            else toast(d?.error || "OAuth start failed", "err");
                          }}
                        >
                          <ExternalLink size={12} /> Connect OAuth
                        </button>
                      )}
                      <button className="nx-btn sm" onClick={() => void openToolsModal(s.id, s.name, true)}>
                        <Wrench size={12} /> Inspect
                      </button>
                      <button className="nx-btn sm" onClick={() => { setCredEdit({ id: s.id, name: s.name }); setCredVal(""); }}>
                        <KeyRound size={12} /> Auth
                      </button>
                      <button
                        className="nx-icon-btn"
                        title="Delete custom MCP"
                        style={{ marginLeft: "auto" }}
                        onClick={async () => {
                          await api({ action: "mcp_custom_delete", id: s.id });
                          toast(`Removed ${s.name}`, "ok");
                          void loadCustoms();
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "plugins" && (
          <div className="nx-panel">
            <div className="nx-row" style={{ justifyContent: "space-between" }}>
              <h3>Direct OAuth Plugins ({plugins.length})</h3>
              <button className="nx-btn sm primary" onClick={() => void loadPlugins()}>
                <RefreshCw size={13} className={pluginsLoading ? "nx-spin" : ""} /> Refresh
              </button>
            </div>
            <p className="nx-muted" style={{ fontSize: 12.5, margin: 0 }}>
              Direct OAuth integrations hosted on NEXUS (for apps like Canva, Discord, Spotify, Gmail, GitHub, and Notion).
            </p>
            {pluginsLoading && !plugins.length ? (
              <SkeletonCards count={6} />
            ) : (
              <div className="nx-apps-grid">
                {plugins.map((p) => (
                  <div className={`nx-app-card${p.connected ? " connected" : ""}`} key={p.id}>
                    <div className="nx-app-card-head">
                      <ConnectorLogo id={p.id} name={p.name || p.id} size={38} />
                      <div className="nx-app-card-meta">
                        <div className="nx-app-card-title" style={{ textTransform: "capitalize" }}>{p.name || p.id}</div>
                        <div className="nx-app-card-desc">Direct OAuth plugin</div>
                      </div>
                      <span className={`nx-status-tag${p.connected ? " ok" : " subtle"}`}>{p.connected ? "Live" : "Off"}</span>
                    </div>
                    <div className="nx-app-card-foot">
                      <button className="nx-btn sm primary" onClick={() => void connectPlugin(p.id)}>
                        {p.connected ? "Reconnect" : "Connect"}
                      </button>
                      {p.connected && (
                        <button className="nx-btn sm danger" onClick={() => api({ action: "integration_disconnect", provider: p.id, app: p.id }).then(() => void loadPlugins())}>
                          Disconnect
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "telegram" && (
          <div className="nx-col" style={{ gap: 14 }}>
            <div className="nx-panel">
              <div className="nx-row-nowrap" style={{ gap: 10 }}>
                <ConnectorLogo id="telegram" name="Telegram" size={38} />
                <div>
                  <h3 style={{ margin: 0 }}>Telegram Personal Login (Phone + OTP)</h3>
                  <div className="nx-muted" style={{ fontSize: 12 }}>
                    Telegram personal messages require your own phone number &amp; OTP verification — NEXUS never connects a personal account globally without your login.
                  </div>
                </div>
              </div>
              <div className="nx-row" style={{ flexWrap: "wrap", gap: 8 }}>
                <input
                  className="nx-input"
                  style={{ flex: "1 1 200px" }}
                  placeholder="Phone with country code (e.g. +919876543210)"
                  value={tgPhone}
                  onChange={(e) => setTgPhone(e.target.value)}
                />
                <button
                  className="nx-btn sm primary"
                  disabled={tgBusy || !tgPhone.trim()}
                  onClick={async () => {
                    setTgBusy(true);
                    const d = await api({ action: "execute_plugin", app: "telegram", pluginAction: "init", params: { phone: tgPhone.trim() } });
                    setTgBusy(false);
                    setTgOut(JSON.stringify(d, null, 2));
                    if (d?.success !== false) {
                      setTgOtpSent(true);
                      toast("OTP requested — check your Telegram app", "ok");
                    } else {
                      toast(d?.error || "Could not send Telegram OTP (check bridge URL/keys)", "err");
                    }
                  }}
                >
                  {tgBusy && !tgOtpSent ? "Sending…" : tgOtpSent ? "Resend OTP" : "Send OTP"}
                </button>
              </div>
              {tgOtpSent && (
                <div className="nx-row" style={{ flexWrap: "wrap", gap: 8 }}>
                  <input
                    className="nx-input"
                    style={{ flex: "1 1 160px" }}
                    placeholder="Enter Telegram OTP code"
                    value={tgOtp}
                    onChange={(e) => setTgOtp(e.target.value)}
                  />
                  <button
                    className="nx-btn sm primary"
                    disabled={tgBusy || !tgOtp.trim()}
                    onClick={async () => {
                      setTgBusy(true);
                      const d = await api({ action: "execute_plugin", app: "telegram", pluginAction: "verify", params: { phone: tgPhone.trim(), otp: tgOtp.trim() } });
                      setTgBusy(false);
                      setTgOut(JSON.stringify(d, null, 2));
                      if (d?.success !== false && d?.sessionString) {
                        toast("Telegram account linked successfully", "ok");
                        setTgOtp("");
                        setTgOtpSent(false);
                        void loadMcp();
                      } else {
                        toast(d?.error || "OTP verification failed", "err");
                      }
                    }}
                  >
                    Verify &amp; Link
                  </button>
                </div>
              )}
            </div>

            <div className="nx-panel">
              <div className="nx-row-nowrap" style={{ gap: 10 }}>
                <ConnectorLogo id="telegram" name="Telegram" size={32} />
                <div>
                  <h3 style={{ margin: 0, fontSize: 14.5 }}>Smart @Bot Bridge Config (Optional)</h3>
                  <div className="nx-muted" style={{ fontSize: 12 }}>Configure your own Telegram bot handle for reminders &amp; group quiet mode.</div>
                </div>
              </div>
              <div className="nx-row" style={{ flexWrap: "wrap", gap: 8 }}>
                <input className="nx-input" style={{ flex: "1 1 200px" }} placeholder="Bot handle (e.g. nexus_ai_bot)" value={tgHandle} onChange={(e) => setTgHandle(e.target.value)} />
                <button className={`nx-chip${tgQuiet ? " active" : ""}`} onClick={() => setTgQuiet((q) => !q)}>
                  Quiet Group Mode {tgQuiet ? "ON" : "OFF"}
                </button>
                <button className="nx-btn primary sm" onClick={async () => {
                  const d = await api({ action: "telegram_bot_config", botHandle: tgHandle.trim(), quietMode: tgQuiet });
                  setTgOut(JSON.stringify(d, null, 2));
                  toast(d?.success !== false ? "Telegram config saved" : d?.error || "Save failed", d?.success !== false ? "ok" : "err");
                }}>Save Config</button>
                <button className="nx-btn sm" onClick={() => api({ action: "telegram_bot_status" }).then((d) => setTgOut(JSON.stringify(d, null, 2)))}>Check Status</button>
              </div>
              {tgOut && <pre className="nx-pre">{tgOut}</pre>}
            </div>
          </div>
        )}
      </div>

      {/* 4-Tab S-Tier MCP Inspector Modal (Tools / Resources / Prompts / Health) */}
      {toolsModal && (
        <div className="nx-modal-bg" onClick={() => setToolsModal(null)}>
          <div className="nx-modal nx-mcp-inspector" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="MCP Inspector">
            <div className="nx-row-nowrap" style={{ justifyContent: "space-between", padding: "14px 16px", borderBottom: "1px solid var(--border)" }}>
              <div className="nx-row-nowrap" style={{ gap: 10, minWidth: 0 }}>
                <ConnectorLogo id={toolsModal.isCustom ? `custom:${toolsModal.connector}` : toolsModal.connector} name={toolsModal.name} size={36} />
                <div style={{ minWidth: 0 }}>
                  <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
                    <span style={{ fontWeight: 650, fontSize: 15 }}>{toolsModal.name}</span>
                    {toolsModal.data?.protocolVersion && (
                      <span className="nx-proto-pill">MCP {toolsModal.data.protocolVersion}</span>
                    )}
                    {toolsModal.data?.transport && (
                      <span className="nx-status-tag subtle">
                        {toolsModal.data.transport === "session-fallback" ? "Session 2025" : "Stateless 2026"}
                      </span>
                    )}
                  </div>
                  <div className="nx-muted" style={{ fontSize: 12 }}>
                    {toolsModal.loading
                      ? "Inspecting live MCP endpoint…"
                      : toolsModal.data?.oauth_required
                        ? "OAuth authorization needed"
                        : `${toolsList.length} tool${toolsList.length === 1 ? "" : "s"}${typeof toolsModal.data?.latencyMs === "number" ? ` · ${toolsModal.data.latencyMs}ms` : ""}${toolsModal.data?.cacheStatus ? ` · Cache ${toolsModal.data.cacheStatus}` : ""}`}
                  </div>
                </div>
              </div>
              <div className="nx-row-nowrap" style={{ gap: 6 }}>
                <button
                  className="nx-icon-btn"
                  title="Force refresh schema"
                  onClick={() => void openToolsModal(toolsModal.connector, toolsModal.name, Boolean(toolsModal.isCustom), true)}
                >
                  <RefreshCw size={15} className={toolsModal.loading ? "nx-spin" : ""} />
                </button>
                <button className="nx-icon-btn" onClick={() => setToolsModal(null)}><X size={16} /></button>
              </div>
            </div>

            <div className="nx-mcp-tabs">
              <button className={`nx-mcp-tab${inspectorTab === "tools" ? " active" : ""}`} onClick={() => switchInspectorTab("tools")}>
                <Wrench size={13} /> Tools {toolsModal.data?.tools?.length ? `(${toolsModal.data.tools.length})` : ""}
              </button>
              <button className={`nx-mcp-tab${inspectorTab === "resources" ? " active" : ""}`} onClick={() => switchInspectorTab("resources")}>
                <FileText size={13} /> Resources {resourcesState.loaded ? `(${resourcesState.items.length})` : ""}
              </button>
              <button className={`nx-mcp-tab${inspectorTab === "prompts" ? " active" : ""}`} onClick={() => switchInspectorTab("prompts")}>
                <BookOpen size={13} /> Prompts {promptsState.loaded ? `(${promptsState.items.length})` : ""}
              </button>
              <button className={`nx-mcp-tab${inspectorTab === "health" ? " active" : ""}`} onClick={() => switchInspectorTab("health")}>
                <Activity size={13} /> Health
              </button>
            </div>

            <div className="nx-modal-list" style={{ padding: 14, gap: 10, display: "flex", flexDirection: "column" }}>
              {inspectorTab === "tools" && (
                toolsModal.loading ? (
                  <div className="nx-col" style={{ gap: 8 }}>
                    {[0, 1, 2].map((i) => <div key={i} className="nx-skeleton" style={{ height: 64, borderRadius: 12 }} />)}
                  </div>
                ) : toolsModal.data?.oauth_required ? (
                  <div className="nx-auth-app-card">
                    <div className="nx-auth-app-title">Authorize {toolsModal.name} to inspect tools</div>
                    <div className="nx-auth-app-sub">Once authorized, you&apos;ll return automatically and all live tools, resources, and prompts will unlock here and in chat.</div>
                    {toolsModal.data.authorize_url && (
                      <a href={toolsModal.data.authorize_url} className="nx-btn primary sm" style={{ alignSelf: "flex-start", textDecoration: "none" }}>
                        <ExternalLink size={13} /> Connect {toolsModal.name}
                      </a>
                    )}
                  </div>
                ) : (toolsModal.data?.tools?.length || 0) > 0 ? (
                  <>
                    <div className="nx-row-nowrap" style={{ position: "relative" }}>
                      <Search size={14} style={{ position: "absolute", left: 11, color: "var(--text-muted)", pointerEvents: "none" }} />
                      <input
                        className="nx-input"
                        style={{ width: "100%", paddingLeft: 32, height: 36, fontSize: 12.8 }}
                        placeholder="Filter tools by name, description, or risk (read / write / destructive)…"
                        value={toolSearch}
                        onChange={(e) => setToolSearch(e.target.value)}
                      />
                    </div>

                    {toolCallResult && (
                      <div className="nx-item-card" style={{ gap: 8 }}>
                        <div className="nx-row-nowrap" style={{ justifyContent: "space-between" }}>
                          <strong style={{ fontSize: 12.5 }}>Output · <code>{toolCallResult.tool}</code></strong>
                          <button className="nx-chip" onClick={() => setToolCallResult(null)}>Clear</button>
                        </div>
                        <NormalizedToolOutput result={toolCallResult.result} />
                      </div>
                    )}

                    {toolsList.map((t: any, idx: number) => {
                      const risk = resolveRisk(t);
                      const propCount = Object.keys(t.inputSchema?.properties || {}).length;
                      const reqParams = Array.isArray(t.inputSchema?.required) ? t.inputSchema.required : [];
                      const isOpen = expandedTool === t.name;
                      return (
                        <div className={`nx-tool-row column${isOpen ? " open" : ""}`} key={t.name || idx}>
                          <div className="nx-row-nowrap" style={{ width: "100%", gap: 10, alignItems: "flex-start" }}>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
                                <code className="nx-tool-name">{t.name}</code>
                                <RiskBadge risk={risk} />
                                {reqParams.length > 0 && (
                                  <span className="nx-status-tag subtle">{reqParams.length} required</span>
                                )}
                              </div>
                              {t.description && (
                                <div
                                  className="nx-muted"
                                  style={{
                                    fontSize: 12.1,
                                    marginTop: 4,
                                    lineHeight: 1.45,
                                    display: "-webkit-box",
                                    WebkitLineClamp: isOpen ? "unset" : 3,
                                    WebkitBoxOrient: "vertical",
                                    overflow: "hidden"
                                  }}
                                >
                                  {String(t.description)}
                                </div>
                              )}
                            </div>
                            <div className="nx-row-nowrap" style={{ gap: 6, flexShrink: 0 }}>
                              <button
                                className="nx-btn sm"
                                onClick={() => setExpandedTool(isOpen ? null : t.name)}
                                title={propCount ? "Configure arguments & run" : "Run tool"}
                              >
                                {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />} {isOpen ? "Hide" : "Try"}
                              </button>
                              {onRunInChat && (
                                <button
                                  className="nx-btn sm primary"
                                  onClick={() => {
                                    setToolsModal(null);
                                    onRunInChat(`Use ${toolsModal.name} tool "${t.name}"`);
                                  }}
                                >
                                  Chat
                                </button>
                              )}
                            </div>
                          </div>
                          {isOpen && (
                            <ToolSchemaForm
                              tool={t}
                              running={runningTool === t.name}
                              onExecute={(args) => void runToolTest(t.name, args)}
                            />
                          )}
                        </div>
                      );
                    })}
                    {toolsList.length === 0 && (
                      <div className="nx-empty" style={{ padding: 18 }}>No tools match &ldquo;{toolSearch}&rdquo;.</div>
                    )}
                  </>
                ) : (
                  <div className="nx-col" style={{ gap: 8 }}>
                    <div className="nx-auth-app-err">
                      {toolsModal.data?.error || "Could not list tools from this MCP endpoint."}
                    </div>
                    <details>
                      <summary className="nx-muted" style={{ fontSize: 12, cursor: "pointer" }}>View raw response</summary>
                      <pre className="nx-pre" style={{ marginTop: 8 }}>{JSON.stringify(toolsModal.data, null, 2)}</pre>
                    </details>
                  </div>
                )
              )}

              {inspectorTab === "resources" && (
                resourcesState.loading ? (
                  <div className="nx-col" style={{ gap: 8 }}>
                    {[0, 1].map((i) => <div key={i} className="nx-skeleton" style={{ height: 52, borderRadius: 11 }} />)}
                  </div>
                ) : resourcesState.preview ? (
                  <div className="nx-col" style={{ gap: 8 }}>
                    <div className="nx-row-nowrap" style={{ justifyContent: "space-between", gap: 6 }}>
                      <code className="nx-tool-name" style={{ fontSize: 11.5 }}>{resourcesState.preview.uri}</code>
                      <div className="nx-row-nowrap" style={{ gap: 5 }}>
                        {onRunInChat && (
                          <button
                            className="nx-chip active"
                            onClick={() => {
                              const uri = resourcesState.preview!.uri;
                              const snippet = resourcesState.preview!.text.slice(0, 1200);
                              setToolsModal(null);
                              onRunInChat(`Analyze this ${toolsModal.name} resource (${uri}):\n\n\`\`\`\n${snippet}\n\`\`\``);
                            }}
                          >
                            <Sparkles size={11} /> Use in Chat
                          </button>
                        )}
                        <button className="nx-chip" onClick={() => setResourcesState((p) => ({ ...p, preview: null }))}>Back</button>
                      </div>
                    </div>
                    <pre className="nx-pre" style={{ maxHeight: 280 }}>{resourcesState.preview.text}</pre>
                  </div>
                ) : resourcesState.items.length > 0 ? (
                  resourcesState.items.map((r: any, idx: number) => (
                    <div className="nx-tool-row" key={r.uri || idx}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{r.name || r.uri}</div>
                        <div className="nx-muted" style={{ fontFamily: "var(--font-mono)", fontSize: 11, wordBreak: "break-all" }}>{r.uri}</div>
                        {r.description && <div className="nx-muted" style={{ fontSize: 12, marginTop: 2 }}>{r.description}</div>}
                      </div>
                      <button className="nx-btn sm primary" onClick={() => void readResource(r.uri)}>Read</button>
                    </div>
                  ))
                ) : (
                  <div className="nx-empty" style={{ padding: 20 }}>
                    {resourcesState.error || "This MCP server exposes no browseable resources."}
                  </div>
                )
              )}

              {inspectorTab === "prompts" && (
                promptsState.loading ? (
                  <div className="nx-col" style={{ gap: 8 }}>
                    {[0, 1].map((i) => <div key={i} className="nx-skeleton" style={{ height: 56, borderRadius: 11 }} />)}
                  </div>
                ) : promptsState.items.length > 0 ? (
                  promptsState.items.map((p: any, idx: number) => {
                    const pArgs = Array.isArray(p.arguments) ? p.arguments : [];
                    const vals = promptsState.argsMap[p.name] || {};
                    return (
                      <div className="nx-tool-row column" key={p.name || idx}>
                        <div className="nx-row-nowrap" style={{ width: "100%", justifyContent: "space-between", gap: 8 }}>
                          <div style={{ minWidth: 0 }}>
                            <code className="nx-tool-name">{p.name}</code>
                            {p.description && <div className="nx-muted" style={{ fontSize: 12, marginTop: 3 }}>{p.description}</div>}
                          </div>
                          {onRunInChat && (
                            <button
                              className="nx-btn sm primary"
                              onClick={() => {
                                const argSummary = Object.entries(vals).filter(([, v]) => v).map(([k, v]) => `${k}="${v}"`).join(", ");
                                setToolsModal(null);
                                onRunInChat(`Run ${toolsModal.name} prompt "${p.name}"${argSummary ? ` with ${argSummary}` : ""}`);
                              }}
                            >
                              <Sparkles size={12} /> Use in Chat
                            </button>
                          )}
                        </div>
                        {pArgs.length > 0 && (
                          <div className="nx-schema-fields" style={{ marginTop: 6 }}>
                            {pArgs.map((arg: any) => (
                              <input
                                key={arg.name}
                                className="nx-input"
                                placeholder={`${arg.name}${arg.required ? " *" : ""}${arg.description ? ` — ${arg.description}` : ""}`}
                                value={vals[arg.name] || ""}
                                onChange={(e) => setPromptsState((prev) => ({
                                  ...prev,
                                  argsMap: {
                                    ...prev.argsMap,
                                    [p.name]: { ...(prev.argsMap[p.name] || {}), [arg.name]: e.target.value }
                                  }
                                }))}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <div className="nx-empty" style={{ padding: 20 }}>
                    {promptsState.error || "This MCP server exposes no reusable prompts."}
                  </div>
                )
              )}

              {inspectorTab === "health" && (
                healthState.loading ? (
                  <div className="nx-skeleton" style={{ height: 120, borderRadius: 12 }} />
                ) : healthState.data ? (
                  <div className="nx-col" style={{ gap: 10 }}>
                    <div className="nx-health-grid">
                      <div className="nx-health-tile">
                        <span className="nx-muted" style={{ fontSize: 11 }}>Status</span>
                        <strong style={{ color: healthState.data.healthy ? "var(--ok)" : "var(--err)" }}>
                          {healthState.data.healthy ? "Healthy" : "Unreachable"}
                        </strong>
                      </div>
                      <div className="nx-health-tile">
                        <span className="nx-muted" style={{ fontSize: 11 }}>Latency</span>
                        <strong>{typeof healthState.data.latencyMs === "number" ? `${healthState.data.latencyMs}ms` : "—"}</strong>
                      </div>
                      <div className="nx-health-tile">
                        <span className="nx-muted" style={{ fontSize: 11 }}>Protocol</span>
                        <strong>{healthState.data.protocolVersion || "2026-07-28"}</strong>
                      </div>
                      <div className="nx-health-tile">
                        <span className="nx-muted" style={{ fontSize: 11 }}>Transport</span>
                        <strong>{healthState.data.transport === "session-fallback" ? "Session 2025" : "Stateless"}</strong>
                      </div>
                    </div>
                    {healthState.data.tokenStatus && (
                      <div className="nx-item-card" style={{ gap: 4 }}>
                        <strong style={{ fontSize: 12.5 }}>OAuth Token Status</strong>
                        <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
                          <span className={`nx-status-tag ${healthState.data.tokenStatus.hasOAuthToken ? "ok" : "subtle"}`}>
                            Access Token: {healthState.data.tokenStatus.hasOAuthToken ? "Stored" : "None"}
                          </span>
                          <span className={`nx-status-tag ${healthState.data.tokenStatus.hasRefreshToken ? "ok" : "subtle"}`}>
                            Refresh Token: {healthState.data.tokenStatus.hasRefreshToken ? "Active" : "None"}
                          </span>
                          {healthState.data.tokenStatus.expiresAt && (
                            <span className="nx-status-tag subtle">
                              Exp: {new Date(Number(healthState.data.tokenStatus.expiresAt)).toLocaleString()}
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                    {healthState.data.error && (
                      <div className="nx-auth-app-err">{healthState.data.error}</div>
                    )}
                    <div className="nx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
                      <button className="nx-btn sm" onClick={() => void runHealthPing()}>
                        <RefreshCw size={12} /> Ping Again
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="nx-empty" style={{ padding: 20 }}>Run a live ping to check server health.</div>
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* Custom MCP Update Credentials Modal */}
      {credEdit && (
        <div className="nx-modal-bg" onClick={() => setCredEdit(null)}>
          <div className="nx-modal" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Update custom MCP auth">
            <div className="nx-row-nowrap" style={{ justifyContent: "space-between", padding: "14px 16px", borderBottom: "1px solid var(--border)" }}>
              <strong>Update Auth · {credEdit.name}</strong>
              <button className="nx-icon-btn" onClick={() => setCredEdit(null)}><X size={16} /></button>
            </div>
            <div className="nx-col" style={{ padding: 16, gap: 10 }}>
              <select className="nx-input" value={credType} onChange={(e) => setCredType(e.target.value as any)}>
                <option value="bearer">Bearer Token</option>
                <option value="api_key">API Key (Header)</option>
                <option value="header">Custom Header</option>
              </select>
              {credType !== "bearer" && (
                <input className="nx-input" placeholder="Header name (e.g. X-API-Key)" value={credHeader} onChange={(e) => setCredHeader(e.target.value)} />
              )}
              <input className="nx-input" type="password" placeholder="Paste secret token / API key…" value={credVal} onChange={(e) => setCredVal(e.target.value)} />
              <div className="nx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
                <button className="nx-btn sm" onClick={() => setCredEdit(null)}>Cancel</button>
                <button className="nx-btn sm primary" onClick={() => void saveCredEdit()}>Save Credentials</button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Friendly OAuth Setup Guidance Modal */}
      {setupModal && (
        <div className="nx-modal-bg" onClick={() => setSetupModal(null)}>
          <div className="nx-modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`Setup ${setupModal.name}`}>
            <div className="nx-row-nowrap" style={{ justifyContent: "space-between", padding: "14px 16px", borderBottom: "1px solid var(--border)" }}>
              <strong>Connect {setupModal.name}</strong>
              <button className="nx-icon-btn" onClick={() => setSetupModal(null)}><X size={16} /></button>
            </div>
            <div className="nx-col" style={{ padding: 16, gap: 12 }}>
              <div style={{ fontSize: 13.5, lineHeight: 1.5 }}>{setupModal.reason}</div>
              {setupModal.hint && (
                <div className="nx-muted" style={{ fontSize: 12.5, lineHeight: 1.5, background: "var(--bg-elev)", border: "1px solid var(--border)", borderRadius: 10, padding: "10px 12px" }}>
                  {setupModal.hint}
                </div>
              )}
              <div className="nx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
                <button className="nx-btn sm" onClick={() => setSetupModal(null)}>Close</button>
                <button className="nx-btn sm primary" onClick={() => { setSetupModal(null); setTab("custom"); }}>
                  Open Custom MCP
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
