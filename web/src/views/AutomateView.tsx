import { useEffect, useState } from "react";
import {
  Bell, Bot, Check, Clock, Download, MessageSquare, Pause, Play, Plus, RefreshCw,
  ShieldAlert, Sparkles, Trash2, Users, Workflow, X
} from "lucide-react";
import { api, downloadTextFile } from "../lib/api";
import { requestConfirm } from "../lib/confirm";
import type { ToastFn } from "../lib/types";
import { Markdown } from "../components/Markdown";
import { AgentIcon } from "../components/AgentIcon";

interface SpecialistAgent {
  id: string;
  name: string;
  icon?: string;
  creator?: string;
  blurb?: string;
}

interface ReminderRecord {
  id: string;
  message?: string;
  text?: string;
  time?: number;
  timeIso?: string;
  delivered?: boolean;
  deliveredAt?: string;
}

function formatIST(ts?: number, iso?: string): string {
  const d = ts ? new Date(ts) : iso ? new Date(iso) : null;
  if (!d || isNaN(d.getTime())) return "Scheduled";
  try {
    return d.toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true
    }) + " IST";
  } catch {
    return d.toISOString().slice(0, 16).replace("T", " ");
  }
}

export function AutomateView({
  onRunInChat,
  toast
}: {
  onRunInChat?: (prompt: string) => void;
  toast: ToastFn;
}) {
  const [tab, setTab] = useState<"bots" | "skills" | "agents" | "reminders" | "outcomes" | "approvals">("bots");
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Bots
  const [bots, setBots] = useState<any[]>([]);
  const [bName, setBName] = useState("");
  const [bHandle, setBHandle] = useState("");
  const [bInstr, setBInstr] = useState("");
  const [botMsgs, setBotMsgs] = useState<Record<string, string>>({});
  const [bOut, setBOut] = useState("");
  const [bErr, setBErr] = useState<string | null>(null);

  // Skills & Packs
  const [skills, setSkills] = useState<any[]>([]);
  const [packs, setPacks] = useState<any[]>([]);
  const [skPrompt, setSkPrompt] = useState("");
  const [skName, setSkName] = useState("");
  const [skDesc, setSkDesc] = useState("");
  const [skInstr, setSkInstr] = useState("");
  const [skInputs, setSkInputs] = useState<Record<string, string>>({});
  const [skOut, setSkOut] = useState<{ name: string; text: string } | null>(null);
  const [skErr, setSkErr] = useState<string | null>(null);

  // Specialist Agents (8 built-in)
  const [agents, setAgents] = useState<SpecialistAgent[]>([]);
  const [agentInputs, setAgentInputs] = useState<Record<string, string>>({});
  const [agentOut, setAgentOut] = useState<{ name: string; text: string } | null>(null);
  const [agentErr, setAgentErr] = useState<string | null>(null);

  // Reminders
  const [reminders, setReminders] = useState<ReminderRecord[]>([]);
  const [remText, setRemText] = useState("");
  const [remErr, setRemErr] = useState<string | null>(null);

  // Outcomes & Dispatch
  const [goal, setGoal] = useState("");
  const [outMd, setOutMd] = useState("");
  const [dispTitle, setDispTitle] = useState("");
  const [dispGoal, setDispGoal] = useState("");
  const [dispatches, setDispatches] = useState<any[]>([]);
  const [dispErr, setDispErr] = useState<string | null>(null);

  // Approvals & Workflows
  const [approvals, setApprovals] = useState<any[]>([]);
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [wfName, setWfName] = useState("");
  const [wfSteps, setWfSteps] = useState("");
  const [wfOut, setWfOut] = useState("");

  const loadBots = async () => {
    setBErr(null);
    const d = await api({ action: "bot_list" });
    if (d?.success === false) {
      setBErr(d.error || "Failed to load bots");
      toast(d.error || "Failed to load bots", "err");
    }
    setBots(Array.isArray(d?.bots) ? d.bots : []);
  };

  const loadSkills = async () => {
    setSkErr(null);
    const [s, p] = await Promise.all([api({ action: "skill_list" }), api({ action: "agent_packs_list" })]);
    if (s?.success === false) setSkErr(s.error || "Failed to load skills");
    setSkills(Array.isArray(s?.skills) ? s.skills : []);
    setPacks(Array.isArray(p?.packs) ? p.packs : []);
  };

  const loadAgents = async () => {
    setAgentErr(null);
    const d = await api({ action: "agents_list" });
    if (d?.success === false) {
      setAgentErr(d.error || "Failed to load specialist agents");
      toast(d.error || "Failed to load agents", "err");
    }
    setAgents(Array.isArray(d?.catalog) ? d.catalog : []);
  };

  const loadReminders = async () => {
    setRemErr(null);
    const d = await api({ action: "reminder_list" });
    if (d?.success === false) {
      setRemErr(d.error || "Failed to load reminders");
      if (d?.code !== "USER_REQUIRED") toast(d.error || "Failed to load reminders", "err");
    }
    setReminders(Array.isArray(d?.reminders) ? d.reminders : []);
  };

  const loadDispatches = async () => {
    setDispErr(null);
    const d = await api({ action: "dispatch_list" });
    if (d?.success === false) {
      setDispErr(d.error || "Failed to load dispatches");
      toast(d.error || "Failed to load dispatches", "err");
    }
    setDispatches(Array.isArray(d?.jobs || d?.dispatches || d?.sessions) ? (d.jobs || d.dispatches || d.sessions) : []);
  };

  const loadApprovals = async () => {
    const [a, w] = await Promise.all([api({ action: "approvals_list" }), api({ action: "workflow_list" })]);
    setApprovals(Array.isArray(a?.approvals) ? a.approvals : []);
    setWorkflows(Array.isArray(w?.workflows) ? w.workflows : []);
  };

  useEffect(() => {
    void loadBots();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setQuickReminder = async (text: string, minutes?: number) => {
    setBusyKey("rem_add");
    setRemErr(null);
    const payload: Record<string, any> = { action: "reminder", message: text, text };
    if (minutes != null) payload.minutes = minutes;
    const d = await api(payload);
    setBusyKey(null);
    if (d?.success === false) {
      setRemErr(d.error || "Could not set reminder");
      toast(d.error || "Failed to set reminder", "err");
      return;
    }
    const mins = d?.inMinutes ?? minutes;
    toast(mins ? `Reminder set for ${mins}m from now` : (d?.response || "Reminder set"), "ok");
    setRemText("");
    void loadReminders();
  };

  return (
    <div className="nx-page">
      <div className="nx-page-inner">
        <div className="nx-page-header">
          <div>
            <h1 className="nx-page-title">Automate</h1>
            <p className="nx-page-desc">Custom @Bots, Skills 2.0, 8 Specialist Agents, Reminders, self-verifying Outcomes, Dispatch &amp; Workflows.</p>
          </div>
        </div>

        <div className="nx-subtabs">
          <button className={`nx-subtab${tab === "bots" ? " active" : ""}`} onClick={() => { setTab("bots"); void loadBots(); }}>@Bots</button>
          <button className={`nx-subtab${tab === "skills" ? " active" : ""}`} onClick={() => { setTab("skills"); void loadSkills(); }}>Skills &amp; Packs</button>
          <button className={`nx-subtab${tab === "agents" ? " active" : ""}`} onClick={() => { setTab("agents"); void loadAgents(); }}>Specialist Agents</button>
          <button className={`nx-subtab${tab === "reminders" ? " active" : ""}`} onClick={() => { setTab("reminders"); void loadReminders(); }}>Reminders</button>
          <button className={`nx-subtab${tab === "outcomes" ? " active" : ""}`} onClick={() => { setTab("outcomes"); void loadDispatches(); }}>Outcomes &amp; Dispatch</button>
          <button className={`nx-subtab${tab === "approvals" ? " active" : ""}`} onClick={() => { setTab("approvals"); void loadApprovals(); }}>Workflows &amp; Approvals</button>
        </div>

        {tab === "bots" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><Bot size={15} color="var(--accent)" /> Create Custom @Bot</h3>
              <input className="nx-input" placeholder="Bot name (e.g. SRE Reviewer)" value={bName} onChange={(e) => setBName(e.target.value)} />
              <input className="nx-input" placeholder="Handle (e.g. sre)" value={bHandle} onChange={(e) => setBHandle(e.target.value)} />
              <textarea className="nx-textarea" placeholder="Persona & strict system instructions…" value={bInstr} onChange={(e) => setBInstr(e.target.value)} />
              <button
                className="nx-btn primary"
                disabled={busyKey === "bot_create"}
                onClick={async () => {
                  if (!bName.trim() || !bInstr.trim()) return toast("Name and instructions required", "err");
                  setBusyKey("bot_create");
                  const d = await api({ action: "bot_create", name: bName.trim(), handle: bHandle.trim() || bName.toLowerCase().replace(/\s+/g, ""), instructions: bInstr.trim() });
                  setBusyKey(null);
                  toast(d.success !== false ? "Bot created" : d.error || "Failed", d.success !== false ? "ok" : "err");
                  if (d.success !== false) { setBName(""); setBHandle(""); setBInstr(""); void loadBots(); }
                }}
              >
                <Plus size={14} /> {busyKey === "bot_create" ? "Saving…" : "Save Bot"}
              </button>
            </div>
            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                <h3>My Bots ({bots.length})</h3>
                <button className="nx-btn sm" onClick={() => void loadBots()}><RefreshCw size={12} /> Refresh</button>
              </div>
              {bErr && <div className="nx-muted" style={{ color: "var(--err)", fontSize: 12.5 }}>{bErr}</div>}
              {bots.map((b) => (
                <div className="nx-item-card" key={b.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>{b.name} <span className="nx-badge">@{b.handle}</span></strong>
                    <div className="nx-row" style={{ gap: 4 }}>
                      {onRunInChat && (
                        <button className="nx-chip" onClick={() => onRunInChat(`@${b.handle} `)} title="Mention bot in Chat">
                          <MessageSquare size={11} /> Chat
                        </button>
                      )}
                      <button className="nx-chip" onClick={() => api({ action: "bot_history", botId: b.id, id: b.id }).then((d) => setBOut("```json\n" + JSON.stringify(d.history || d.versions || d, null, 2) + "\n```"))}>History</button>
                      <button className="nx-icon-btn" title="Delete bot" onClick={() => requestConfirm({
                        title: "Delete bot?",
                        description: `Delete bot "${b.name || b.id}" permanently?`,
                        confirmLabel: "Delete Bot",
                        onConfirm: async () => {
                          await api({ action: "bot_delete", botId: b.id, id: b.id });
                          toast("Deleted bot", "ok");
                          void loadBots();
                        }
                      })}><Trash2 size={14} /></button>
                    </div>
                  </div>
                  <div className="nx-muted">{b.instructions}</div>
                  <div className="nx-row">
                    <input
                      className="nx-input"
                      style={{ flex: 1 }}
                      placeholder={`Ask @${b.handle}…`}
                      value={botMsgs[b.id] || ""}
                      onChange={(e) => setBotMsgs((prev) => ({ ...prev, [b.id]: e.target.value }))}
                    />
                    <button
                      className="nx-btn sm primary"
                      disabled={busyKey === `bot_${b.id}`}
                      onClick={async () => {
                        const q = (botMsgs[b.id] || "").trim();
                        if (!q) return toast("Message required", "err");
                        setBusyKey(`bot_${b.id}`);
                        const d = await api({ action: "bot_chat", botId: b.id, message: q });
                        setBusyKey(null);
                        if (d?.response) {
                          setBOut(d.response);
                          setBotMsgs((prev) => ({ ...prev, [b.id]: "" }));
                        } else toast(d?.error || "Bot reply failed", "err");
                      }}
                    >
                      {busyKey === `bot_${b.id}` ? "…" : "Send"}
                    </button>
                  </div>
                </div>
              ))}
              {!bots.length && !bErr && <div className="nx-empty">Create your first specialized @Bot persona on the left.</div>}
              {bOut && <Markdown text={bOut} toast={toast} />}
            </div>
          </div>
        )}

        {tab === "skills" && (
          <div className="nx-col" style={{ gap: 14 }}>
            <div className="nx-grid-2">
              <div className="nx-panel">
                <h3><Sparkles size={15} color="var(--accent)" /> Generate Skill from Prompt</h3>
                <div className="nx-row">
                  <input className="nx-input" style={{ flex: 1 }} placeholder="Describe a reusable workflow skill…" value={skPrompt} onChange={(e) => setSkPrompt(e.target.value)} />
                  <button
                    className="nx-btn primary"
                    disabled={busyKey === "sk_gen"}
                    onClick={async () => {
                      if (!skPrompt.trim()) return toast("Describe the skill first", "err");
                      setBusyKey("sk_gen");
                      setSkErr(null);
                      const d = await api({ action: "skill_from_prompt", prompt: skPrompt.trim() });
                      setBusyKey(null);
                      if (d.success !== false) {
                        toast("Skill generated & saved", "ok");
                        setSkPrompt("");
                        void loadSkills();
                      } else {
                        setSkErr(d.error || "Generation failed");
                        toast(d.error || "Failed", "err");
                      }
                    }}
                  >
                    {busyKey === "sk_gen" ? "Generating…" : "Generate"}
                  </button>
                </div>
                {skErr && <div className="nx-muted" style={{ color: "var(--err)", fontSize: 12.5 }}>{skErr}</div>}
              </div>

              <div className="nx-panel">
                <h3><Plus size={15} color="var(--accent)" /> Create Manual Skill</h3>
                <div className="nx-row">
                  <input className="nx-input" style={{ flex: 1 }} placeholder="Skill name (e.g. PR Summary)" value={skName} onChange={(e) => setSkName(e.target.value)} />
                  <input className="nx-input" style={{ flex: 1 }} placeholder="Short description" value={skDesc} onChange={(e) => setSkDesc(e.target.value)} />
                </div>
                <textarea className="nx-textarea" style={{ minHeight: 70 }} placeholder="Exact instructions the model must follow when running this skill…" value={skInstr} onChange={(e) => setSkInstr(e.target.value)} />
                <button
                  className="nx-btn primary sm"
                  style={{ alignSelf: "flex-start" }}
                  disabled={busyKey === "sk_save"}
                  onClick={async () => {
                    if (!skName.trim() || !skInstr.trim()) return toast("Name and instructions required", "err");
                    setBusyKey("sk_save");
                    const d = await api({ action: "skill_save", name: skName.trim(), description: skDesc.trim(), instructions: skInstr.trim() });
                    setBusyKey(null);
                    if (d.success !== false) {
                      toast("Skill saved", "ok");
                      setSkName(""); setSkDesc(""); setSkInstr("");
                      void loadSkills();
                    } else toast(d.error || "Save failed", "err");
                  }}
                >
                  {busyKey === "sk_save" ? "Saving…" : "Save Skill"}
                </button>
              </div>
            </div>

            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                <h3>Saved Skills ({skills.length})</h3>
                <button className="nx-btn sm" onClick={() => void loadSkills()}><RefreshCw size={12} /> Refresh</button>
              </div>
              {skills.length > 0 ? (
                <div className="nx-grid-2">
                  {skills.map((s) => (
                    <div className="nx-item-card" key={s.id}>
                      <div className="nx-row" style={{ justifyContent: "space-between" }}>
                        <strong>{s.name}</strong>
                        <div className="nx-row" style={{ gap: 4 }}>
                          {onRunInChat && (
                            <button className="nx-chip active" onClick={() => onRunInChat(`/${(s.slashCommand || s.id).replace(/^\//, "")} `)} title="Use this skill in Chat">
                              <MessageSquare size={11} /> Use in Chat
                            </button>
                          )}
                          <button className="nx-chip" onClick={async () => {
                            const d = await api({ action: "skill_export", id: s.id, skillId: s.id });
                            if (d?.skill || d?.markdown || d?.content) {
                              downloadTextFile(`${(s.name || "skill").toLowerCase().replace(/\s+/g, "-")}.json`, JSON.stringify(d, null, 2), "application/json");
                              toast("Skill exported", "ok");
                            } else toast(d?.error || "Export failed", "err");
                          }}><Download size={11} /> Export</button>
                          <button className="nx-chip" onClick={() => requestConfirm({
                            title: "Delete skill?",
                            description: `Delete "${s.name || s.id}" permanently?`,
                            confirmLabel: "Delete",
                            onConfirm: async () => {
                              await api({ action: "skill_delete", id: s.id, skillId: s.id });
                              toast("Deleted skill", "ok");
                              void loadSkills();
                            }
                          })}>Delete</button>
                        </div>
                      </div>
                      <div className="nx-muted">{s.description || ""}</div>
                      <div className="nx-row">
                        <input
                          className="nx-input"
                          style={{ flex: 1 }}
                          placeholder={`Run "${s.name}" on input…`}
                          value={skInputs[s.id] || ""}
                          onChange={(e) => setSkInputs((prev) => ({ ...prev, [s.id]: e.target.value }))}
                        />
                        <button
                          className="nx-btn sm primary"
                          disabled={busyKey === `sk_run_${s.id}`}
                          onClick={async () => {
                            const inp = (skInputs[s.id] || "").trim();
                            if (!inp) return toast("Provide input text to run this skill", "err");
                            setBusyKey(`sk_run_${s.id}`);
                            const d = await api({ action: "skill_run", id: s.id, skillId: s.id, input: inp });
                            setBusyKey(null);
                            if (d?.response) {
                              setSkOut({ name: s.name, text: d.response });
                              toast(`Ran ${s.name}`, "ok");
                            } else toast(d?.error || "Skill run failed", "err");
                          }}
                        >
                          <Play size={11} /> {busyKey === `sk_run_${s.id}` ? "…" : "Run"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="nx-empty">No custom skills yet. Generate one or add instructions manually above.</div>
              )}
              {skOut && (
                <div className="nx-item-card" style={{ marginTop: 8 }}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>Output · {skOut.name}</strong>
                    <button className="nx-icon-btn" onClick={() => setSkOut(null)}><X size={13} /></button>
                  </div>
                  <Markdown text={skOut.text} toast={toast} />
                </div>
              )}
            </div>

            <div className="nx-panel">
              <h3>8 Domain Agent Packs ({packs.length})</h3>
              <div className="nx-grid-3">
                {packs.map((p) => (
                  <div className="nx-item-card" key={p.id}>
                    <strong>{p.name}</strong>
                    <div className="nx-muted">{p.description}</div>
                    <button className="nx-btn sm" onClick={() => api({ action: "agent_pack_install", packId: p.id, id: p.id }).then((d) => toast(d.success !== false ? `Installed ${p.name}` : d.error || "Failed", d.success !== false ? "ok" : "err"))}>Install Pack</button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === "agents" && (
          <div className="nx-col" style={{ gap: 14 }}>
            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                <h3><Users size={15} color="var(--accent)" /> 8 Built-In Specialist Agents ({agents.length})</h3>
                <button className="nx-btn sm" onClick={() => void loadAgents()}><RefreshCw size={12} /> Refresh</button>
              </div>
              {agentErr && <div className="nx-muted" style={{ color: "var(--err)", fontSize: 12.5 }}>{agentErr}</div>}
              {agents.length > 0 ? (
                <div className="nx-grid-2">
                  {agents.map((ag) => (
                    <div className="nx-item-card" key={ag.id}>
                      <div className="nx-row" style={{ justifyContent: "space-between" }}>
                        <div className="nx-row-nowrap" style={{ gap: 9, alignItems: "center", minWidth: 0 }}>
                          <AgentIcon id={ag.id} size={14} />
                          <strong>{ag.name}</strong>
                        </div>
                        <div className="nx-row" style={{ gap: 4 }}>
                          <span className="nx-badge">{ag.id}</span>
                          {onRunInChat && (
                            <button className="nx-chip" onClick={() => onRunInChat(`Act as ${ag.name}: `)}>
                              <MessageSquare size={11} /> Chat
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="nx-muted">{ag.blurb || ag.creator || "Specialist NEXUS agent"}</div>
                      <div className="nx-row">
                        <input
                          className="nx-input"
                          style={{ flex: 1 }}
                          placeholder={`Give ${ag.name} a task…`}
                          value={agentInputs[ag.id] || ""}
                          onChange={(e) => setAgentInputs((prev) => ({ ...prev, [ag.id]: e.target.value }))}
                        />
                        <button
                          className="nx-btn sm primary"
                          disabled={busyKey === `ag_${ag.id}`}
                          onClick={async () => {
                            const task = (agentInputs[ag.id] || "").trim();
                            if (!task) return toast("Enter a task first", "err");
                            setBusyKey(`ag_${ag.id}`);
                            const d = await api({ action: "agent_run", agent: ag.id, task });
                            setBusyKey(null);
                            if (d?.success !== false && (d?.response || d?.result || d?.output)) {
                              setAgentOut({ name: ag.name, text: String(d.response || d.result || d.output) });
                              toast(`${ag.name} finished`, "ok");
                            } else toast(d?.error || "Agent run failed", "err");
                          }}
                        >
                          <Play size={11} /> {busyKey === `ag_${ag.id}` ? "…" : "Run"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : !agentErr ? (
                <div className="nx-empty">Loading specialist agents…</div>
              ) : null}

              {agentOut && (
                <div className="nx-item-card" style={{ marginTop: 8 }}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>Result · {agentOut.name}</strong>
                    <button className="nx-icon-btn" onClick={() => setAgentOut(null)}><X size={13} /></button>
                  </div>
                  <Markdown text={agentOut.text} toast={toast} />
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "reminders" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><Bell size={15} color="var(--accent)" /> Schedule a Reminder</h3>
              <input
                className="nx-input"
                placeholder="e.g. Remind me in 30m to deploy, or kal 9am meeting"
                value={remText}
                onChange={(e) => setRemText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && remText.trim() && void setQuickReminder(remText.trim())}
              />
              <div className="nx-row" style={{ flexWrap: "wrap", gap: 6 }}>
                <button className="nx-chip" disabled={busyKey === "rem_add"} onClick={() => void setQuickReminder(remText.trim() || "Quick check-in", 15)}>+15m</button>
                <button className="nx-chip" disabled={busyKey === "rem_add"} onClick={() => void setQuickReminder(remText.trim() || "Quick check-in", 30)}>+30m</button>
                <button className="nx-chip" disabled={busyKey === "rem_add"} onClick={() => void setQuickReminder(remText.trim() || "Quick check-in", 60)}>+1h</button>
                <button className="nx-chip" disabled={busyKey === "rem_add"} onClick={() => void setQuickReminder((remText.trim() || "Daily review") + " tomorrow")}>Tomorrow 9am</button>
              </div>
              <button
                className="nx-btn primary"
                disabled={busyKey === "rem_add"}
                onClick={() => {
                  if (!remText.trim()) return toast("Reminder text required", "err");
                  void setQuickReminder(remText.trim());
                }}
              >
                <Plus size={14} /> {busyKey === "rem_add" ? "Saving…" : "Set Reminder"}
              </button>
              {remErr && <div className="nx-muted" style={{ color: "var(--err)", fontSize: 12.5 }}>{remErr}</div>}
            </div>

            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                <h3><Clock size={15} color="var(--accent)" /> My Reminders ({reminders.length})</h3>
                <button className="nx-btn sm" onClick={() => void loadReminders()}><RefreshCw size={12} /> Refresh</button>
              </div>
              {reminders.map((r) => (
                <div className="nx-item-card" key={r.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong style={{ flex: 1, minWidth: 0 }}>{r.message || r.text || "Reminder"}</strong>
                    <div className="nx-row" style={{ gap: 6 }}>
                      <span className={`nx-badge${r.delivered ? "" : " accent"}`}>{r.delivered ? "Delivered" : "Pending"}</span>
                      <button
                        className="nx-icon-btn"
                        title="Delete reminder"
                        onClick={async () => {
                          const d = await api({ action: "reminder_delete", id: r.id, reminderId: r.id });
                          toast(d?.success !== false ? "Reminder deleted" : d?.error || "Delete failed", d?.success !== false ? "ok" : "err");
                          void loadReminders();
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                  <div className="nx-muted" style={{ fontSize: 12 }}>{formatIST(r.time, r.timeIso || r.deliveredAt)}</div>
                </div>
              ))}
              {!reminders.length && !remErr && <div className="nx-empty">No reminders scheduled yet. Cron checks every minute automatically.</div>}
            </div>
          </div>
        )}

        {tab === "outcomes" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><Play size={15} color="var(--accent)" /> Self-Verifying Outcome Loop</h3>
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="Goal (e.g. Write a launch checklist with measurable KPIs)" value={goal} onChange={(e) => setGoal(e.target.value)} />
                <button
                  className="nx-btn primary"
                  disabled={busyKey === "outcome"}
                  onClick={async () => {
                    if (!goal.trim()) return toast("Goal required", "err");
                    setBusyKey("outcome");
                    toast("Running rubric verification loop…");
                    const d = await api({ action: "outcome_run", goal: goal.trim() });
                    setBusyKey(null);
                    if (d?.success === false) return toast(d.error || "Outcome failed", "err");
                    setOutMd(d.response || d.bestOutput || JSON.stringify(d, null, 2));
                  }}
                >
                  {busyKey === "outcome" ? "Running…" : "Run Outcome"}
                </button>
              </div>
              {outMd && <Markdown text={outMd} toast={toast} />}
            </div>

            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                <h3>Background Dispatch Jobs ({dispatches.length})</h3>
                <button className="nx-btn sm" onClick={() => void loadDispatches()}><RefreshCw size={12} /> Refresh</button>
              </div>
              {dispErr && <div className="nx-muted" style={{ color: "var(--err)", fontSize: 12.5 }}>{dispErr}</div>}
              <input className="nx-input" placeholder="Job title" value={dispTitle} onChange={(e) => setDispTitle(e.target.value)} />
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="Multi-step autonomous goal…" value={dispGoal} onChange={(e) => setDispGoal(e.target.value)} />
                <button
                  className="nx-btn sm primary"
                  disabled={busyKey === "disp_create"}
                  onClick={async () => {
                    if (!dispGoal.trim()) return toast("Goal required", "err");
                    setBusyKey("disp_create");
                    const d = await api({ action: "dispatch_create", title: dispTitle.trim() || dispGoal.slice(0, 40), goal: dispGoal.trim() });
                    setBusyKey(null);
                    toast(d?.success !== false ? "Dispatch created" : d?.error || "Failed", d?.success !== false ? "ok" : "err");
                    if (d?.success !== false) { setDispTitle(""); setDispGoal(""); void loadDispatches(); }
                  }}
                >
                  <Plus size={13} /> Dispatch
                </button>
              </div>
              {dispatches.map((j) => (
                <div className="nx-item-card" key={j.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>{j.title || j.goal || j.id}</strong>
                    <span className="nx-badge">{j.status || "queued"}</span>
                  </div>
                  <div className="nx-row" style={{ gap: 5 }}>
                    <button className="nx-chip" onClick={() => api({ action: "dispatch_pause", id: j.id }).then(() => void loadDispatches())}><Pause size={11} /> Pause</button>
                    <button className="nx-chip" onClick={() => api({ action: "dispatch_resume", id: j.id }).then(() => void loadDispatches())}><Play size={11} /> Resume</button>
                    <button className="nx-chip" onClick={() => api({ action: "dispatch_cancel", id: j.id }).then(() => void loadDispatches())}>Cancel</button>
                    <button className="nx-chip" onClick={() => requestConfirm({
                      title: "Delete scheduled dispatch?",
                      description: `Delete "${j.title || j.id}" permanently?`,
                      confirmLabel: "Delete",
                      onConfirm: async () => {
                        await api({ action: "dispatch_delete", id: j.id });
                        toast("Dispatch deleted", "info");
                        void loadDispatches();
                      }
                    })}>Delete</button>
                  </div>
                </div>
              ))}
              {!dispatches.length && !dispErr && <div className="nx-empty">No dispatch jobs yet.</div>}
            </div>
          </div>
        )}

        {tab === "approvals" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                <h3><ShieldAlert size={15} color="var(--accent)" /> Human-in-the-Loop Approvals ({approvals.length})</h3>
                <button className="nx-btn sm" onClick={() => void loadApprovals()}><RefreshCw size={12} /> Refresh</button>
              </div>
              {approvals.map((a) => (
                <div className="nx-item-card" key={a.id}>
                  <strong>{a.title || a.tool}</strong>
                  <div className="nx-muted">{a.status || "pending"} · Risk: {a.risk || "medium"}</div>
                  <div className="nx-row">
                    <button className="nx-btn sm primary" onClick={() => api({ action: "approval_decide", id: a.id, decision: "approve" }).then(() => void loadApprovals())}><Check size={13} /> Approve</button>
                    <button className="nx-btn sm danger" onClick={() => api({ action: "approval_decide", id: a.id, decision: "reject" }).then(() => void loadApprovals())}><X size={13} /> Reject</button>
                  </div>
                </div>
              ))}
              {!approvals.length && <div className="nx-empty">No pending approvals.</div>}
            </div>
            <div className="nx-panel">
              <h3><Workflow size={15} color="var(--accent)" /> Workflows</h3>
              <input className="nx-input" placeholder="New workflow name (e.g. Morning Brief)" value={wfName} onChange={(e) => setWfName(e.target.value)} />
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="Steps / prompt instructions…" value={wfSteps} onChange={(e) => setWfSteps(e.target.value)} />
                <button
                  className="nx-btn sm primary"
                  onClick={async () => {
                    if (!wfName.trim()) return toast("Workflow name required", "err");
                    const d = await api({ action: "workflow_create", name: wfName.trim(), description: wfSteps.trim(), steps: [{ title: wfName.trim(), prompt: wfSteps.trim() || wfName.trim() }] });
                    toast(d?.success !== false ? "Workflow created" : d?.error || "Failed", d?.success !== false ? "ok" : "err");
                    if (d?.success !== false) { setWfName(""); setWfSteps(""); void loadApprovals(); }
                  }}
                >
                  <Plus size={13} /> Add
                </button>
              </div>
              {workflows.map((w) => (
                <div className="nx-item-card" key={w.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>{w.name || w.title}</strong>
                    <div className="nx-row" style={{ gap: 4 }}>
                      <button
                        className="nx-chip"
                        onClick={async () => {
                          const d = await api({ action: "workflow_run", id: w.id });
                          toast(d?.success !== false ? "Workflow executed" : d?.error || "Failed", d?.success !== false ? "ok" : "err");
                          if (d?.response || d?.result) setWfOut(String(d.response || d.result));
                        }}
                      >
                        Run
                      </button>
                      <button className="nx-icon-btn" title="Delete workflow" onClick={() => requestConfirm({
                        title: "Delete workflow?",
                        description: `Delete workflow "${w.name || w.id}" permanently?`,
                        confirmLabel: "Delete",
                        onConfirm: async () => {
                          await api({ action: "workflow_delete", id: w.id });
                          toast("Workflow deleted", "info");
                          void loadApprovals();
                        }
                      })}><Trash2 size={13} /></button>
                    </div>
                  </div>
                </div>
              ))}
              {!workflows.length && <div className="nx-empty">Create reusable multi-step workflows above.</div>}
              {wfOut && <Markdown text={wfOut} toast={toast} />}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
