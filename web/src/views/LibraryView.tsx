import { useEffect, useRef, useState } from "react";
import {
  BookOpen, Brain, Database, FolderKanban, History, LayoutGrid,
  MessageSquare, Plus, RefreshCw, Share2, Sparkles, Table2, Trash2, Upload
} from "lucide-react";
import { api } from "../lib/api";
import type { ArtifactPayload, ToastFn } from "../lib/types";
import { Markdown } from "../components/Markdown";

interface Props {
  onOpenArtifact: (a: ArtifactPayload) => void;
  onUseProject?: (projectId: string, name: string) => void;
  toast: ToastFn;
}

export function LibraryView({ onOpenArtifact, onUseProject, toast }: Props) {
  const [tab, setTab] = useState<"projects" | "wikis" | "rag" | "apps" | "memory">("projects");

  // Projects
  const [projects, setProjects] = useState<any[]>([]);
  const [projName, setProjName] = useState("");
  const [projDesc, setProjDesc] = useState("");
  const [inviteCode, setInviteCode] = useState("");

  // Wikis
  const [wikis, setWikis] = useState<any[]>([]);
  const [wikiTopic, setWikiTopic] = useState("");
  const [wikiMd, setWikiMd] = useState("");

  // RAG
  const [ragDocs, setRagDocs] = useState<any[]>([]);
  const [ragTitle, setRagTitle] = useState("");
  const [ragContent, setRagContent] = useState("");
  const [ragQ, setRagQ] = useState("");
  const [ragHits, setRagHits] = useState<any[]>([]);
  const [ragTableOut, setRagTableOut] = useState("");
  const ragFileRef = useRef<HTMLInputElement | null>(null);

  // Live Apps & Artifact Studio
  const [apps, setApps] = useState<any[]>([]);
  const [tpl, setTpl] = useState("habit_tracker");
  const [appTitle, setAppTitle] = useState("");
  const [studioTpl, setStudioTpl] = useState("slides");
  const [studioTopic, setStudioTopic] = useState("");

  // Memory & Dreaming
  const [memories, setMemories] = useState<any[]>([]);
  const [memInput, setMemInput] = useState("");
  const [dreamSummary, setDreamSummary] = useState<any>(null);
  const [memExport, setMemExport] = useState("");

  const loadProjects = async () => {
    const d = await api({ action: "project_list" });
    if (d?.success === false) toast(d.error || "Failed to load projects", "err");
    setProjects(d.projects || d.items || []);
  };
  const loadWikis = async () => {
    const d = await api({ action: "wiki_list" });
    if (d?.success === false) toast(d.error || "Failed to load wikis", "err");
    setWikis(d.wikis || []);
  };
  const loadRag = async () => {
    const d = await api({ action: "rag_list" });
    if (d?.success === false) toast(d.error || "Failed to load docs", "err");
    setRagDocs(d.docs || []);
  };
  const loadApps = async () => {
    const d = await api({ action: "artifact_live_list" });
    if (d?.success === false) toast(d.error || "Failed to load live apps", "err");
    setApps(d.artifacts || []);
  };
  const loadMemories = async () => {
    const d = await api({ action: "memory_list" });
    if (d?.success === false) toast(d.error || "Failed to load memories", "err");
    setMemories(d.memories || d.items || []);
  };

  useEffect(() => {
    void loadProjects();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="nx-page">
      <div className="nx-page-inner">
        <div className="nx-page-header">
          <div>
            <h1 className="nx-page-title">Library</h1>
            <p className="nx-page-desc">Projects &amp; collaboration, Living Wikis, table-aware RAG docs, live stateful apps, and memory control.</p>
          </div>
        </div>

        <div className="nx-subtabs">
          <button className={`nx-subtab${tab === "projects" ? " active" : ""}`} onClick={() => { setTab("projects"); void loadProjects(); }}>Projects</button>
          <button className={`nx-subtab${tab === "wikis" ? " active" : ""}`} onClick={() => { setTab("wikis"); void loadWikis(); }}>Living Wikis</button>
          <button className={`nx-subtab${tab === "rag" ? " active" : ""}`} onClick={() => { setTab("rag"); void loadRag(); }}>RAG Docs</button>
          <button className={`nx-subtab${tab === "apps" ? " active" : ""}`} onClick={() => { setTab("apps"); void loadApps(); }}>Live Apps &amp; Studio</button>
          <button className={`nx-subtab${tab === "memory" ? " active" : ""}`} onClick={() => { setTab("memory"); void loadMemories(); }}>Memory &amp; Dreaming</button>
        </div>

        {tab === "projects" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><FolderKanban size={15} color="var(--accent)" /> Create Project</h3>
              <input className="nx-input" placeholder="Project name" value={projName} onChange={(e) => setProjName(e.target.value)} />
              <textarea className="nx-textarea" placeholder="System instructions / goals" value={projDesc} onChange={(e) => setProjDesc(e.target.value)} />
              <button className="nx-btn primary" onClick={async () => {
                if (!projName.trim()) return toast("Name required", "err");
                const d = await api({ action: "project_create", name: projName.trim(), instructions: projDesc.trim() });
                if (d.success !== false) { setProjName(""); setProjDesc(""); toast("Project created", "ok"); void loadProjects(); }
                else toast(d.error || "Failed", "err");
              }}><Plus size={14} /> Create</button>
              <div className="nx-row" style={{ marginTop: 8 }}>
                <input className="nx-input" style={{ flex: 1 }} placeholder="Join invite code…" value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} />
                <button className="nx-btn sm" onClick={async () => {
                  const d = await api({ action: "project_invite_join", token: inviteCode.trim(), code: inviteCode.trim() });
                  toast(d.success !== false ? "Joined project!" : d.error || "Join failed", d.success !== false ? "ok" : "err");
                  void loadProjects();
                }}>Join</button>
              </div>
            </div>
            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                <h3>Your Projects ({projects.length})</h3>
                <button className="nx-btn sm" onClick={() => void loadProjects()}><RefreshCw size={13} /> Refresh</button>
              </div>
              {projects.map((p) => (
                <div className="nx-item-card" key={p.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>{p.name}</strong>
                    <div className="nx-row" style={{ gap: 4 }}>
                      {onUseProject && (
                        <button className="nx-chip" onClick={() => onUseProject(p.id, p.name)}><MessageSquare size={11} /> Use in Chat</button>
                      )}
                      <button className="nx-icon-btn" title="Create invite" onClick={async () => {
                        const d = await api({ action: "project_invite_create", projectId: p.id });
                        toast(d.invite?.token || d.invite?.code ? `Invite: ${d.invite?.token || d.invite?.code}` : d.error || "Created", d.success !== false ? "ok" : "err");
                      }}><Share2 size={14} /></button>
                      <button className="nx-icon-btn" title="Delete" onClick={() => api({ action: "project_delete", projectId: p.id }).then(() => void loadProjects())}><Trash2 size={14} /></button>
                    </div>
                  </div>
                  <div className="nx-muted">{p.instructions || p.description || "Shared workspace"}</div>
                </div>
              ))}
              {!projects.length && <div className="nx-empty">Create your first project workspace to share system instructions across chats.</div>}
            </div>
          </div>
        )}

        {tab === "wikis" && (
          <div className="nx-col" style={{ gap: 14 }}>
            <div className="nx-panel">
              <h3><BookOpen size={15} color="var(--accent)" /> Build Living Wiki</h3>
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="Topic (e.g. HTTP/3 & QUIC architecture)" value={wikiTopic} onChange={(e) => setWikiTopic(e.target.value)} />
                <button className="nx-btn primary" onClick={async () => {
                  if (!wikiTopic.trim()) return toast("Topic required", "err");
                  toast("Researching & building wiki…");
                  const d = await api({ action: "wiki_create", topic: wikiTopic.trim() });
                  if (d.wiki || d.response) { setWikiMd(d.response || d.wiki?.content || ""); toast("Wiki created", "ok"); void loadWikis(); }
                  else toast(d.error || "Failed", "err");
                }}>Build Wiki</button>
                <button className="nx-btn" onClick={() => void loadWikis()}>List</button>
              </div>
              {wikis.length > 0 && (
                <div className="nx-grid-2">
                  {wikis.map((w) => (
                    <div className="nx-item-card" key={w.id}>
                      <strong>{w.title || w.topic}</strong>
                      <div className="nx-row" style={{ gap: 6 }}>
                        <button className="nx-chip" onClick={() => api({ action: "wiki_get", wikiId: w.id, id: w.id }).then((d) => setWikiMd(d.wiki?.content || d.response || ""))}>Open</button>
                        <button className="nx-chip" onClick={() => api({ action: "wiki_refresh", wikiId: w.id, id: w.id }).then((d) => { if (d?.success !== false) { setWikiMd(d.wiki?.content || d.response || ""); toast("Wiki refreshed", "ok"); } else toast(d.error || "Refresh failed", "err"); })}><RefreshCw size={11} /> Refresh</button>
                        <button className="nx-chip" onClick={() => api({ action: "wiki_rollback", wikiId: w.id, id: w.id }).then((d) => toast(d?.success !== false ? "Rolled back" : d?.error || "Rollback failed", d?.success !== false ? "ok" : "err"))}><History size={11} /> Rollback</button>
                        <button className="nx-chip" onClick={() => api({ action: "wiki_share", wikiId: w.id, id: w.id }).then((d) => toast(d.shareUrl ? `Public: ${d.shareUrl}` : d.error || "Shared", d.success !== false ? "ok" : "err"))}>Share</button>
                        <button className="nx-chip" onClick={() => api({ action: "wiki_delete", wikiId: w.id, id: w.id }).then(() => void loadWikis())}>Delete</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {wikiMd && <Markdown text={wikiMd} toast={toast} />}
            </div>
          </div>
        )}

        {tab === "rag" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                <h3><Database size={15} color="var(--accent)" /> Index Document / CSV Table</h3>
                <input ref={ragFileRef} type="file" hidden accept=".txt,.md,.csv,.json,.js,.ts,.py,.sql,.html" onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  setRagTitle(f.name);
                  setRagContent((await f.text()).slice(0, 100000));
                  toast(`Loaded ${f.name}`, "ok");
                }} />
                <button className="nx-btn sm" onClick={() => ragFileRef.current?.click()}><Upload size={13} /> Pick File</button>
              </div>
              <input className="nx-input" placeholder="Title (e.g. Q4 Expenses)" value={ragTitle} onChange={(e) => setRagTitle(e.target.value)} />
              <textarea className="nx-textarea" rows={5} placeholder="Paste prose, Markdown table, or CSV rows…" value={ragContent} onChange={(e) => setRagContent(e.target.value)} />
              <button className="nx-btn primary" onClick={async () => {
                if (!ragContent.trim()) return toast("Content required", "err");
                const d = await api({ action: "rag_index", title: ragTitle || "Untitled", filename: `${(ragTitle || "doc").toLowerCase().replace(/\s+/g, "-")}.txt`, content: ragContent });
                toast(d.success !== false ? "Indexed into Vector + KV RAG" : d.error || "Failed", d.success !== false ? "ok" : "err");
                if (d.success !== false) { setRagContent(""); void loadRag(); }
              }}>Index Doc</button>
            </div>
            <div className="nx-panel">
              <h3>Search &amp; Table Query ({ragDocs.length})</h3>
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="Semantic search or table question…" value={ragQ} onChange={(e) => setRagQ(e.target.value)} />
                <button className="nx-btn sm primary" onClick={async () => {
                  const d = await api({ action: "rag_search", query: ragQ });
                  if (d?.success === false) return toast(d.error || "Search failed", "err");
                  setRagHits(d.matches || d.results || []);
                  setRagTableOut("");
                }}>Search</button>
                <button className="nx-btn sm" onClick={async () => {
                  const d = await api({ action: "rag_query_table", query: ragQ, docId: ragDocs[0]?.id });
                  if (d?.success === false) return toast(d.error || "Table query failed", "err");
                  setRagHits([]);
                  setRagTableOut(d.response || JSON.stringify(d.rows || d, null, 2));
                }}><Table2 size={13} /> Table</button>
                <button className="nx-btn sm" onClick={() => void loadRag()}>List</button>
              </div>
              {ragDocs.map((d) => (
                <div className="nx-item-card" key={d.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>{d.title || d.filename}</strong>
                    <button className="nx-icon-btn" onClick={() => api({ action: "rag_delete", docId: d.id, id: d.id }).then(() => void loadRag())}><Trash2 size={14} /></button>
                  </div>
                  <div className="nx-muted">{d.chunks ?? 1} chunks</div>
                </div>
              ))}
              {ragHits.map((h, i) => (
                <div className="nx-item-card" key={i}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>{h.citation || h.title || `Match ${i + 1}`}</strong>
                    {typeof h.score === "number" && <span className="nx-badge ok">{(h.score * 100).toFixed(0)}%</span>}
                  </div>
                  <div className="nx-muted" style={{ fontSize: 12 }}>{String(h.text || h.snippet || "").slice(0, 260)}</div>
                </div>
              ))}
              {ragTableOut && <Markdown text={ragTableOut} toast={toast} />}
            </div>
          </div>
        )}

        {tab === "apps" && (
          <div className="nx-grid-2">
            <div className="nx-panel">
              <h3><LayoutGrid size={15} color="var(--accent)" /> Live Stateful Apps</h3>
              <div className="nx-row">
                {(["habit_tracker", "budget_sheet", "kanban", "scoreboard", "checklist"] as const).map((t) => (
                  <button key={t} className={`nx-chip${tpl === t ? " active" : ""}`} onClick={() => setTpl(t)}>{t.replace(/_/g, " ")}</button>
                ))}
              </div>
              <div className="nx-row">
                <input className="nx-input" style={{ flex: 1 }} placeholder="App title" value={appTitle} onChange={(e) => setAppTitle(e.target.value)} />
                <button className="nx-btn primary" onClick={async () => {
                  const d = await api({ action: "artifact_live_create", template: tpl, title: appTitle || `My ${tpl.replace(/_/g, " ")}` });
                  if (d.artifact?.url) {
                    onOpenArtifact({ title: d.artifact.title || tpl, kind: "html", content: "", url: d.artifact.url });
                    toast("Live App launched!", "ok");
                    void loadApps();
                  } else toast(d.error || "Failed", "err");
                }}>Launch</button>
              </div>
              {apps.map((a) => (
                <div className="nx-item-card" key={a.id}>
                  <div className="nx-row" style={{ justifyContent: "space-between" }}>
                    <strong>{a.title}</strong>
                    <div className="nx-row" style={{ gap: 4 }}>
                      {a.url && <button className="nx-chip" onClick={() => onOpenArtifact({ title: a.title, kind: "html", content: "", url: a.url })}>Open</button>}
                      <button className="nx-icon-btn" onClick={() => api({ action: "artifact_live_delete", id: a.id }).then(() => void loadApps())}><Trash2 size={14} /></button>
                    </div>
                  </div>
                  <div className="nx-muted">{a.template}</div>
                </div>
              ))}
            </div>

            <div className="nx-panel">
              <h3><Sparkles size={15} color="var(--accent)" /> Interactive Artifact Studio</h3>
              <div className="nx-row">
                {(["slides", "dashboard", "sheet", "three3d"] as const).map((t) => (
                  <button key={t} className={`nx-chip${studioTpl === t ? " active" : ""}`} onClick={() => setStudioTpl(t)}>{t}</button>
                ))}
              </div>
              <input className="nx-input" placeholder="Topic (e.g. AI Startup Pitch Deck)" value={studioTopic} onChange={(e) => setStudioTopic(e.target.value)} />
              <button className="nx-btn primary" onClick={async () => {
                if (!studioTopic.trim()) return toast("Topic required", "err");
                toast("Generating zero-CDN interactive artifact…");
                const d = await api({ action: "artifact_studio", template: studioTpl, topic: studioTopic.trim() });
                const html = d.html || d.artifact?.html || d.artifact?.content || d.content || "";
                if (html) onOpenArtifact({ title: d.title || studioTopic, kind: "html", content: html, url: d.url });
                else toast(d.error || "Artifact failed", "err");
              }}>Generate &amp; Preview</button>
            </div>
          </div>
        )}

        {tab === "memory" && (
          <div className="nx-panel">
            <div className="nx-row" style={{ justifyContent: "space-between" }}>
              <h3><Brain size={15} color="var(--accent)" /> Memory Control &amp; Dreaming</h3>
              <div className="nx-row">
                <button className="nx-btn sm" onClick={() => void loadMemories()}>Refresh</button>
                <button className="nx-btn sm accent" onClick={async () => {
                  toast("Running Dreaming synthesis…");
                  const d = await api({ action: "dream_run", mode: "review" });
                  if (d?.success === false) return toast(d.error || "Dreaming failed", "err");
                  setDreamSummary(d);
                  toast("Dreaming complete", "ok");
                }}>Run Dreaming</button>
                <button className="nx-btn sm" onClick={() => api({ action: "memory_export" }).then((d) => setMemExport(JSON.stringify(d, null, 2)))}>Export</button>
              </div>
            </div>
            <div className="nx-row">
              <input className="nx-input" style={{ flex: 1 }} placeholder="Save a persistent memory (e.g. Prefer Hinglish concise replies)" value={memInput} onChange={(e) => setMemInput(e.target.value)} />
              <button className="nx-btn primary" onClick={async () => {
                if (!memInput.trim()) return;
                const d = await api({ action: "memory_save", fact: memInput.trim() });
                if (d?.success !== false) { setMemInput(""); toast("Memory saved", "ok"); void loadMemories(); }
                else toast(d?.error || "Failed to save memory", "err");
              }}>Save</button>
            </div>
            {dreamSummary && (
              <div className="nx-item-card">
                <strong>Dreaming Summary</strong>
                <div className="nx-muted">
                  Learned: <strong>{dreamSummary.added?.length ?? dreamSummary.learnedCount ?? 0}</strong> · Pending review: <strong>{dreamSummary.pending?.length ?? 0}</strong> · Merged: <strong>{dreamSummary.mergedCount ?? 0}</strong>
                </div>
              </div>
            )}
            <div className="nx-grid-2">
              {memories.map((m, i) => (
                <div className="nx-item-card" key={m.id || i}>
                  <div>{m.content || m.fact || m.value || m.key}</div>
                  {m.id && (
                    <div className="nx-row" style={{ gap: 6 }}>
                      <button className="nx-chip" onClick={() => api({ action: "memory_pin", memoryId: m.id, id: m.id, pinned: !m.pinned }).then(() => { toast(m.pinned ? "Unpinned" : "Pinned", "ok"); void loadMemories(); })}>{m.pinned ? "Unpin" : "Pin"}</button>
                      <button className="nx-chip" onClick={() => api({ action: "memory_forget", memoryId: m.id, id: m.id }).then((d) => { toast(d?.success !== false ? "Memory forgotten" : d?.error || "Failed", d?.success !== false ? "ok" : "err"); void loadMemories(); })}>Forget</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
            {memExport && <pre className="nx-pre">{memExport}</pre>}
          </div>
        )}
      </div>
    </div>
  );
}
