import { useEffect, useState } from "react";
import { Activity, CreditCard, KeyRound, RefreshCw, Shield } from "lucide-react";
import { api, getJson, loadCredentials, saveCredentials } from "../lib/api";
import type { ClientCredentials, QuotaSummary, ToastFn } from "../lib/types";

interface Props {
  quota: QuotaSummary | null;
  onRefreshQuota: () => void;
  serifProse: boolean;
  setSerifProse: (v: boolean) => void;
  theme: "dark" | "light";
  toggleTheme: () => void;
  toast: ToastFn;
}

export function SettingsView({ quota, onRefreshQuota, serifProse, setSerifProse, theme, toggleTheme, toast }: Props) {
  const [tab, setTab] = useState<"plans" | "auth" | "diag" | "admin">("plans");
  const [creds, setCreds] = useState<ClientCredentials>(loadCredentials());
  const [customInstr, setCustomInstr] = useState("");
  const [selfTest, setSelfTest] = useState<any>(null);
  const [health, setHealth] = useState<any>(null);
  const [adminOut, setAdminOut] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api({ action: "get_custom_instructions" })
      .then((d) => {
        if (typeof d.instructions === "string") setCustomInstr(d.instructions);
      })
      .catch(() => {});
  }, []);

  const runSelfTest = async () => {
    setBusy(true);
    const [h, st] = await Promise.all([
      getJson("/health").catch((e) => ({ success: false, error: e?.message || "Health check failed" })),
      api({ action: "self_test" })
    ]);
    setHealth(h);
    setSelfTest(st);
    setBusy(false);
    if (st && st.success === false) {
      toast(st.error || "Self-test failed", "err");
    } else {
      toast("Live diagnostics complete", "ok");
    }
  };

  const meterPct = (used = 0, limit = 1) => (limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0);

  return (
    <div className="nx-page">
      <div className="nx-page-inner">
        <div className="nx-page-header">
          <div>
            <h1 className="nx-page-title">Plans, Auth &amp; Diagnostics</h1>
            <p className="nx-page-desc">Rolling 5h quotas, credentials, reading preferences, 14/14 self-test, and cryptographic admin console.</p>
          </div>
        </div>

        <div className="nx-subtabs">
          <button className={`nx-subtab${tab === "plans" ? " active" : ""}`} onClick={() => setTab("plans")}>Quotas &amp; Plans</button>
          <button className={`nx-subtab${tab === "auth" ? " active" : ""}`} onClick={() => setTab("auth")}>Account &amp; Style</button>
          <button className={`nx-subtab${tab === "diag" ? " active" : ""}`} onClick={() => setTab("diag")}>Live Diagnostics</button>
          <button className={`nx-subtab${tab === "admin" ? " active" : ""}`} onClick={() => setTab("admin")}>Admin Console</button>
        </div>

        {tab === "plans" && (
          <div className="nx-col" style={{ gap: 14 }}>
            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                <h3><CreditCard size={15} color="var(--accent)" /> Live Usage Windows</h3>
                <button className="nx-btn sm" onClick={onRefreshQuota}><RefreshCw size={13} /> Refresh</button>
              </div>
              <div className="nx-grid-3">
                <div className="nx-item-card">
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <span className="nx-muted">Rolling 5h Messages</span>
                    <strong>{quota?.rolling5h?.used ?? 0} / {quota?.rolling5h?.limit ?? 20}</strong>
                  </div>
                  <div className={`nx-progress${meterPct(quota?.rolling5h?.used, quota?.rolling5h?.limit) > 80 ? " warn" : ""}`}>
                    <i style={{ width: `${meterPct(quota?.rolling5h?.used, quota?.rolling5h?.limit)}%` }} />
                  </div>
                </div>
                <div className="nx-item-card">
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <span className="nx-muted">Weekly Messages</span>
                    <strong>{quota?.weekly?.used ?? 0} / {quota?.weekly?.limit ?? 200}</strong>
                  </div>
                  <div className="nx-progress ok">
                    <i style={{ width: `${meterPct(quota?.weekly?.used, quota?.weekly?.limit)}%` }} />
                  </div>
                </div>
                <div className="nx-item-card">
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <span className="nx-muted">Monthly Credits</span>
                    <strong>{quota?.credits?.used ?? 0} / {quota?.credits?.totalAvailable ?? quota?.credits?.monthlyAllowance ?? 60}</strong>
                  </div>
                  <div className="nx-progress">
                    <i style={{ width: `${meterPct(quota?.credits?.used, quota?.credits?.totalAvailable || quota?.credits?.monthlyAllowance || 60)}%` }} />
                  </div>
                </div>
              </div>
            </div>

            <div className="nx-grid-2">
              {(quota?.plans || []).map((p) => (
                <div className="nx-panel" key={p.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <h3>{p.name}</h3>
                    {p.savingsPercent ? <span className="nx-badge ok">Save {p.savingsPercent}%</span> : null}
                  </div>
                  <div style={{ fontSize: 22, fontWeight: 650 }}>₹{p.priceMonthlyInr}<span className="nx-muted">/mo</span></div>
                  <div className="nx-muted">
                    {p.rolling5hMessages} msgs / 5h · {p.weeklyMessages} weekly · {p.monthlyCredits} credits/mo
                    {p.marketBenchmark ? ` · vs ${p.marketBenchmark}` : ""}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "auth" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><KeyRound size={15} color="var(--accent)" /> Client Credentials</h3>
              <p className="nx-muted" style={{ margin: 0 }}>Stored only in browser localStorage. Admin routes strictly require cryptographic X-Admin-Token.</p>
              <input className="nx-input" placeholder="X-User-ID" value={creds.userId} onChange={(e) => setCreds({ ...creds, userId: e.target.value })} />
              <input className="nx-input" placeholder="X-API-Key" value={creds.apiKey} onChange={(e) => setCreds({ ...creds, apiKey: e.target.value })} />
              <input className="nx-input" type="password" placeholder="X-Admin-Token (optional)" value={creds.adminToken} onChange={(e) => setCreds({ ...creds, adminToken: e.target.value })} />
              <button className="nx-btn primary" onClick={() => { saveCredentials(creds); onRefreshQuota(); toast("Credentials saved locally", "ok"); }}>Save &amp; Sync</button>
            </div>
            <div className="nx-panel">
              <h3>Appearance &amp; Custom Instructions</h3>
              <div className="nx-row">
                <button className={`nx-chip${theme === "dark" ? " active" : ""}`} onClick={() => theme !== "dark" && toggleTheme()}>Obsidian Dark (Grok)</button>
                <button className={`nx-chip${theme === "light" ? " active" : ""}`} onClick={() => theme !== "light" && toggleTheme()}>Warm Parchment (Claude)</button>
                <button className={`nx-chip${serifProse ? " active" : ""}`} onClick={() => setSerifProse(!serifProse)}>Editorial Serif Prose {serifProse ? "ON" : "OFF"}</button>
              </div>
              <textarea className="nx-textarea" rows={4} placeholder="Default instructions for every chat (e.g. Reply in concise Hinglish with code examples)…" value={customInstr} onChange={(e) => setCustomInstr(e.target.value)} />
              <button className="nx-btn primary" onClick={() => api({ action: "set_custom_instructions", instructions: customInstr }).then(() => toast("Custom instructions saved", "ok"))}>Save Instructions</button>
            </div>
          </div>
        )}

        {tab === "diag" && (
          <div className="nx-panel">
            <div className="nx-row" style={{ justifyContent: "space-between" }}>
              <h3><Activity size={15} color="var(--accent)" /> Live Backend Health &amp; Self-Test</h3>
              <button className="nx-btn primary sm" disabled={busy} onClick={() => void runSelfTest()}>
                {busy ? "Running…" : "Run 14/14 Self-Test"}
              </button>
            </div>
            {health && <pre className="nx-pre">{JSON.stringify(health, null, 2)}</pre>}
            {selfTest && <pre className="nx-pre">{JSON.stringify(selfTest, null, 2)}</pre>}
            {!health && !selfTest && <div className="nx-empty">Run live self-test to verify LLMs, KV, D1, Vectorize, photo search, and bindings right from the UI.</div>}
          </div>
        )}

        {tab === "admin" && (
          <div className="nx-panel">
            <h3><Shield size={15} color="var(--accent)" /> Cryptographic Admin Console</h3>
            <p className="nx-muted" style={{ margin: 0 }}>Spoofed X-User-ID headers are always rejected with 403. Provide a valid X-Admin-Token in Account &amp; Style.</p>
            <div className="nx-row">
              <button className="nx-btn sm" onClick={() => api({ action: "admin_security_events" }).then((d) => setAdminOut(JSON.stringify(d, null, 2)))}>Security Events</button>
              <button className="nx-btn sm" onClick={() => api({ action: "admin_audit_list" }).then((d) => setAdminOut(JSON.stringify(d, null, 2)))}>Audit Log</button>
              <button className="nx-btn sm" onClick={() => api({ action: "feature_flags" }).then((d) => setAdminOut(JSON.stringify(d, null, 2)))}>Feature Flags</button>
            </div>
            {adminOut && <pre className="nx-pre">{adminOut}</pre>}
          </div>
        )}
      </div>
    </div>
  );
}
