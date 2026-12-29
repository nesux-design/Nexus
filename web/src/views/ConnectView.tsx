import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2, ExternalLink, KeyRound, MessageSquare, Plug, Plus, RefreshCw,
  Search, Send, ShieldAlert, Trash2, Unplug, Wrench, X, Zap
} from "lucide-react";
import { api } from "../lib/api";
import type { ToastFn } from "../lib/types";
import { ConnectorLogo } from "../components/ConnectorLogo";

interface Props {
  toast: ToastFn;
  onRunInChat?: (prompt: string) => void;
  refreshSignal?: number;
}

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

export function ConnectView({ toast, onRunInChat, refreshSignal = 0 }: Props) {
  const [tab, setTab] = useState<"mcp" | "plugins" | "custom" | "telegram">("mcp");
  const [mcpList, setMcpList] = useState<any[]>([]);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpFilter, setMcpFilter] = useState("");
  const [category, setCategory] = useState("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toolsModal, setToolsModal] = useState<{ connector: string; name: string; isCustom?: boolean; data: any; loading: boolean } | null>(null);
  const [toolCallResult, setToolCallResult] = useState<{ tool: string; result: any } | null>(null);
  const [plugins, setPlugins] = useState<any[]>([]);
  const [customs, setCustoms] = useState<any[]>([]);
  const [customLoading, setCustomLoading] = useState(false);

  // Custom MCP add form
  const [cName, setCName] = useState("");
  const [cUrl, setCUrl] = useState("");
  const [cAuthType, setCAuthType] = useState<"auto" | "bearer" | "api_key" | "header" | "none">("auto");
  const [cAuthHeader, setCAuthHeader] = useState("X-API-Key");
  const [cAuthVal, setCAuthVal] = useState("");
  const [addingCustom, setAddingCustom] = useState(false);

  // Custom MCP edit-credentials modal
  const [credEdit, setCredEdit] = useState<{ id: string; name: string } | null>(null);
  const [credType, setCredType] = useState<"bearer" | "api_key" | "header">("bearer");
  const [credHeader, setCredHeader] = useState("X-API-Key");
  const [credVal, setCredVal] = useState("");

  // Telegram
  const [tgOut, setTgOut] = useState("");
  const [tgHandle, setTgHandle] = useState("");
  const [tgQuiet, setTgQuiet] = useState(true);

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
    const d = await api({ action: "integration_status" });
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
    const d = await api({ action: "mcp_custom_list" });
    setCustomLoading(false);
    if (d && d.success === false) {
      toast(d.error || "Failed to load custom MCPs", "err");
      return;
    }
    setCustoms(d.servers || d.connectors || d.items || []);
  };

  useEffect(() => {
    void loadMcp();
    void loadCustoms();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSignal]);

  const startMcpOAuth = async (c: any) => {
    const id = c.id || c.name;
    setBusyId(id);
    const d = await api({ action: "mcp_oauth_start", connector: id });
    setBusyId(null);
    const url = d.authorize_url || d.url || d.location;
    if (url) {
      toast(`Redirecting to ${cleanName(c)}…`, "ok");
      window.location.href = url;
    } else {
      toast(d.error || d.message || `OAuth unavailable for ${cleanName(c)}`, "err");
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

  const openToolsModal = async (connector: string, name: string, isCustom = false) => {
    setToolCallResult(null);
    setToolsModal({ connector, name, isCustom, data: null, loading: true });
    const d = await api({ action: isCustom ? "mcp_custom_tools_list" : "mcp_tools_list", connector, id: connector });
    setToolsModal({ connector, name, isCustom, data: d, loading: false });
    if (d?.oauth_required) toast(`Connect ${name} first to inspect live tools`, "info");
  };

  const runToolTest = async (toolName: string) => {
    if (!toolsModal) return;
    setToolCallResult({ tool: toolName, result: { loading: true } });
    const d = await api({
      action: toolsModal.isCustom ? "mcp_custom_tools_call" : "mcp_tools_call",
      connector: toolsModal.connector,
      id: toolsModal.connector,
      name: toolName,
      arguments: {}
    });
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

  // Organize connectors cleanly like ChatGPT's Apps directory (hide local non-MCP stubs behind OAuth Plugins)
  const { visibleConnectors, connectedApps, pluginOnlyCount } = useMemo(() => {
    const q = mcpFilter.trim().toLowerCase();
    const remoteOrReal = mcpList.filter((c) => !c.usePlugin);
    const pluginOnly = mcpList.filter((c) => c.usePlugin);
    const conn = remoteOrReal.filter((c) => c.connected);
    const filtered = remoteOrReal
      .filter((c) => {
        if (category === "connected") return Boolean(c.connected);
        if (category === "featured") return Boolean(c.featured);
        if (category !== "all") return c.category === category;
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
    return Array.isArray(d.tools) ? d.tools : Array.isArray(d.result?.tools) ? d.result.tools : [];
  }, [toolsModal]);

  return (
    <div className="nx-page">
      <div className="nx-page-inner">
        <div className="nx-page-header" style={{ alignItems: "flex-start" }}>
          <div>
            <h1 className="nx-page-title">Apps &amp; Connectors</h1>
            <p className="nx-page-desc">Connect official MCP apps, direct OAuth plugins, or your own remote MCP server to use live in chat.</p>
          </div>
          <div className="nx-row-nowrap" style={{ gap: 8 }}>
            <span className={`nx-conn-pill${connectedApps.length > 0 ? " on" : ""}`}>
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
            OAuth Plugins{(plugins.length || pluginOnlyCount) ? ` (${plugins.length || pluginOnlyCount})` : ""}
          </button>
          <button className={`nx-subtab${tab === "telegram" ? " active" : ""}`} onClick={() => setTab("telegram")}>
            Telegram Bot
          </button>
        </div>

        {tab === "mcp" && (
          <div className="nx-col" style={{ gap: 16 }}>
            {/* Search & ChatGPT-style category pills */}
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

            {/* Active Connected Spotlight */}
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
                            <Wrench size={12} /> Tools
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

            {/* Full Directory */}
            {mcpLoading && !mcpList.length ? (
              <div className="nx-empty">Loading apps directory…</div>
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
                              <Wrench size={12} /> Tools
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
                              <Wrench size={12} /> Tools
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
            {/* Clear 3-step Custom MCP guide */}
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
                    <div className="nx-muted" style={{ fontSize: 12 }}>Any Streamable HTTP MCP endpoint (e.g. <code>https://mcp.example.com/mcp</code>).</div>
                  </div>
                </div>
                <div className="nx-guide-step">
                  <span className="nx-guide-num">2</span>
                  <div>
                    <div className="nx-guide-title">Choose Auth</div>
                    <div className="nx-muted" style={{ fontSize: 12 }}>Auto-detects OAuth 2.1 DCR, or paste a Bearer token / custom header API key.</div>
                  </div>
                </div>
                <div className="nx-guide-step">
                  <span className="nx-guide-num">3</span>
                  <div>
                    <div className="nx-guide-title">Test &amp; Use</div>
                    <div className="nx-muted" style={{ fontSize: 12 }}>Click <strong>Test Tools</strong> to verify live RPC tools, then call them from chat.</div>
                  </div>
                </div>
              </div>
            </div>

            {/* Full Add Custom MCP Form */}
            <div className="nx-panel" style={{ gap: 12 }}>
              <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 7, fontSize: 14.5 }}>
                <Plug size={15} color="var(--accent)" /> Add Remote MCP Server
              </h3>
              <div className="nx-grid-2" style={{ gap: 10 }}>
                <input
                  className="nx-input"
                  placeholder="Display name (e.g. My Notion / DeepWiki)"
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
                  style={{ minWidth: 200, maxWidth: 260 }}
                  value={cAuthType}
                  onChange={(e) => setCAuthType(e.target.value as any)}
                >
                  <option value="auto">Auto-detect OAuth</option>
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

            {/* Saved Custom MCP List */}
            {customs.length === 0 ? (
              <div className="nx-empty">
                No custom MCP servers added yet. Try a public HTTPS MCP server (like <code>https://mcp.deepwiki.com/mcp</code>) with <strong>No Auth</strong> to test instantly!
              </div>
            ) : (
              <div className="nx-apps-grid">
                {customs.map((s) => (
                  <div className={`nx-app-card${s.connected ? " connected" : ""}`} key={s.id || s.name}>
                    <div className="nx-app-card-head">
                      <ConnectorLogo id={`custom:${s.id}`} name={s.name} logoUrl={s.logoUrl} mcpUrl={s.url || s.mcpUrl} size={40} />
                      <div className="nx-app-card-meta">
                        <div className="nx-app-card-title">{s.name}</div>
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
                        <Wrench size={12} /> Test Tools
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
              <button className="nx-btn sm primary" onClick={() => void loadPlugins()}><RefreshCw size={13} /> Refresh</button>
            </div>
            <p className="nx-muted" style={{ fontSize: 12.5, margin: 0 }}>
              Direct OAuth integrations hosted on NEXUS (for apps like Canva, Discord, Spotify, Gmail, GitHub, and Notion).
            </p>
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
          </div>
        )}

        {tab === "telegram" && (
          <div className="nx-panel">
            <div className="nx-row-nowrap" style={{ gap: 10 }}>
              <ConnectorLogo id="telegram" name="Telegram" size={38} />
              <div>
                <h3 style={{ margin: 0 }}>Telegram Smart @Bot Bridge</h3>
                <div className="nx-muted" style={{ fontSize: 12 }}>Connect your Telegram bridge worker for live messaging &amp; reminders.</div>
              </div>
            </div>
            <div className="nx-row">
              <input className="nx-input" style={{ flex: 1 }} placeholder="Bot handle (e.g. nexus_ai_bot)" value={tgHandle} onChange={(e) => setTgHandle(e.target.value)} />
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
        )}
      </div>

      {/* Interactive Tools Drawer / Modal */}
      {toolsModal && (
        <div className="nx-modal-bg" onClick={() => setToolsModal(null)}>
          <div className="nx-modal" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Connector tools">
            <div className="nx-row-nowrap" style={{ justifyContent: "space-between", padding: "14px 16px", borderBottom: "1px solid var(--border)" }}>
              <div className="nx-row-nowrap" style={{ gap: 10, minWidth: 0 }}>
                <ConnectorLogo id={toolsModal.isCustom ? `custom:${toolsModal.connector}` : toolsModal.connector} name={toolsModal.name} size={34} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 650, fontSize: 15 }}>{toolsModal.name} Tools</div>
                  <div className="nx-muted" style={{ fontSize: 12 }}>
                    {toolsModal.loading ? "Inspecting live MCP endpoint…" : toolsList.length ? `${toolsList.length} live tool${toolsList.length === 1 ? "" : "s"} available` : "Authorization or setup needed"}
                  </div>
                </div>
              </div>
              <button className="nx-icon-btn" onClick={() => setToolsModal(null)}><X size={16} /></button>
            </div>

            <div className="nx-modal-list" style={{ padding: 14, gap: 10, display: "flex", flexDirection: "column" }}>
              {toolsModal.loading ? (
                <div className="nx-empty">Connecting to {toolsModal.name}…</div>
              ) : toolsModal.data?.oauth_required ? (
                <div className="nx-auth-app-card">
                  <div className="nx-auth-app-title">Authorize {toolsModal.name} to list tools</div>
                  <div className="nx-auth-app-sub">Once authorized, you&apos;ll return automatically and all live tools will unlock here and in chat.</div>
                  {toolsModal.data.authorize_url && (
                    <a href={toolsModal.data.authorize_url} className="nx-btn primary sm" style={{ alignSelf: "flex-start", textDecoration: "none" }}>
                      <ExternalLink size={13} /> Connect {toolsModal.name}
                    </a>
                  )}
                </div>
              ) : toolsList.length > 0 ? (
                <>
                  {toolCallResult && (
                    <div className="nx-item-card" style={{ gap: 6 }}>
                      <div className="nx-row-nowrap" style={{ justifyContent: "space-between" }}>
                        <strong style={{ fontSize: 12.5 }}>Result: {toolCallResult.tool}</strong>
                        <button className="nx-chip" onClick={() => setToolCallResult(null)}>Clear</button>
                      </div>
                      <pre className="nx-pre" style={{ maxHeight: 160 }}>{JSON.stringify(toolCallResult.result, null, 2)}</pre>
                    </div>
                  )}
                  {toolsList.map((t: any, idx: number) => {
                    const reqParams = Array.isArray(t.inputSchema?.required) ? t.inputSchema.required : [];
                    return (
                      <div className="nx-tool-row" key={t.name || idx}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="nx-row" style={{ gap: 6 }}>
                            <code className="nx-tool-name">{t.name}</code>
                            {reqParams.length > 0 && <span className="nx-status-tag subtle">Requires: {reqParams.join(", ")}</span>}
                          </div>
                          {t.description && (
                            <div className="nx-muted" style={{ fontSize: 12.2, marginTop: 3, lineHeight: 1.4 }}>{String(t.description).slice(0, 180)}</div>
                          )}
                        </div>
                        <div className="nx-row-nowrap" style={{ gap: 6, flexShrink: 0 }}>
                          {reqParams.length === 0 && (
                            <button className="nx-btn sm" onClick={() => void runToolTest(t.name)}>Test</button>
                          )}
                          {onRunInChat && (
                            <button
                              className="nx-btn sm primary"
                              onClick={() => {
                                setToolsModal(null);
                                onRunInChat(`Use ${toolsModal.name} tool "${t.name}"`);
                              }}
                            >
                              Try
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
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
    </div>
  );
}
