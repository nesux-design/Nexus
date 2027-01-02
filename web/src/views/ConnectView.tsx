import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, BookOpen, CheckCircle2, ChevronDown, ChevronRight, ChevronUp, ExternalLink,
  Eye, EyeOff, FileText, Globe, KeyRound, Link2, Lock, MessageSquare, Phone, Play, Plug, Plus,
  RefreshCw, Search, ShieldAlert, ShieldCheck, Sparkles, Tag, Trash2, Unplug, User, Users, Wrench, X, Zap
} from "lucide-react";
import { api, copyText } from "../lib/api";
import { requestConfirm } from "../lib/confirm";
import type { ToastFn } from "../lib/types";
import { ConnectorLogo } from "../components/ConnectorLogo";
import { CustomSelect } from "../components/CustomSelect";
import { SkillsCatalogPanel } from "../components/SkillsCatalogPanel";

interface Props {
  toast: ToastFn;
  onRunInChat?: (prompt: string) => void;
  onOpenSkills?: () => void;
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
  firecrawl: "Firecrawl",
  perplexity: "Perplexity",
  twentyFirst: "21st.dev",
  shadcn: "shadcn/ui",
  higgsfield: "Higgsfield",
  context7: "Context7",
  deepwiki: "DeepWiki",
  exa: "Exa",
  huggingface: "Hugging Face",
  cloudflareDocs: "Cloudflare Docs",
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
                  <CustomSelect
                    value={String(values[key] ?? "")}
                    options={[
                      { value: "", label: "Select…" },
                      ...schema.enum.map((opt: any) => ({ value: String(opt), label: String(opt) }))
                    ]}
                    onChange={(next) => setValues((p) => ({ ...p, [key]: next }))}
                    size="sm"
                    ariaLabel={key}
                  />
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
  const [tab, setTab] = useState<"mcp" | "skills" | "plugins" | "custom" | "telegram">("mcp");
  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const [mcpList, setMcpList] = useState<any[]>([]);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpFilter, setMcpFilter] = useState("");
  const [category, setCategory] = useState("all");
  const [pluginScope, setPluginScope] = useState<"discover" | "installed">("discover");
  const [detailApp, setDetailApp] = useState<any | null>(null);
  const [detailTools, setDetailTools] = useState<any[]>([]);
  const [detailToolsBusy, setDetailToolsBusy] = useState(false);
  const [permSearch, setPermSearch] = useState("");
  const [permOpenRead, setPermOpenRead] = useState(false);
  const [permOpenWrite, setPermOpenWrite] = useState(false);
  const [pluginPerms, setPluginPerms] = useState<Record<string, "allow" | "ask" | "block">>(() => {
    try { return JSON.parse(localStorage.getItem("nx_plugin_perms_v1") || "{}"); } catch { return {}; }
  });
  const setPermMode = (key: string, mode: "allow" | "ask" | "block") => {
    setPluginPerms((prev) => {
      const next = { ...prev, [key]: mode };
      try { localStorage.setItem("nx_plugin_perms_v1", JSON.stringify(next)); } catch {}
      return next;
    });
  };
  const openPluginDetail = async (c: any) => {
    setDetailApp(c);
    setPermSearch("");
    setDetailTools([]);
    setPermOpenRead(false);
    setPermOpenWrite(false);
    const id = c.id || c.name;
    if (c.connected && id) {
      setDetailToolsBusy(true);
      try {
        const res = await api({ action: "mcp_tools_list", connector: id });
        const raw = Array.isArray(res?.tools) ? res.tools : Array.isArray(res?.result?.tools) ? res.result.tools : [];
        setDetailTools(raw);
      } catch {}
      setDetailToolsBusy(false);
    }
  };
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
  const [cAuthType, setCAuthType] = useState<"auto" | "oauth_client" | "bearer" | "api_key" | "header" | "headers" | "none">("auto");
  const [cAuthHeader, setCAuthHeader] = useState("X-API-Key");
  const [cAuthVal, setCAuthVal] = useState("");
  const [cOAuthClientId, setCOAuthClientId] = useState("");
  const [cOAuthClientSecret, setCOAuthClientSecret] = useState("");
  const [cMultiHeaders, setCMultiHeaders] = useState("");
  const [addingCustom, setAddingCustom] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  // Custom MCP edit-credentials modal
  const [credEdit, setCredEdit] = useState<{ id: string; name: string; kind?: "custom" | "builtin" } | null>(null);
  // Friendly OAuth setup guidance modal (replaces raw oauth_start_failed toasts)
  const [setupModal, setSetupModal] = useState<{ id?: string; name: string; reason: string; hint?: string; canUseToken?: boolean; requiredSecrets?: string[]; callbackUrl?: string } | null>(null);
  const [credType, setCredType] = useState<"bearer" | "api_key" | "header" | "headers" | "oauth_client">("bearer");
  const [credHeader, setCredHeader] = useState("X-API-Key");
  const [credVal, setCredVal] = useState("");
  const [credSecret, setCredSecret] = useState("");

  // Telegram
  const [tgOut, setTgOut] = useState("");
  const [tgShowRaw, setTgShowRaw] = useState(false);
  const [tgHandle, setTgHandle] = useState("");
  const [tgQuiet, setTgQuiet] = useState(true);
  const [tgVoice, setTgVoice] = useState(true);
  const [tgFollowUps, setTgFollowUps] = useState(true);
  const [tgBotMeta, setTgBotMeta] = useState<{ pendingFollowUps?: number; webhookSecretConfigured?: boolean; loaded?: boolean }>({});
  const [tgPhone, setTgPhone] = useState("");
  const [tgOtp, setTgOtp] = useState("");
  const [tgPassword, setTgPassword] = useState("");
  const [tgShowPass, setTgShowPass] = useState(false);
  const [tgNeeds2FA, setTgNeeds2FA] = useState(false);
  const [tgOtpSent, setTgOtpSent] = useState(false);
  const [tgShowRelink, setTgShowRelink] = useState(false);
  const [tgBusy, setTgBusy] = useState(false);
  const [tgNotice, setTgNotice] = useState<{ kind: "ok" | "err" | "info"; text: string; actionLabel?: string } | null>(null);
  const [tgProfile, setTgProfile] = useState<{ name?: string; username?: string; phone?: string; id?: string | number } | null>(null);
  const [tgDialogs, setTgDialogs] = useState<Array<{ id: string | number; title: string; type?: string; unreadCount?: number }>>([]);
  const [tgContacts, setTgContacts] = useState<Array<{ id: string | number; title: string; username?: string; type?: string; aliases?: string[] }>>([]);
  const [tgContactsSyncedAt, setTgContactsSyncedAt] = useState<string | null>(null);
  const [tgContactsBusy, setTgContactsBusy] = useState(false);
  const [tgFriendQuery, setTgFriendQuery] = useState("");
  const [tgFriendMatches, setTgFriendMatches] = useState<Array<{ contact: any; confidence: number; reason: string }> | null>(null);
  const [tgAliasEditId, setTgAliasEditId] = useState<string | null>(null);
  const [tgAliasDraft, setTgAliasDraft] = useState("");
  const [tgUninstallOpen, setTgUninstallOpen] = useState(false);
  const [tgUninstalling, setTgUninstalling] = useState(false);
  const tgSubmitRef = useRef(false);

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

  const tgPlugin = useMemo(
    () => plugins.find((p) => String(p?.id || "").toLowerCase() === "telegram") || null,
    [plugins]
  );
  const tgConnected = Boolean(tgPlugin?.connected);

  // Auto-clear any stale OTP error banner once Telegram is confirmed connected
  useEffect(() => {
    if (tgConnected && tgNotice?.kind === "err" && /session not found|call init first/i.test(tgNotice.text)) {
      setTgNotice({ kind: "ok", text: "Telegram account is connected and ready." });
    }
    if (tgConnected) {
      void loadTgContacts();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tgConnected]);

  // Debounced live fuzzy search ("anju" -> "Anuj") via backend engine
  useEffect(() => {
    const q = tgFriendQuery.trim();
    if (!q || !tgConnected) {
      setTgFriendMatches(null);
      return;
    }
    const timer = setTimeout(async () => {
      const d = await api({ action: "telegram_contacts_search", query: q, limit: 12 });
      if (d && d.success !== false && Array.isArray(d.matches)) {
        setTgFriendMatches(d.matches);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [tgFriendQuery, tgConnected]);

  const loadTgContacts = async () => {
    const d = await api({ action: "telegram_contacts_list" });
    if (!d || d.success === false) return;
    setTgContacts(Array.isArray(d.contacts) ? d.contacts : []);
    setTgContactsSyncedAt(d.syncedAt || null);
  };

  const syncTgFriends = async (showToast = true) => {
    if (tgContactsBusy) return;
    setTgContactsBusy(true);
    const d = await api({ action: "telegram_contacts_sync" });
    setTgContactsBusy(false);
    if (d && d.success !== false) {
      setTgContacts(Array.isArray(d.contacts) ? d.contacts : []);
      setTgContactsSyncedAt(d.syncedAt || new Date().toISOString());
      if (showToast) toast(`Synced ${d.count ?? 0} Telegram friends & chats`, "ok");
    } else if (showToast) {
      toast(d?.error || "Could not sync Telegram friends", "err");
    }
  };

  const saveTgAlias = async (contactId: string, alias: string, remove: boolean) => {
    const d = await api({ action: "telegram_contacts_alias", contactId, alias, remove });
    if (d && d.success !== false) {
      setTgContacts(Array.isArray(d.contacts) ? d.contacts : []);
      setTgAliasEditId(null);
      setTgAliasDraft("");
      toast(remove ? `Removed nickname "${alias}"` : `Added nickname "${alias}"`, "ok");
    } else {
      toast(d?.error || "Could not update nickname", "err");
    }
  };

  const cleanTgPhone = (raw: string) => {
    const s = raw.trim();
    const hasPlus = s.startsWith("+");
    const digits = s.replace(/\D+/g, "");
    if (!digits) return s;
    if (hasPlus) return `+${digits}`;
    return digits.length === 10 ? `+91${digits}` : `+${digits}`;
  };

  const loadTgBotStatus = async () => {
    const d = await api({ action: "telegram_bot_status" });
    if (!d || d.success === false) return;
    const cfg = d.config || {};
    if (cfg.botHandle) setTgHandle(String(cfg.botHandle));
    if (typeof cfg.quietInGroups === "boolean") setTgQuiet(cfg.quietInGroups);
    if (typeof cfg.voiceTranscription === "boolean") setTgVoice(cfg.voiceTranscription);
    if (typeof cfg.enableFollowUps === "boolean") setTgFollowUps(cfg.enableFollowUps);
    setTgBotMeta({
      pendingFollowUps: Number(d.pendingFollowUps || 0),
      webhookSecretConfigured: Boolean(d.webhookSecretConfigured),
      loaded: true
    });
  };

  const tgSendOtp = async () => {
    const phone = cleanTgPhone(tgPhone);
    if (!phone || tgSubmitRef.current) return;
    tgSubmitRef.current = true;
    setTgBusy(true);
    setTgNotice(null);
    try {
      const d = await api({ action: "execute_plugin", app: "telegram", pluginAction: "init", params: { phone } });
      setTgOut(JSON.stringify(d, null, 2));
      if (d?.success !== false) {
        setTgPhone(phone);
        setTgOtpSent(true);
        setTgNotice({ kind: "ok", text: "Verification code sent — check your Telegram app messages." });
        toast("OTP requested — check your Telegram app", "ok");
      } else {
        const msg = d?.error || "Could not send Telegram OTP (check bridge URL/secret).";
        setTgNotice({ kind: "err", text: msg });
        toast(msg, "err");
      }
    } finally {
      tgSubmitRef.current = false;
      setTgBusy(false);
    }
  };

  const tgVerifyOtp = async () => {
    const phone = cleanTgPhone(tgPhone);
    const otp = tgOtp.trim();
    if (!phone || !otp || tgSubmitRef.current) return;
    tgSubmitRef.current = true;
    setTgBusy(true);
    setTgNotice(null);
    try {
      const params: Record<string, string> = { phone, otp };
      if (tgPassword.trim()) params.password = tgPassword.trim();
      const d = await api({ action: "execute_plugin", app: "telegram", pluginAction: "verify", params });
      setTgOut(JSON.stringify(d, null, 2));
      if (d?.success !== false && d?.sessionString) {
        setTgOtp("");
        setTgPassword("");
        setTgOtpSent(false);
        setTgNeeds2FA(false);
        setTgShowRelink(false);
        const syncedCount = Number(d?.syncedContacts || 0);
        setTgNotice({
          kind: "ok",
          text: syncedCount
            ? `Telegram linked securely! Auto-synced ${syncedCount} friends & chats.`
            : "Telegram account linked securely to your NEXUS vault."
        });
        toast("Telegram account linked successfully", "ok");
        void loadPlugins();
        void loadMcp();
        void loadTgContacts();
        if (!syncedCount) void syncTgFriends(false);
      } else {
        const errText = String(d?.error || "OTP verification failed");
        const isPasswordNeeded = d?.passwordRequired === true || d?.code === "PASSWORD_REQUIRED" || /2fa|password|SESSION_PASSWORD_NEEDED/i.test(errText);
        const isExpired = !isPasswordNeeded && (d?.code === "OTP_SESSION_EXPIRED" || /pehle telegram_login_start|session not found|call init first/i.test(errText));
        if (isExpired) {
          // Check if an earlier request actually finished linking Telegram (prevents false red error!)
          const st = await api({ action: "integration_status" }).catch(() => null);
          const alreadyLinked = Array.isArray(st?.integrations) && st.integrations.some((row: any) => String(row?.app || row?.provider || "").toLowerCase() === "telegram");
          if (alreadyLinked) {
            setTgOtp("");
            setTgPassword("");
            setTgOtpSent(false);
            setTgNeeds2FA(false);
            setTgShowRelink(false);
            setTgNotice({ kind: "ok", text: "Telegram account is already linked and ready!" });
            toast("Telegram account linked!", "ok");
            void loadPlugins();
            void loadMcp();
            void syncTgFriends(false);
            return;
          }
          setTgNotice({
            kind: "err",
            text: "OTP session expired or bridge restarted. Tap Resend OTP to get a fresh code.",
            actionLabel: "resend_otp"
          });
          toast("OTP session expired — tap Resend OTP", "err");
        } else if (isPasswordNeeded) {
          setTgNeeds2FA(true);
          setTgNotice({ kind: "info", text: "Two-step verification enabled on this account — enter your Telegram 2FA password below and verify again." });
          toast("Enter your Telegram 2FA password", "info");
        } else {
          const waitHint = d?.retryAfterSeconds ? ` (wait ${d.retryAfterSeconds}s)` : "";
          setTgNotice({ kind: "err", text: `${errText}${waitHint}` });
          toast(`${errText}${waitHint}`, "err");
        }
      }
    } finally {
      tgSubmitRef.current = false;
      setTgBusy(false);
    }
  };

  const tgCheckProfile = async () => {
    setTgBusy(true);
    setTgNotice(null);
    const d = await api({ action: "execute_plugin", app: "telegram", pluginAction: "get_me", params: {} });
    setTgBusy(false);
    setTgOut(JSON.stringify(d, null, 2));
    if (d?.success !== false) {
      const me = d?.user || d?.me || d?.data || d;
      const fullName = [me?.firstName || me?.first_name, me?.lastName || me?.last_name].filter(Boolean).join(" ") || me?.name || "";
      setTgProfile({
        name: fullName || "Telegram User",
        username: me?.username ? `@${String(me.username).replace(/^@/, "")}` : undefined,
        phone: me?.phone ? String(me.phone) : undefined,
        id: me?.id
      });
      setTgNotice({ kind: "ok", text: "Live Telegram session verified." });
    } else {
      setTgNotice({ kind: "err", text: d?.error || "Could not verify Telegram profile." });
      toast(d?.error || "Profile check failed", "err");
    }
  };

  const tgLoadDialogs = async () => {
    setTgBusy(true);
    setTgNotice(null);
    const d = await api({ action: "execute_plugin", app: "telegram", pluginAction: "get_chats", params: {} });
    setTgBusy(false);
    setTgOut(JSON.stringify(d, null, 2));
    if (d?.success !== false) {
      const raw = d?.dialogs || d?.chats || d?.items || d?.data || [];
      const list = Array.isArray(raw) ? raw : [];
      setTgDialogs(list.slice(0, 12).map((c: any, idx: number) => ({
        id: c?.id ?? c?.chatId ?? idx,
        title: String(c?.title || c?.name || c?.username || `Chat ${idx + 1}`),
        type: c?.type || (c?.isGroup ? "group" : c?.isChannel ? "channel" : "chat"),
        unreadCount: Number(c?.unreadCount || c?.unread || 0)
      })));
      void loadTgContacts();
      setTgNotice({ kind: "ok", text: list.length ? `Loaded & synced ${list.length} recent chats.` : "Session active — no recent chats returned." });
    } else {
      setTgNotice({ kind: "err", text: d?.error || "Could not load Telegram chats." });
      toast(d?.error || "Failed to load chats", "err");
    }
  };

  const tgDisconnect = async () => {
    setTgUninstalling(true);
    const d = await api({ action: "integration_disconnect", app: "telegram" });
    setTgUninstalling(false);
    setTgOut(JSON.stringify(d, null, 2));
    if (d?.success !== false) {
      setTgUninstallOpen(false);
      setTgProfile(null);
      setTgDialogs([]);
      setTgContacts([]);
      setTgContactsSyncedAt(null);
      setTgFriendQuery("");
      setTgFriendMatches(null);
      setTgOtp("");
      setTgPassword("");
      setTgOtpSent(false);
      setTgNeeds2FA(false);
      setTgShowRelink(false);
      setTgNotice({ kind: "info", text: "Telegram disconnected, session & synced friends removed from NEXUS." });
      toast("Telegram uninstalled from NEXUS", "ok");
      void loadPlugins();
      void loadMcp();
    } else {
      const msg = d?.error || "Could not disconnect Telegram.";
      setTgNotice({ kind: "err", text: msg });
      toast(msg, "err");
    }
  };

  useEffect(() => {
    void loadMcp();
    void loadCustoms();
    void loadPlugins();
    void loadTgBotStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSignal]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (addMenuOpen) setAddMenuOpen(false);
      else if (tgUninstallOpen && !tgUninstalling) setTgUninstallOpen(false);
      else if (toolsModal) setToolsModal(null);
      else if (credEdit) setCredEdit(null);
      else if (setupModal) setSetupModal(null);
    };
    const onDocDown = (e: MouseEvent | TouchEvent) => {
      if (addMenuOpen && addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("touchstart", onDocDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("touchstart", onDocDown);
    };
  }, [addMenuOpen, toolsModal, credEdit, setupModal, tgUninstallOpen, tgUninstalling]);

  const openBuiltinTokenModal = (id: string, nm: string) => {
    setCredEdit({ id, name: nm, kind: "builtin" });
    setCredType(id === "twentyFirst" || id === "exa" ? "api_key" : "bearer");
    setCredHeader(id === "twentyFirst" || id === "exa" ? "x-api-key" : "Authorization");
    setCredVal("");
  };

  const startMcpOAuth = async (c: any) => {
    const id = c.id || c.name;
    const nm = cleanName(c);
    const canUseToken = Boolean(c.mcpUrl || c.remoteMcp || c.auth === "api-key");
    const requiredSecrets = Array.isArray(c.requiredSecrets) ? c.requiredSecrets : [];
    const callbackUrl = c.callback ? `https://nexus-mcp-server.apikeyakhilka.workers.dev${c.callback}` : undefined;
    if (c.configured === false || c.providerApprovedOnly) {
      setSetupModal({
        id,
        name: nm,
        canUseToken,
        requiredSecrets,
        callbackUrl,
        reason: c.providerApprovedOnly
          ? `${nm} only allows pre-approved partner OAuth apps for browser login — connect instantly right here with your Personal Access Token / Bearer token.`
          : `${nm} needs server OAuth secrets (${requiredSecrets.join(", ") || "CLIENT_ID / CLIENT_SECRET"}) for one-click browser login, or connect instantly right now with your Personal Access Token / API key.`,
        hint: callbackUrl && requiredSecrets.length
          ? `To enable one-click OAuth for everyone, set ${requiredSecrets.join(" & ")} on nexus-mcp-server with redirect URI: ${callbackUrl}`
          : undefined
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
    } else if (d?.connected || d?.mode === "open") {
      toast(`${nm} is ready — no login required!`, "ok");
      void loadMcp();
    } else {
      const rawErr = String(d?.error || d?.code || d?.message || "").trim();
      const friendly = /oauth_start_failed|not_configured|client_id|unregistered|partner/i.test(rawErr)
        ? `${nm} one-click OAuth is not active on the server yet — you can connect directly right here with a Personal Access Token / API key.`
        : (rawErr || `One-click OAuth could not start for ${nm}.`);
      setSetupModal({
        id,
        name: nm,
        canUseToken,
        requiredSecrets,
        callbackUrl,
        reason: friendly,
        hint: callbackUrl && requiredSecrets.length
          ? `Worker secrets for OAuth: ${requiredSecrets.join(", ")} · Redirect URI: ${callbackUrl}`
          : undefined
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

  const parseHeaderLines = (raw: string): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const line of String(raw || "").split(/\r?\n/)) {
      const idx = line.indexOf(":");
      if (idx > 0) {
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim();
        if (k && v) out[k] = v;
      }
    }
    return out;
  };

  const addCustomServer = async () => {
    if (!cName.trim() || !cUrl.trim()) return toast("Name and HTTPS URL required", "err");
    let auth: Record<string, any> | undefined;
    if (cAuthType === "oauth_client") {
      if (!cOAuthClientId.trim()) return toast("OAuth Client ID is required", "err");
      auth = {
        type: "oauth_client",
        clientId: cOAuthClientId.trim(),
        ...(cOAuthClientSecret.trim() ? { clientSecret: cOAuthClientSecret.trim() } : {})
      };
    } else if (cAuthType === "bearer" && cAuthVal.trim()) auth = { type: "bearer", token: cAuthVal.trim() };
    else if (cAuthType === "api_key" && cAuthVal.trim()) auth = { type: "api_key", headerName: cAuthHeader.trim() || "X-API-Key", apiKey: cAuthVal.trim() };
    else if (cAuthType === "header" && cAuthHeader.trim() && cAuthVal.trim()) auth = { type: "header", headerName: cAuthHeader.trim(), value: cAuthVal.trim() };
    else if (cAuthType === "headers") {
      const hdrs = parseHeaderLines(cMultiHeaders);
      if (!Object.keys(hdrs).length) return toast("Enter at least one Header-Name: value line", "err");
      auth = { type: "headers", headers: hdrs };
    } else if (cAuthType === "none") auth = { type: "none" };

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
      setCOAuthClientId("");
      setCOAuthClientSecret("");
      setCMultiHeaders("");
      setCAuthType("auto");
      void loadCustoms();
    } else {
      toast(d?.error || d?.data?.error || "Failed to add custom MCP", "err");
    }
  };

  const saveCredEdit = async () => {
    if (!credEdit) return;
    if (credEdit.kind === "builtin") {
      if (!credVal.trim()) return toast("Enter token or API key", "err");
      const d = await api({ action: "mcp_connector_credentials", id: credEdit.id, apiKey: credVal.trim() });
      if (d?.success !== false) {
        toast(`Connected ${credEdit.name}`, "ok");
        setCredEdit(null);
        setCredVal("");
        void loadMcp();
      } else {
        toast(d?.error || "Failed to save credentials", "err");
      }
      return;
    }
    let auth: Record<string, any>;
    if (credType === "oauth_client") {
      if (!credVal.trim()) return toast("Enter OAuth Client ID", "err");
      auth = { type: "oauth_client", clientId: credVal.trim(), ...(credSecret.trim() ? { clientSecret: credSecret.trim() } : {}) };
    } else if (credType === "headers") {
      const hdrs = parseHeaderLines(credVal);
      if (!Object.keys(hdrs).length) return toast("Enter Header-Name: value lines", "err");
      auth = { type: "headers", headers: hdrs };
    } else {
      if (!credVal.trim()) return toast("Enter token or API key", "err");
      auth = credType === "bearer"
        ? { type: "bearer", token: credVal.trim() }
        : credType === "api_key"
          ? { type: "api_key", headerName: credHeader.trim() || "X-API-Key", apiKey: credVal.trim() }
          : { type: "header", headerName: credHeader.trim(), value: credVal.trim() };
    }
    const d = await api({ action: "mcp_custom_credentials", id: credEdit.id, auth });
    if (d?.success !== false) {
      toast(`Saved credentials for ${credEdit.name}`, "ok");
      setCredEdit(null);
      setCredVal("");
      setCredSecret("");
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

  if (detailApp) {
    const dId = detailApp.id || detailApp.name;
    const dName = cleanName(detailApp);
    const dConnected = Boolean(detailApp.connected);
    const dDesc = detailApp.description || detailApp.note || "Extend NEXUS Computer and Chat with live actions from this plugin.";
    const qPerm = permSearch.trim().toLowerCase();
    const readTools = detailTools.filter((t: any) => resolveRisk(t) === "read").filter((t: any) => !qPerm || `${t.name} ${t.description || ""}`.toLowerCase().includes(qPerm));
    const writeTools = detailTools.filter((t: any) => resolveRisk(t) !== "read").filter((t: any) => !qPerm || `${t.name} ${t.description || ""}`.toLowerCase().includes(qPerm));
    const readMode = pluginPerms[`${dId}:read`] || "allow";
    const writeMode = pluginPerms[`${dId}:write`] || "ask";
    const dHost = (() => {
      try {
        return detailApp.url || detailApp.mcpUrl ? new URL(detailApp.url || detailApp.mcpUrl).hostname : "";
      } catch {
        return "";
      }
    })();
    const dCat = String(detailApp.category || "Productivity").replace(/^./, (x) => x.toUpperCase());

    return (
      <div className="nx-page">
        <div className="nx-page-inner nx-plugin-detail-wrap">
          <div className="nx-pd-breadcrumb">
            <button type="button" onClick={() => setDetailApp(null)}>Plugins</button>
            <ChevronRight size={13} />
            <span>{dName}</span>
          </div>

          <div className="nx-pd-hero">
            <div className="nx-pd-hero-left">
              <div className="nx-pd-logo">
                <ConnectorLogo id={dId} name={dName} size={48} />
              </div>
              <div className="nx-pd-hero-text">
                <div className="nx-pd-title-row">
                  <h1>{dName}</h1>
                  <CheckCircle2 size={15} className="nx-pd-verified" aria-label="Verified connector" />
                </div>
                <p>{dDesc}</p>
                <div className="nx-pd-byline">
                  by {detailApp.publisher || dName}
                  {detailApp.featured && <span className="nx-pd-pop-tag">Popular ↗</span>}
                </div>
              </div>
            </div>
            <div className="nx-row-nowrap" style={{ gap: 8 }}>
              {dConnected ? (
                <>
                  <button type="button" className="nx-btn sm" onClick={() => void openToolsModal(dId, dName, false)}>
                    <Wrench size={13} /> Inspect tools
                  </button>
                  {onRunInChat && (
                    <button type="button" className="nx-btn primary sm" onClick={() => onRunInChat(`What can you do with ${dName}?`)}>
                      Use in chat
                    </button>
                  )}
                </>
              ) : detailApp.auth === "bridge" ? (
                <button type="button" className="nx-btn primary sm" onClick={() => { setDetailApp(null); setTab("telegram"); }}>
                  <Plus size={13} /> Connect
                </button>
              ) : detailApp.auth === "api-key" || detailApp.configured === false ? (
                <button type="button" className="nx-btn primary sm" onClick={() => openBuiltinTokenModal(dId, dName)}>
                  <Plus size={13} /> Connect
                </button>
              ) : (
                <button type="button" className="nx-btn primary sm" disabled={busyId === dId} onClick={() => void startMcpOAuth(detailApp)}>
                  <Plus size={13} /> {busyId === dId ? "Opening…" : "Connect"}
                </button>
              )}
              <button
                type="button"
                className="nx-icon-btn"
                title="Copy plugin link"
                onClick={async () => {
                  await copyText(`${window.location.origin}/app?plugin=${encodeURIComponent(dId)}`);
                  toast("Plugin link copied", "ok");
                }}
              >
                <Link2 size={15} />
              </button>
            </div>
          </div>

          <section className="nx-pd-sec">
            <h2>Overview</h2>
            <ul className="nx-pd-bullets">
              <li><Search size={13} /> Query live records, items, and workspace state directly inside chat.</li>
              <li><Sparkles size={13} /> Ground answers with verified real-time context from your connected {dName} account.</li>
              <li><ShieldCheck size={13} /> OAuth tokens are encrypted per user and scoped with read/write permissions.</li>
              <li><Zap size={13} /> Trigger {dName} seamlessly using <code>@</code> mentions or automated workflows.</li>
            </ul>
          </section>

          <section className="nx-pd-sec">
            <div className="nx-pd-perm-head">
              <h2>Manage permissions</h2>
              <div className="nx-pd-perm-search">
                <Search size={13} />
                <input
                  placeholder="Search tools"
                  value={permSearch}
                  onChange={(e) => setPermSearch(e.target.value)}
                />
              </div>
            </div>
            <div className="nx-pd-perm-list">
              <div className="nx-pd-perm-row">
                <button type="button" className="nx-pd-perm-toggle" onClick={() => setPermOpenRead((v) => !v)}>
                  {permOpenRead ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <span>Read-only tools ({dConnected ? readTools.length : "—"})</span>
                </button>
                <CustomSelect
                  value={readMode}
                  options={[
                    { value: "allow", label: "Allow" },
                    { value: "ask", label: "Ask" },
                    { value: "block", label: "Block" }
                  ]}
                  onChange={(v) => {
                    setPermMode(`${dId}:read`, v);
                    toast(`Read-only tools set to ${v}`, "ok");
                  }}
                  size="sm"
                  align="right"
                  ariaLabel="Read-only tool policy"
                />
              </div>
              {permOpenRead && (
                <div className="nx-pd-perm-sub">
                  {detailToolsBusy ? (
                    <div className="nx-muted" style={{ fontSize: 12 }}>Loading live tools…</div>
                  ) : !dConnected ? (
                    <div className="nx-muted" style={{ fontSize: 12 }}>Connect {dName} to inspect and customize individual tools.</div>
                  ) : readTools.length === 0 ? (
                    <div className="nx-muted" style={{ fontSize: 12 }}>No read-only tools match your filter.</div>
                  ) : (
                    readTools.map((t: any) => (
                      <div key={t.name} className="nx-pd-tool-item">
                        <div>
                          <code>{t.name}</code>
                          {t.description && <small>{String(t.description).slice(0, 120)}</small>}
                        </div>
                        <CustomSelect
                          value={pluginPerms[`${dId}:tool:${t.name}`] || readMode}
                          options={[
                            { value: "allow", label: "Allow" },
                            { value: "ask", label: "Ask" },
                            { value: "block", label: "Block" }
                          ]}
                          onChange={(v) => setPermMode(`${dId}:tool:${t.name}`, v)}
                          size="sm"
                          align="right"
                          ariaLabel={`Policy for ${t.name}`}
                        />
                      </div>
                    ))
                  )}
                </div>
              )}

              <div className="nx-pd-perm-row">
                <button type="button" className="nx-pd-perm-toggle" onClick={() => setPermOpenWrite((v) => !v)}>
                  {permOpenWrite ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <span>Write / delete tools ({dConnected ? writeTools.length : "—"})</span>
                </button>
                <CustomSelect
                  value={writeMode}
                  options={[
                    { value: "allow", label: "Allow" },
                    { value: "ask", label: "Ask" },
                    { value: "block", label: "Block" }
                  ]}
                  onChange={(v) => {
                    setPermMode(`${dId}:write`, v);
                    toast(`Write/delete tools set to ${v}`, "ok");
                  }}
                  size="sm"
                  align="right"
                  ariaLabel="Write and delete tool policy"
                />
              </div>
              {permOpenWrite && (
                <div className="nx-pd-perm-sub">
                  {detailToolsBusy ? (
                    <div className="nx-muted" style={{ fontSize: 12 }}>Loading live tools…</div>
                  ) : !dConnected ? (
                    <div className="nx-muted" style={{ fontSize: 12 }}>Connect {dName} to inspect write &amp; destructive tools.</div>
                  ) : writeTools.length === 0 ? (
                    <div className="nx-muted" style={{ fontSize: 12 }}>No write/delete tools match your filter.</div>
                  ) : (
                    writeTools.map((t: any) => (
                      <div key={t.name} className="nx-pd-tool-item">
                        <div>
                          <code>{t.name}</code>
                          {t.description && <small>{String(t.description).slice(0, 120)}</small>}
                        </div>
                        <CustomSelect
                          value={pluginPerms[`${dId}:tool:${t.name}`] || writeMode}
                          options={[
                            { value: "allow", label: "Allow" },
                            { value: "ask", label: "Ask" },
                            { value: "block", label: "Block" }
                          ]}
                          onChange={(v) => setPermMode(`${dId}:tool:${t.name}`, v)}
                          size="sm"
                          align="right"
                          ariaLabel={`Policy for ${t.name}`}
                        />
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </section>

          <section className="nx-pd-sec">
            <h2>Information</h2>
            <div className="nx-pd-info-grid">
              <span>Publisher</span><div>{detailApp.publisher || dName}</div>
              <span>Categories</span>
              <div className="nx-row" style={{ gap: 6, flexWrap: "wrap" }}>
                <span className="nx-pd-cat-chip">{dCat}</span>
                <span className="nx-pd-cat-chip">{detailApp.auth === "open" ? "Zero Auth" : detailApp.auth === "api-key" ? "API Key" : "OAuth 2.1"}</span>
              </div>
              {dHost && (<><span>Endpoint</span><div className="nx-pd-info-link"><Globe size={13} /> {dHost}</div></>)}
              <span>Protocol</span><div>MCP Streamable HTTP</div>
              <span>Status</span><div>{dConnected ? "Connected & Ready" : "Not connected"}</div>
            </div>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="nx-page">
      <div className="nx-page-inner">
        <div className="nx-page-header" style={{ alignItems: "flex-start" }}>
          <div>
            <h1 className="nx-page-title">Plugins</h1>
            <p className="nx-page-desc">Extend what NEXUS Computer can do with verified plugins, MCP servers, and skills.</p>
          </div>
          <div className="nx-row-nowrap" style={{ gap: 8, alignItems: "center" }}>
            <div className="nx-add-custom-wrap" ref={addMenuRef}>
              <button
                type="button"
                className="nx-btn primary sm"
                onClick={() => setAddMenuOpen((v) => !v)}
              >
                <Plus size={13} /> Add custom <ChevronDown size={13} />
              </button>
              {addMenuOpen && (
                <div className="nx-add-custom-menu" role="menu">
                  <div className="nx-add-custom-head">Connect custom server</div>
                  <button
                    type="button"
                    className="nx-add-custom-item"
                    onClick={() => { setAddMenuOpen(false); setTab("custom"); setCAuthType("auto"); }}
                  >
                    <Plug size={14} /> Add Custom MCP (Auto / OAuth)
                  </button>
                  <button
                    type="button"
                    className="nx-add-custom-item"
                    onClick={() => { setAddMenuOpen(false); setTab("custom"); setCAuthType("oauth_client"); }}
                  >
                    <KeyRound size={14} /> Enterprise OAuth MCP (Client ID)
                  </button>
                  <button
                    type="button"
                    className="nx-add-custom-item"
                    onClick={() => { setAddMenuOpen(false); setTab("plugins"); void loadPlugins(); }}
                  >
                    <ExternalLink size={14} /> Direct OAuth Plugins
                  </button>
                </div>
              )}
            </div>
            <button className="nx-icon-btn" title="Refresh status" onClick={() => { void loadMcp(); void loadCustoms(); }}>
              <RefreshCw size={15} className={mcpLoading || customLoading ? "nx-spin" : ""} />
            </button>
          </div>
        </div>

        <div className="nx-plugins-search-row">
          <div className="nx-row-nowrap" style={{ position: "relative", flex: 1 }}>
            <Search size={15} style={{ position: "absolute", left: 13, color: "var(--text-muted)", pointerEvents: "none" }} />
            <input
              className="nx-input"
              style={{ width: "100%", paddingLeft: 38, height: 42, borderRadius: 12 }}
              placeholder={tab === "skills" ? "Search skills, workflows, and publishers" : "Search plugins, skills, and connectors"}
              value={mcpFilter}
              onChange={(e) => setMcpFilter(e.target.value)}
            />
          </div>
        </div>

        <div className="nx-plugins-filter-row">
          <div className="nx-plugins-seg">
            <button type="button" className={tab === "mcp" ? "active" : ""} onClick={() => { setTab("mcp"); void loadMcp(); }}>
              Plugins
            </button>
            <button type="button" className={tab === "skills" ? "active" : ""} onClick={() => setTab("skills")}>
              Skills
            </button>
          </div>
          <div className="nx-plugins-seg">
            <button
              type="button"
              className={pluginScope === "discover" && (tab === "mcp" || tab === "skills") ? "active" : ""}
              onClick={() => { setPluginScope("discover"); if (tab !== "skills") { setTab("mcp"); setCategory("all"); } }}
            >
              Discover
            </button>
            <button
              type="button"
              className={pluginScope === "installed" && (tab === "mcp" || tab === "skills") ? "active" : ""}
              onClick={() => { setPluginScope("installed"); if (tab !== "skills") { setTab("mcp"); setCategory("connected"); } }}
            >
              {tab === "skills" ? "Installed" : `Installed (${connectedApps.length})`}
            </button>
          </div>
          <div className="nx-plugins-extra-tabs">
            <button type="button" className={`nx-subtab sm${tab === "custom" ? " active" : ""}`} onClick={() => { setTab("custom"); void loadCustoms(); }}>
              Custom ({customs.length})
            </button>
            <button type="button" className={`nx-subtab sm${tab === "plugins" ? " active" : ""}`} onClick={() => { setTab("plugins"); void loadPlugins(); }}>
              Direct OAuth
            </button>
            <button type="button" className={`nx-subtab sm${tab === "telegram" ? " active" : ""}`} onClick={() => { setTab("telegram"); void loadPlugins(); void loadTgBotStatus(); }}>
              Telegram{tgConnected && <span className="nx-tg-tab-dot" aria-label="Connected" />}
            </button>
            {tab !== "skills" && (
              <CustomSelect
                value={category}
                options={CATEGORIES.map((cat) => ({ value: cat.id, label: cat.id === "all" ? "All categories" : cat.label }))}
                onChange={(val) => { setTab("mcp"); setCategory(val); setPluginScope(val === "connected" ? "installed" : "discover"); }}
                size="sm"
                align="right"
                ariaLabel="Filter category"
              />
            )}
          </div>
        </div>

        {tab === "skills" && (
          <SkillsCatalogPanel
            searchQuery={mcpFilter}
            scope={pluginScope}
            toast={toast}
            onRunInChat={onRunInChat}
          />
        )}

        {tab === "mcp" && (
          <div className="nx-col" style={{ gap: 16 }}>

            {category === "all" && !mcpFilter.trim() && connectedApps.length > 0 && (
              <div className="nx-col" style={{ gap: 10 }}>
                <div className="nx-nav-label" style={{ padding: 0 }}>Active Connections</div>
                <div className="nx-apps-grid">
                  {connectedApps.map((c) => {
                    const name = cleanName(c);
                    return (
                      <div className="nx-app-card connected" key={`active-${c.id}`}>
                        <div className="nx-app-card-head" style={{ cursor: "pointer" }} onClick={() => void openPluginDetail(c)}>
                          <ConnectorLogo id={c.id} name={name} size={40} />
                          <div className="nx-app-card-meta">
                            <div className="nx-app-card-title">{name}</div>
                            <div className="nx-app-card-desc">{c.description || "Ready for live actions in chat"}</div>
                          </div>
                          <span className="nx-status-tag ok">
                            {c.refreshPending
                              ? <><RefreshCw size={11} className="nx-spin" /> Refreshing token…</>
                              : <><CheckCircle2 size={11} /> {c.connectionSource === "api_key" ? "API Ready" : "Connected"}</>}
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
                      <div className="nx-app-card-head" style={{ cursor: "pointer" }} onClick={() => void openPluginDetail(c)}>
                        <ConnectorLogo id={id} name={name} size={40} />
                        <div className="nx-app-card-meta">
                          <div className="nx-app-card-title">{name}</div>
                          <div className="nx-app-card-desc">{c.description || c.note || "Connect to use in chat"}</div>
                        </div>
                        {isConnected ? (
                          <span className="nx-status-tag ok">
                            {c.refreshPending
                              ? <><RefreshCw size={11} className="nx-spin" /> Refreshing token…</>
                              : c.auth === "open"
                                ? <><span className="nx-conn-dot" /> Zero Auth · Live</>
                                : <><span className="nx-conn-dot" /> Live</>}
                          </span>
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
                            {(c.connectionSource === "oauth" || (c.connectionSource === "api_key" && !c.hasServerApiKey)) && (
                              <button className="nx-btn sm danger" disabled={busyId === id} onClick={() => void disconnectMcp(c)}>
                                Disconnect
                              </button>
                            )}
                          </>
                        ) : isApprovedOnly ? (
                          <>
                            <button className="nx-btn sm primary" onClick={() => openBuiltinTokenModal(id, name)}>
                              <KeyRound size={12} /> Connect with Token
                            </button>
                            <button className="nx-btn sm" onClick={() => void openToolsModal(id, name, false)}>
                              <Wrench size={12} /> Inspect
                            </button>
                          </>
                        ) : isBridge ? (
                          <button className={`nx-btn sm${tgConnected ? "" : " primary"}`} onClick={() => setTab("telegram")}>
                            {tgConnected ? "Manage" : "Set up Telegram"}
                          </button>
                        ) : (
                          <>
                            {id === "shadcn" && (
                              <button
                                className="nx-btn sm primary"
                                onClick={() => setSetupModal({
                                  name: "shadcn/ui",
                                  reason: "The official shadcn MCP server is a local stdio package with no fake API key.",
                                  hint: "Run npx shadcn@latest mcp locally or expose it over a Streamable HTTP bridge URL, then add that HTTPS endpoint in the Custom MCP tab."
                                })}
                              >
                                <Plug size={12} /> Setup
                              </button>
                            )}
                            {(id === "twentyFirst" || id === "firecrawl" || id === "perplexity" || id === "context7" || id === "exa") && (
                              <button
                                className="nx-btn sm"
                                onClick={() => {
                                  setCredEdit({ id, name, kind: "builtin" });
                                  setCredType("api_key");
                                  setCredHeader(id === "twentyFirst" || id === "exa" ? "x-api-key" : "Authorization");
                                  setCredVal("");
                                }}
                              >
                                <KeyRound size={12} /> Add API Key
                              </button>
                            )}
                            {c.auth === "api-key" && id !== "perplexity" ? (
                              <button
                                className="nx-btn sm primary"
                                onClick={() => {
                                  setCredEdit({ id, name, kind: "builtin" });
                                  setCredType("api_key");
                                  setCredHeader(c.id === "perplexity" ? "Authorization" : (c.id === "firecrawl" ? "Authorization" : "X-API-Key"));
                                  setCredVal("");
                                }}
                              >
                                <KeyRound size={12} /> Add API Key
                              </button>
                            ) : id === "shadcn" ? null : needsSecret ? (
                              <>
                                <button
                                  className="nx-btn sm primary"
                                  onClick={() => openBuiltinTokenModal(id, name)}
                                >
                                  <KeyRound size={12} /> Connect with Token
                                </button>
                                <button
                                  className="nx-btn sm"
                                  disabled={busyId === id}
                                  onClick={() => void startMcpOAuth(c)}
                                >
                                  <ExternalLink size={12} /> OAuth Setup
                                </button>
                              </>
                            ) : (
                              <button
                                className="nx-btn sm primary"
                                disabled={busyId === id}
                                onClick={() => void startMcpOAuth(c)}
                              >
                                <ExternalLink size={12} /> {busyId === id ? "Opening…" : "Connect"}
                              </button>
                            )}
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
              <div className="nx-row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <span className="nx-muted" style={{ fontSize: 11.5 }}>Quick fill:</span>
                {[
                  { name: "Context7 Docs", url: "https://mcp.context7.com/mcp", auth: "none" as const },
                  { name: "DeepWiki", url: "https://mcp.deepwiki.com/mcp", auth: "none" as const },
                  { name: "Exa Search", url: "https://mcp.exa.ai/mcp", auth: "none" as const },
                  { name: "Cloudflare Docs", url: "https://docs.mcp.cloudflare.com/mcp", auth: "none" as const },
                  { name: "Perplexity MCP", url: "https://api.perplexity.ai/mcp", auth: "auto" as const },
                  { name: "Firecrawl MCP", url: "https://mcp.firecrawl.dev/v2/mcp-oauth", auth: "auto" as const }
                ].map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    className="nx-chip"
                    onClick={() => {
                      setCName(preset.name);
                      setCUrl(preset.url);
                      setCAuthType(preset.auth);
                      setCAuthVal("");
                    }}
                  >
                    + {preset.name}
                  </button>
                ))}
              </div>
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
                <div style={{ minWidth: 245, maxWidth: 340, flex: "0 1 280px" }}>
                  <CustomSelect
                    value={cAuthType}
                    options={[
                      { value: "auto", label: "OAuth / Auto Discovery", desc: "Recommended" },
                      { value: "oauth_client", label: "OAuth Client ID + Secret", desc: "Enterprise" },
                      { value: "none", label: "No Authentication", desc: "Open MCP" },
                      { value: "bearer", label: "Bearer Token", desc: "Authorization header" },
                      { value: "api_key", label: "API Key", desc: "Custom header" },
                      { value: "header", label: "Single Custom Header" },
                      { value: "headers", label: "Multiple Headers", desc: "Key: Value lines" }
                    ]}
                    onChange={(next) => setCAuthType(next as any)}
                    ariaLabel="Custom MCP authentication type"
                  />
                </div>
                {cAuthType === "oauth_client" && (
                  <>
                    <input
                      className="nx-input"
                      style={{ flex: 1, minWidth: 180 }}
                      placeholder="OAuth Client ID…"
                      value={cOAuthClientId}
                      onChange={(e) => setCOAuthClientId(e.target.value)}
                    />
                    <input
                      className="nx-input"
                      type="password"
                      style={{ flex: 1, minWidth: 180 }}
                      placeholder="OAuth Client Secret (optional for PKCE)…"
                      value={cOAuthClientSecret}
                      onChange={(e) => setCOAuthClientSecret(e.target.value)}
                    />
                  </>
                )}
                {(cAuthType === "api_key" || cAuthType === "header") && (
                  <input
                    className="nx-input"
                    style={{ maxWidth: 180 }}
                    placeholder={cAuthType === "api_key" ? "Header (e.g. X-API-Key)" : "Header name"}
                    value={cAuthHeader}
                    onChange={(e) => setCAuthHeader(e.target.value)}
                  />
                )}
                {(cAuthType === "bearer" || cAuthType === "api_key" || cAuthType === "header") && (
                  <input
                    className="nx-input"
                    type="password"
                    style={{ flex: 1, minWidth: 180 }}
                    placeholder={cAuthType === "bearer" ? "Paste Bearer token…" : "Paste secret value or environment variable name…"}
                    value={cAuthVal}
                    onChange={(e) => setCAuthVal(e.target.value)}
                  />
                )}
                {cAuthType === "headers" && (
                  <textarea
                    className="nx-textarea"
                    rows={2}
                    style={{ width: "100%", fontFamily: "var(--font-mono)", fontSize: 12 }}
                    placeholder={"X-API-Key: sk-...\nX-Tenant-Id: acme"}
                    value={cMultiHeaders}
                    onChange={(e) => setCMultiHeaders(e.target.value)}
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
                          ? (s.connectionSource === "oauth" ? "OAuth Live" : s.connectionSource === "open" ? "Open Live" : "Key Saved")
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
                      {onRunInChat && (
                        <button className="nx-btn sm" onClick={() => onRunInChat(`Use ${s.name} MCP: what tools are available and how can we use it?`)}>
                          <MessageSquare size={12} /> Chat
                        </button>
                      )}
                      <button className="nx-btn sm" onClick={() => { setCredEdit({ id: s.id, name: s.name }); setCredVal(""); }}>
                        <KeyRound size={12} /> Auth
                      </button>
                      <button
                        className="nx-icon-btn"
                        title="Delete custom MCP"
                        style={{ marginLeft: "auto" }}
                        onClick={() => requestConfirm({
                          title: "Remove custom MCP?",
                          description: `Disconnect and delete "${s.name}" from your account?`,
                          confirmLabel: "Remove",
                          onConfirm: async () => {
                            await api({ action: "mcp_custom_delete", id: s.id });
                            toast(`Removed ${s.name}`, "ok");
                            void loadCustoms();
                          }
                        })}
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
          <div className="nx-tg-shell">
            {/* Hero Status Card */}
            <div className={`nx-tg-hero${tgConnected ? " connected" : ""}`}>
              <div className="nx-tg-hero-head">
                <div className="nx-tg-hero-brand">
                  <div className="nx-tg-logo-ring">
                    <ConnectorLogo id="telegram" name="Telegram" size={40} />
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div className="nx-tg-title-row">
                      <h3>Telegram</h3>
                      <span className={`nx-tg-status-pill${tgConnected ? " ok" : ""}`}>
                        <span className="nx-tg-status-dot" />
                        {tgConnected ? "Connected" : "Not linked"}
                      </span>
                    </div>
                    <p className="nx-tg-subtitle">
                      {tgConnected
                        ? `Session active${tgPlugin?.connected_at ? ` · Linked ${new Date(Number(tgPlugin.connected_at) || tgPlugin.connected_at).toLocaleDateString()}` : ""}. Manage chats or disconnect anytime.`
                        : "Link your personal Telegram with Phone + OTP to read chats and send messages right from NEXUS."}
                    </p>
                  </div>
                </div>
                {tgConnected && (
                  <div className="nx-tg-hero-actions">
                    <button className="nx-btn sm" disabled={tgBusy} onClick={() => void tgCheckProfile()}>
                      <User size={13} /> Profile
                    </button>
                    <button className="nx-btn sm" disabled={tgBusy} onClick={() => void tgLoadDialogs()}>
                      <MessageSquare size={13} /> Chats
                    </button>
                    <button className="nx-btn sm danger" disabled={tgUninstalling} onClick={() => setTgUninstallOpen(true)}>
                      <Unplug size={13} /> Uninstall
                    </button>
                  </div>
                )}
              </div>

              {/* Inline feedback banner */}
              {tgNotice && (
                <div className={`nx-tg-notice ${tgNotice.kind}`} role="status">
                  {tgNotice.kind === "ok" ? <CheckCircle2 size={15} /> : tgNotice.kind === "err" ? <ShieldAlert size={15} /> : <ShieldCheck size={15} />}
                  <span>{tgNotice.text}</span>
                  {tgNotice.actionLabel === "resend_otp" && !tgConnected && (
                    <button className="nx-btn sm" disabled={tgBusy || !tgPhone.trim()} onClick={() => void tgSendOtp()}>
                      Resend OTP
                    </button>
                  )}
                  <button className="nx-tg-notice-x" onClick={() => setTgNotice(null)} aria-label="Dismiss notice">
                    <X size={13} />
                  </button>
                </div>
              )}

              {/* Live Profile & Dialogs Preview */}
              {tgConnected && (tgProfile || tgDialogs.length > 0) && (
                <div className="nx-tg-preview">
                  {tgProfile && (
                    <div className="nx-tg-profile-card">
                      <div className="nx-tg-avatar">{(tgProfile.name || "T").slice(0, 1).toUpperCase()}</div>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="nx-tg-profile-name">{tgProfile.name}</div>
                        <div className="nx-tg-profile-meta">
                          {[tgProfile.username, tgProfile.phone].filter(Boolean).join(" · ") || `ID ${tgProfile.id ?? "verified"}`}
                        </div>
                      </div>
                      <span className="nx-badge ok">Verified</span>
                    </div>
                  )}
                  {tgDialogs.length > 0 && (
                    <div className="nx-tg-dialogs">
                      <div className="nx-tg-section-label">Recent Chats ({tgDialogs.length})</div>
                      <div className="nx-tg-dialog-grid">
                        {tgDialogs.map((ch) => (
                          <div key={String(ch.id)} className="nx-tg-dialog-item">
                            <span className="nx-tg-dialog-title">{ch.title}</span>
                            <span className="nx-tg-dialog-meta">
                              {ch.unreadCount ? `${ch.unreadCount} unread` : (ch.type || "chat")}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Guided Install / Relink Flow */}
              {(!tgConnected || tgShowRelink) && (
                <div className="nx-tg-setup">
                  <div className="nx-tg-steps" aria-label="Telegram setup steps">
                    <div className={`nx-tg-step${!tgOtpSent ? " active" : " done"}`}>
                      <span className="nx-tg-step-num">{tgOtpSent ? "✓" : "1"}</span>
                      Phone number
                    </div>
                    <div className="nx-tg-step-line" />
                    <div className={`nx-tg-step${tgOtpSent ? " active" : ""}`}>
                      <span className="nx-tg-step-num">2</span>
                      OTP {tgNeeds2FA ? "& 2FA" : "code"}
                    </div>
                    <div className="nx-tg-step-line" />
                    <div className={`nx-tg-step${tgConnected && !tgShowRelink ? " done" : ""}`}>
                      <span className="nx-tg-step-num">3</span>
                      Linked
                    </div>
                  </div>

                  {!tgOtpSent ? (
                    <div className="nx-tg-form">
                      <label className="nx-tg-label" htmlFor="nx-tg-phone">
                        <Phone size={13} /> Phone number with country code
                      </label>
                      <div className="nx-tg-input-row">
                        <input
                          id="nx-tg-phone"
                          className="nx-input nx-tg-input"
                          type="tel"
                          placeholder="+91 98765 43210"
                          value={tgPhone}
                          onChange={(e) => setTgPhone(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Enter" && tgPhone.trim() && !tgBusy) void tgSendOtp(); }}
                        />
                        <button
                          className="nx-btn primary nx-tg-cta"
                          disabled={tgBusy || !tgPhone.trim()}
                          onClick={() => void tgSendOtp()}
                        >
                          {tgBusy ? <><RefreshCw size={14} className="nx-spin" /> Sending…</> : "Send OTP"}
                        </button>
                      </div>
                      <div className="nx-tg-hint">
                        <ShieldCheck size={13} /> Your session is encrypted per user — never shared globally.
                      </div>
                    </div>
                  ) : (
                    <div className="nx-tg-form">
                      <div className="nx-tg-otp-meta">
                        <span>Code sent to <strong>{tgPhone.trim()}</strong></span>
                        <div className="nx-row-nowrap" style={{ gap: 8 }}>
                          <button className="nx-tg-link-btn" disabled={tgBusy} onClick={() => { setTgOtpSent(false); setTgOtp(""); setTgPassword(""); setTgNeeds2FA(false); }}>
                            Change number
                          </button>
                          <button className="nx-tg-link-btn" disabled={tgBusy} onClick={() => void tgSendOtp()}>
                            Resend OTP
                          </button>
                        </div>
                      </div>
                      <div className="nx-tg-input-row">
                        <input
                          className="nx-input nx-tg-input"
                          inputMode="numeric"
                          placeholder="Enter 5-digit Telegram OTP"
                          value={tgOtp}
                          onChange={(e) => setTgOtp(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Enter" && tgOtp.trim() && !tgBusy) void tgVerifyOtp(); }}
                        />
                        <button
                          className="nx-btn primary nx-tg-cta"
                          disabled={tgBusy || !tgOtp.trim()}
                          onClick={() => void tgVerifyOtp()}
                        >
                          {tgBusy ? <><RefreshCw size={14} className="nx-spin" /> Verifying…</> : "Verify & Link"}
                        </button>
                      </div>
                      <div className="nx-tg-2fa">
                        <label className="nx-tg-label" htmlFor="nx-tg-2fa">
                          <Lock size={12.5} /> Two-step verification password {tgNeeds2FA ? "(required)" : "(optional)"}
                        </label>
                        <div className="nx-tg-pass-wrap">
                          <input
                            id="nx-tg-2fa"
                            className="nx-input nx-tg-input"
                            type={tgShowPass ? "text" : "password"}
                            placeholder={tgNeeds2FA ? "Enter your Telegram cloud password" : "Only if 2FA is enabled on your account"}
                            value={tgPassword}
                            onChange={(e) => setTgPassword(e.target.value)}
                            onKeyDown={(e) => { if (e.key === "Enter" && tgOtp.trim() && !tgBusy) void tgVerifyOtp(); }}
                          />
                          <button type="button" className="nx-tg-pass-eye" onClick={() => setTgShowPass((s) => !s)} aria-label={tgShowPass ? "Hide password" : "Show password"}>
                            {tgShowPass ? <EyeOff size={14} /> : <Eye size={14} />}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Re-link toggle when already connected */}
              {tgConnected && (
                <div className="nx-tg-foot-links">
                  <button className="nx-tg-link-btn" onClick={() => setTgShowRelink((v) => !v)}>
                    {tgShowRelink ? "Hide re-link form" : "Switch / Re-link another phone number"}
                  </button>
                  {tgOut && (
                    <button className="nx-tg-link-btn" onClick={() => setTgShowRaw((v) => !v)}>
                      {tgShowRaw ? <><ChevronUp size={13} /> Hide diagnostics</> : <><ChevronDown size={13} /> Raw diagnostics</>}
                    </button>
                  )}
                </div>
              )}
              {!tgConnected && tgOut && (
                <div className="nx-tg-foot-links">
                  <span />
                  <button className="nx-tg-link-btn" onClick={() => setTgShowRaw((v) => !v)}>
                    {tgShowRaw ? <><ChevronUp size={13} /> Hide diagnostics</> : <><ChevronDown size={13} /> Raw diagnostics</>}
                  </button>
                </div>
              )}
              {tgShowRaw && tgOut && <pre className="nx-pre nx-tg-raw">{tgOut}</pre>}
            </div>

            {/* Synced Friends & Contacts Studio (with Fuzzy Matching + Aliases) */}
            {tgConnected && (
              <div className="nx-tg-card">
                <div className="nx-tg-card-head">
                  <div className="nx-row-nowrap" style={{ gap: 10 }}>
                    <div className="nx-tg-logo-ring sm">
                      <Users size={18} color="#2aabee" />
                    </div>
                    <div>
                      <h4>Synced Friends &amp; Smart Name Match</h4>
                      <div className="nx-muted" style={{ fontSize: 12 }}>
                        {tgContacts.length
                          ? `${tgContacts.length} contacts & chats synced${tgContactsSyncedAt ? ` · ${new Date(tgContactsSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}. Handles typos like “anju” → “Anuj”.`
                          : "Sync your Telegram friends so NEXUS can match names even with typos or nicknames."}
                      </div>
                    </div>
                  </div>
                  <button className="nx-btn sm primary" disabled={tgContactsBusy} onClick={() => void syncTgFriends(true)}>
                    <RefreshCw size={12.5} className={tgContactsBusy ? "nx-spin" : ""} /> {tgContactsBusy ? "Syncing…" : "Sync Friends"}
                  </button>
                </div>

                {tgContacts.length > 0 && (
                  <>
                    <div className="nx-tg-search-wrap">
                      <Search size={14} className="nx-tg-search-ico" />
                      <input
                        className="nx-input nx-tg-search"
                        placeholder='Test fuzzy search (e.g. type "anju" to match "Anuj")…'
                        value={tgFriendQuery}
                        onChange={(e) => setTgFriendQuery(e.target.value)}
                      />
                      {tgFriendQuery && (
                        <button className="nx-tg-notice-x" onClick={() => { setTgFriendQuery(""); setTgFriendMatches(null); }} aria-label="Clear search">
                          <X size={13} />
                        </button>
                      )}
                    </div>

                    {tgFriendQuery.trim() && tgFriendMatches && tgFriendMatches.length === 0 && (
                      <div className="nx-muted" style={{ fontSize: 12 }}>
                        No close match found for “{tgFriendQuery.trim()}”. Try <strong>Sync Friends</strong> or add a custom nickname below.
                      </div>
                    )}

                    <div className="nx-tg-friends-grid">
                      {(tgFriendQuery.trim() && tgFriendMatches
                        ? tgFriendMatches.map((m) => ({ ...m.contact, _confidence: m.confidence, _reason: m.reason }))
                        : tgContacts.slice(0, 12).map((c) => ({ ...c, _confidence: 0, _reason: "" }))
                      ).map((c: any) => (
                        <div key={String(c.id)} className="nx-tg-friend-card">
                          <div className="nx-tg-friend-top">
                            <div className="nx-tg-avatar sm">{(c.title || "T").slice(0, 1).toUpperCase()}</div>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div className="nx-tg-friend-name">
                                <span>{c.title}</span>
                                {c._confidence > 0 && (
                                  <span className="nx-tg-match-pill">{c._confidence}%</span>
                                )}
                              </div>
                              <div className="nx-tg-friend-sub">
                                {[c.username ? `@${c.username}` : c.type, c._reason].filter(Boolean).join(" · ")}
                              </div>
                            </div>
                          </div>

                          <div className="nx-tg-alias-row">
                            {(Array.isArray(c.aliases) ? c.aliases : []).map((al: string) => (
                              <span key={al} className="nx-tg-alias-chip">
                                {al}
                                <button type="button" onClick={() => void saveTgAlias(String(c.id), al, true)} aria-label={`Remove alias ${al}`}>
                                  <X size={10} />
                                </button>
                              </span>
                            ))}
                            {tgAliasEditId === String(c.id) ? (
                              <div className="nx-tg-alias-editor">
                                <input
                                  autoFocus
                                  placeholder="nickname…"
                                  value={tgAliasDraft}
                                  onChange={(e) => setTgAliasDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" && tgAliasDraft.trim()) void saveTgAlias(String(c.id), tgAliasDraft.trim(), false);
                                    if (e.key === "Escape") { setTgAliasEditId(null); setTgAliasDraft(""); }
                                  }}
                                />
                                <button type="button" className="nx-tg-link-btn" onClick={() => tgAliasDraft.trim() && void saveTgAlias(String(c.id), tgAliasDraft.trim(), false)}>Add</button>
                                <button type="button" className="nx-tg-link-btn" onClick={() => { setTgAliasEditId(null); setTgAliasDraft(""); }}>×</button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="nx-tg-alias-add"
                                onClick={() => { setTgAliasEditId(String(c.id)); setTgAliasDraft(""); }}
                              >
                                <Tag size={10.5} /> + Nickname
                              </button>
                            )}
                          </div>

                          {onRunInChat && (
                            <div className="nx-tg-friend-foot">
                              <button className="nx-btn sm" onClick={() => onRunInChat(`Telegram pe ${c.title} ke last messages dikhao`)}>
                                Read
                              </button>
                              <button className="nx-btn sm primary" onClick={() => onRunInChat(`Telegram pe ${c.title} ko hi bol do`)}>
                                <MessageSquare size={12} /> Message
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Smart Bot Preferences Card */}
            <div className="nx-tg-card">
              <div className="nx-tg-card-head">
                <div className="nx-row-nowrap" style={{ gap: 10 }}>
                  <ConnectorLogo id="telegram" name="Telegram" size={30} />
                  <div>
                    <h4>@Bot Bridge Preferences</h4>
                    <div className="nx-muted" style={{ fontSize: 12 }}>
                      Control reminders, voice notes, and group behavior for your Telegram bot.
                    </div>
                  </div>
                </div>
                {tgBotMeta.loaded && (
                  <div className="nx-tg-meta-chips">
                    <span className={`nx-badge${tgBotMeta.webhookSecretConfigured ? " ok" : ""}`}>
                      {tgBotMeta.webhookSecretConfigured ? "Secret Ready" : "Secret Missing"}
                    </span>
                    <span className="nx-badge">{tgBotMeta.pendingFollowUps || 0} Follow-ups</span>
                  </div>
                )}
              </div>

              <div className="nx-tg-handle-row">
                <div className="nx-tg-handle-input">
                  <span>@</span>
                  <input
                    placeholder="nexus_ai_bot"
                    value={tgHandle.replace(/^@/, "")}
                    onChange={(e) => setTgHandle(e.target.value)}
                  />
                </div>
                <button
                  className="nx-btn sm primary"
                  onClick={async () => {
                    const d = await api({
                      action: "telegram_bot_config",
                      botHandle: tgHandle.trim().replace(/^@/, ""),
                      quietInGroups: tgQuiet,
                      voiceTranscription: tgVoice,
                      enableFollowUps: tgFollowUps
                    });
                    setTgOut(JSON.stringify(d, null, 2));
                    if (d?.success !== false) {
                      toast("Telegram bot preferences saved", "ok");
                      void loadTgBotStatus();
                    } else {
                      toast(d?.error || "Save failed", "err");
                    }
                  }}
                >
                  Save Settings
                </button>
                <button
                  className="nx-btn sm"
                  onClick={async () => {
                    await loadTgBotStatus();
                    toast("Bot status refreshed", "ok");
                  }}
                >
                  <RefreshCw size={12.5} /> Check
                </button>
              </div>

              <div className="nx-tg-toggles">
                <button type="button" className={`nx-tg-toggle-row${tgQuiet ? " on" : ""}`} onClick={() => setTgQuiet((q) => !q)}>
                  <div>
                    <div className="nx-tg-toggle-title">Quiet in groups</div>
                    <div className="nx-tg-toggle-desc">Only respond in group chats when directly mentioned.</div>
                  </div>
                  <span className={`nx-tg-switch${tgQuiet ? " on" : ""}`} aria-hidden="true"><span /></span>
                </button>
                <button type="button" className={`nx-tg-toggle-row${tgVoice ? " on" : ""}`} onClick={() => setTgVoice((v) => !v)}>
                  <div>
                    <div className="nx-tg-toggle-title">Voice note transcription</div>
                    <div className="nx-tg-toggle-desc">Automatically transcribe incoming Telegram voice messages.</div>
                  </div>
                  <span className={`nx-tg-switch${tgVoice ? " on" : ""}`} aria-hidden="true"><span /></span>
                </button>
                <button type="button" className={`nx-tg-toggle-row${tgFollowUps ? " on" : ""}`} onClick={() => setTgFollowUps((f) => !f)}>
                  <div>
                    <div className="nx-tg-toggle-title">Smart follow-ups</div>
                    <div className="nx-tg-toggle-desc">Allow reminders and scheduled digests on Telegram.</div>
                  </div>
                  <span className={`nx-tg-switch${tgFollowUps ? " on" : ""}`} aria-hidden="true"><span /></span>
                </button>
              </div>
            </div>

            {/* Dedicated Uninstall / Disconnect Zone (when connected) */}
            {tgConnected && (
              <div className="nx-tg-danger-card">
                <div className="nx-tg-danger-copy">
                  <div className="nx-tg-danger-title">
                    <Unplug size={15} /> Uninstall Telegram from NEXUS
                  </div>
                  <div className="nx-muted" style={{ fontSize: 12.2, lineHeight: 1.45 }}>
                    Removes your encrypted session from NEXUS immediately and stops all personal message actions. You can also revoke it anytime in Telegram → Settings → Devices.
                  </div>
                </div>
                <button className="nx-btn sm danger" disabled={tgUninstalling} onClick={() => setTgUninstallOpen(true)}>
                  <Trash2 size={13} /> Uninstall &amp; Disconnect
                </button>
              </div>
            )}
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
              {credEdit.kind !== "builtin" && (
                <CustomSelect
                  value={credType}
                  options={[
                    { value: "bearer", label: "Bearer Token", desc: "Authorization header" },
                    { value: "api_key", label: "API Key", desc: "Custom header" },
                    { value: "header", label: "Single Custom Header" },
                    { value: "headers", label: "Multiple Headers", desc: "Key: Value lines" },
                    { value: "oauth_client", label: "OAuth Client ID + Secret", desc: "Enterprise" }
                  ]}
                  onChange={(next) => setCredType(next as any)}
                  ariaLabel="Auth type"
                />
              )}
              {credEdit.kind !== "builtin" && (credType === "api_key" || credType === "header") && (
                <input className="nx-input" placeholder="Header name (e.g. X-API-Key)" value={credHeader} onChange={(e) => setCredHeader(e.target.value)} />
              )}
              {credEdit.kind !== "builtin" && credType === "headers" ? (
                <textarea className="nx-textarea" rows={3} style={{ fontFamily: "var(--font-mono)", fontSize: 12 }} placeholder={"X-API-Key: sk-...\nX-Workspace: main"} value={credVal} onChange={(e) => setCredVal(e.target.value)} />
              ) : credEdit.kind !== "builtin" && credType === "oauth_client" ? (
                <>
                  <input className="nx-input" placeholder="OAuth Client ID…" value={credVal} onChange={(e) => setCredVal(e.target.value)} />
                  <input className="nx-input" type="password" placeholder="OAuth Client Secret (optional)…" value={credSecret} onChange={(e) => setCredSecret(e.target.value)} />
                </>
              ) : (
                <input className="nx-input" type="password" placeholder="Paste secret token / API key…" value={credVal} onChange={(e) => setCredVal(e.target.value)} />
              )}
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
              <div className="nx-row" style={{ justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
                <button className="nx-btn sm" onClick={() => setSetupModal(null)}>Close</button>
                {setupModal.canUseToken && setupModal.id ? (
                  <button
                    className="nx-btn sm primary"
                    onClick={() => {
                      const targetId = setupModal.id!;
                      const targetName = setupModal.name;
                      setSetupModal(null);
                      openBuiltinTokenModal(targetId, targetName);
                    }}
                  >
                    <KeyRound size={12} /> Connect with Token / API Key
                  </button>
                ) : (
                  <button className="nx-btn sm primary" onClick={() => { setSetupModal(null); setTab("custom"); }}>
                    Open Custom MCP
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Telegram Uninstall / Disconnect Confirmation Modal */}
      {tgUninstallOpen && (
        <div className="nx-modal-bg" onClick={() => { if (!tgUninstalling) setTgUninstallOpen(false); }}>
          <div className="nx-modal nx-tg-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Uninstall Telegram">
            <div className="nx-tg-modal-head">
              <div className="nx-row-nowrap" style={{ gap: 11 }}>
                <div className="nx-tg-logo-ring sm">
                  <ConnectorLogo id="telegram" name="Telegram" size={30} />
                </div>
                <div>
                  <strong style={{ fontSize: 15 }}>Uninstall Telegram?</strong>
                  <div className="nx-muted" style={{ fontSize: 12 }}>Disconnect personal session from NEXUS</div>
                </div>
              </div>
              <button className="nx-icon-btn" disabled={tgUninstalling} onClick={() => setTgUninstallOpen(false)} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className="nx-tg-modal-body">
              <p className="nx-tg-modal-lead">
                Disconnecting removes your linked Telegram account from your NEXUS vault immediately.
              </p>
              <ul className="nx-tg-modal-list">
                <li>
                  <Trash2 size={13.5} />
                  <span>Deletes your encrypted Telegram session token from NEXUS.</span>
                </li>
                <li>
                  <Unplug size={13.5} />
                  <span>Stops chat reads, sends, and personal Telegram actions.</span>
                </li>
                <li>
                  <ShieldCheck size={13.5} />
                  <span>Tip: Also end the session under Telegram → <strong>Settings → Devices</strong> for full revocation.</span>
                </li>
              </ul>
              <div className="nx-tg-modal-foot">
                <button className="nx-btn sm" disabled={tgUninstalling} onClick={() => setTgUninstallOpen(false)}>
                  Cancel
                </button>
                <button className="nx-btn sm danger solid" disabled={tgUninstalling} onClick={() => void tgDisconnect()}>
                  {tgUninstalling ? <><RefreshCw size={13} className="nx-spin" /> Uninstalling…</> : <><Trash2 size={13} /> Disconnect Telegram</>}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
