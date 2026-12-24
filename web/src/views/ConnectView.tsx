import { useEffect, useState } from "react";
import { ExternalLink, Plug, Plus, RefreshCw, Search, Send, Trash2, Wrench } from "lucide-react";
import { api } from "../lib/api";
import type { ToastFn } from "../lib/types";

export function ConnectView({ toast }: { toast: ToastFn }) {
  const [tab, setTab] = useState<"mcp" | "plugins" | "custom" | "telegram">("mcp");
  const [mcpList, setMcpList] = useState<any[]>([]);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpFilter, setMcpFilter] = useState("");
  const [toolsPreview, setToolsPreview] = useState<{ connector: string; data: any } | null>(null);
  const [plugins, setPlugins] = useState<any[]>([]);
  const [customs, setCustoms] = useState<any[]>([]);
  const [cName, setCName] = useState("");
  const [cUrl, setCUrl] = useState("");
  const [tgOut, setTgOut] = useState("");
  const [tgHandle, setTgHandle] = useState("");
  const [tgQuiet, setTgQuiet] = useState(true);

  const loadMcp = async () => {
    setMcpLoading(true);
    const d = await api({ action: "mcp_connectors" });
    setMcpLoading(false);
    if (d && d.success === false && !d.connectors) {
      toast(d.error || "Failed to load MCP connectors", "err");
      return;
    }
    setMcpList(d.connectors || d.items || []);
  };
  useEffect(() => {
    void loadMcp();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadPlugins = async () => {
    const d = await api({ action: "integration_status" });
    if (d && d.success === false && !d.integrations) {
      toast(d.error || "Failed to load plugins", "err");
      return;
    }
    const raw = d.integrations || d.providers || d.status || {};
    setPlugins(Array.isArray(raw) ? raw : Object.entries(raw).map(([k, v]: any) => ({ id: k, ...(typeof v === "object" ? v : { connected: !!v }) })));
  };
  const loadCustoms = async () => {
    const d = await api({ action: "mcp_custom_list" });
    if (d && d.success === false) {
      toast(d.error || "Failed to load custom MCPs", "err");
      return;
    }
    setCustoms(d.servers || d.connectors || d.items || []);
  };

  const startMcpOAuth = async (id: string) => {
    const d = await api({ action: "mcp_oauth_start", connector: id });
    const url = d.authorize_url || d.url || d.location;
    if (url) {
      window.open(url, "_blank", "noopener,noreferrer");
      toast(`Opened OAuth for ${id}`, "ok");
    } else {
      toast(d.error || d.message || `OAuth unavailable for ${id}`, "err");
    }
  };

  const listTools = async (id: string) => {
    toast(`Inspecting ${id} tools…`);
    const d = await api({ action: "mcp_tools_list", connector: id });
    setToolsPreview({ connector: id, data: d });
    if (d?.oauth_required) toast(`Authorize ${id} first to list tools`, "info");
  };

  const connectPlugin = async (id: string) => {
    const d = await api({ action: "integration_connect", provider: id, app: id });
    const url = d.authUrl || d.authorize_url || d.url;
    if (url) {
      window.open(url, "_blank", "noopener,noreferrer");
      toast(`Opened OAuth for ${id}`, "ok");
    } else {
      toast(d.error || d.message || `${id} unavailable`, "err");
    }
  };

  const filteredMcp = mcpFilter.trim()
    ? mcpList.filter((c) => `${c.id} ${c.displayName || ""} ${c.name || ""} ${c.description || ""} ${c.category || ""}`.toLowerCase().includes(mcpFilter.toLowerCase()))
    : mcpList;

  return (
    <div className="nx-page">
      <div className="nx-page-inner">
        <div className="nx-page-header">
          <div>
            <h1 className="nx-page-title">Connect</h1>
            <p className="nx-page-desc">Link MCP Gateway servers, direct OAuth apps, custom remote MCP endpoints, and your Telegram Bot.</p>
          </div>
        </div>

        <div className="nx-subtabs">
          <button className={`nx-subtab${tab === "mcp" ? " active" : ""}`} onClick={() => { setTab("mcp"); void loadMcp(); }}>MCP Connectors</button>
          <button className={`nx-subtab${tab === "plugins" ? " active" : ""}`} onClick={() => { setTab("plugins"); void loadPlugins(); }}>OAuth Plugins</button>
          <button className={`nx-subtab${tab === "custom" ? " active" : ""}`} onClick={() => { setTab("custom"); void loadCustoms(); }}>Custom MCP</button>
          <button className={`nx-subtab${tab === "telegram" ? " active" : ""}`} onClick={() => setTab("telegram")}>Telegram Bot</button>
        </div>

        {tab === "mcp" && (
          <div className="nx-panel">
            <div className="nx-row" style={{ justifyContent: "space-between" }}>
              <h3><Plug size={15} color="var(--accent)" /> MCP Gateway Connectors ({filteredMcp.length})</h3>
              <div className="nx-row" style={{ gap: 8 }}>
                <div className="nx-row-nowrap" style={{ position: "relative" }}>
                  <Search size={13} style={{ position: "absolute", left: 10, color: "var(--text-muted)" }} />
                  <input className="nx-input" style={{ paddingLeft: 30, width: 190 }} placeholder="Filter connectors…" value={mcpFilter} onChange={(e) => setMcpFilter(e.target.value)} />
                </div>
                <button className="nx-btn sm primary" disabled={mcpLoading} onClick={() => void loadMcp()}>
                  <RefreshCw size={13} /> {mcpLoading ? "Loading…" : "Refresh"}
                </button>
              </div>
            </div>
            {toolsPreview && (
              <div className="nx-item-card">
                <div className="nx-row" style={{ justifyContent: "space-between" }}>
                  <strong>Tools for {toolsPreview.connector}</strong>
                  <button className="nx-chip" onClick={() => setToolsPreview(null)}>Close</button>
                </div>
                <pre className="nx-pre">{JSON.stringify(toolsPreview.data, null, 2)}</pre>
              </div>
            )}
            {mcpLoading && !mcpList.length ? (
              <div className="nx-empty">Loading 35+ MCP connectors…</div>
            ) : (
              <div className="nx-grid-3">
                {filteredMcp.map((c) => {
                  const id = c.id || c.name;
                  return (
                    <div className="nx-item-card" key={id}>
                      <div className="nx-row" style={{ justifyContent: "space-between" }}>
                        <strong>{c.displayName || c.name || id}</strong>
                        <span className={`nx-badge${c.connected ? " ok" : ""}`}>{c.connected ? "Connected" : c.authType || "OAuth"}</span>
                      </div>
                      <div className="nx-muted" style={{ fontSize: 12 }}>{c.description || c.category || id}</div>
                      <div className="nx-row" style={{ marginTop: "auto", gap: 6 }}>
                        <button className="nx-btn sm" onClick={() => void startMcpOAuth(id)}>
                          <ExternalLink size={12} /> {c.connected ? "Reconnect" : "Connect"}
                        </button>
                        <button className="nx-btn sm" onClick={() => void listTools(id)}>
                          <Wrench size={12} /> Tools
                        </button>
                      </div>
                    </div>
                  );
                })}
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
            <div className="nx-grid-3">
              {plugins.map((p) => (
                <div className="nx-item-card" key={p.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong style={{ textTransform: "capitalize" }}>{p.name || p.id}</strong>
                    <span className={`nx-badge${p.connected ? " ok" : ""}`}>{p.connected ? "Live" : "Disconnected"}</span>
                  </div>
                  <div className="nx-row">
                    <button className="nx-btn sm" onClick={() => void connectPlugin(p.id)}>Connect</button>
                    {p.connected && (
                      <button className="nx-btn sm danger" onClick={() => api({ action: "integration_disconnect", provider: p.id, app: p.id }).then(() => void loadPlugins())}>Disconnect</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "custom" && (
          <div className="nx-panel">
            <h3>Add Custom Remote MCP Server</h3>
            <div className="nx-row">
              <input className="nx-input" style={{ flex: 1 }} placeholder="Server name" value={cName} onChange={(e) => setCName(e.target.value)} />
              <input className="nx-input" style={{ flex: 2 }} placeholder="https://your-mcp.example.com/mcp" value={cUrl} onChange={(e) => setCUrl(e.target.value)} />
              <button className="nx-btn primary" onClick={async () => {
                if (!cName.trim() || !cUrl.trim()) return toast("Name and URL required", "err");
                const d = await api({ action: "mcp_custom_add", name: cName.trim(), url: cUrl.trim(), mcpUrl: cUrl.trim() });
                toast(d.success !== false ? "Custom MCP added" : d.error || "Failed", d.success !== false ? "ok" : "err");
                if (d.success !== false) { setCName(""); setCUrl(""); void loadCustoms(); }
              }}><Plus size={14} /> Add</button>
              <button className="nx-btn" onClick={() => void loadCustoms()}>Refresh</button>
            </div>
            {customs.map((s) => (
              <div className="nx-item-card" key={s.id || s.name}>
                <div className="nx-row" style={{ justifyContent: "space-between" }}>
                  <strong>{s.name}</strong>
                  <button className="nx-icon-btn" onClick={() => api({ action: "mcp_custom_delete", id: s.id }).then(() => void loadCustoms())}><Trash2 size={14} /></button>
                </div>
                <div className="nx-muted">{s.url || s.mcpUrl}</div>
              </div>
            ))}
          </div>
        )}

        {tab === "telegram" && (
          <div className="nx-panel">
            <h3><Send size={15} color="var(--accent)" /> Telegram Smart @Bot Config &amp; Status</h3>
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
    </div>
  );
}
