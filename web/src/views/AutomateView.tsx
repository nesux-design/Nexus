import { useEffect, useState } from "react";
import {
  ArrowUp, BarChart3, Bell, Bot, Calendar, Check, Clock, Cloud, Code2, Cpu, Database, Download, FileText, Globe,
  Hash, Layers, Library, ListChecks, MessageSquare, Monitor, Palette, Pause, Play, Plug, Plus, RefreshCw,
  ShieldAlert, ShieldCheck, Shuffle, Sparkles, Terminal, Trash2, Upload, Users, Workflow, X
} from "lucide-react";
import { strFromU8, unzipSync } from "fflate";
import { api, downloadTextFile } from "../lib/api";
import { requestConfirm } from "../lib/confirm";
import type { ToastFn } from "../lib/types";
import { Markdown } from "../components/Markdown";
import { AgentIcon } from "../components/AgentIcon";
import { CustomSelect } from "../components/CustomSelect";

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

function skillCategoryMeta(slashOrName: string): { Icon: any; bg: string; fg: string; label: string } {
  const s = String(slashOrName || "").toLowerCase();
  if (/security|threat|privacy|compliance|contract/.test(s)) return { Icon: ShieldCheck, bg: "rgba(239,68,68,0.14)", fg: "#f87171", label: "Security" };
  if (/sql|data|csv|schema|query|metric|anomaly|dashboard|experiment/.test(s)) return { Icon: Database, bg: "rgba(16,185,129,0.14)", fg: "#34d399", label: "Data" };
  if (/research|source|market|trend|fact|news|citation|literature|competitive/.test(s)) return { Icon: Globe, bg: "rgba(59,130,246,0.14)", fg: "#60a5fa", label: "Research" };
  if (/ui|ux|design|wireframe|accessibility|component|responsive|content|brand|interview|mobile/.test(s)) return { Icon: Palette, bg: "rgba(236,72,153,0.14)", fg: "#f472b6", label: "Design" };
  if (/git|changelog|architecture|migration|incident|runbook|on-call|log|deploy|reliability|observability|docker|cicd|infrastructure|kubernetes/.test(s)) return { Icon: Terminal, bg: "rgba(245,158,11,0.14)", fg: "#fbbf24", label: "DevOps" };
  if (/prompt|tool|agent|workflow|eval|rag|memory/.test(s)) return { Icon: Cpu, bg: "rgba(168,85,247,0.14)", fg: "#c084fc", label: "AI & Agents" };
  if (/budget|forecast|vendor|spreadsheet|proposal|cost/.test(s)) return { Icon: BarChart3, bg: "rgba(20,184,166,0.14)", fg: "#2dd4bf", label: "Finance" };
  if (/spec|prd|user-stories|roadmap|sprint|stakeholder|decision|retro|risk|launch/.test(s)) return { Icon: Layers, bg: "rgba(99,102,241,0.14)", fg: "#818cf8", label: "Product" };
  if (/email|meeting|agenda|summary|status|negotiation|policy|sop|training|feedback|presentation|slide|social|support/.test(s)) return { Icon: FileText, bg: "rgba(14,165,233,0.14)", fg: "#38bdf8", label: "Writing" };
  return { Icon: Code2, bg: "rgba(139,92,246,0.14)", fg: "#a78bfa", label: "Engineering" };
}

function SkillBadgeIcon({ id }: { id: string }) {
  const { Icon, bg, fg } = skillCategoryMeta(id);
  return (
    <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 22, height: 22, borderRadius: 6, background: bg, color: fg, flexShrink: 0 }}>
      <Icon size={13} />
    </span>
  );
}

const SKILL_LIBRARY = [
    ["Code Review", "Review diffs for correctness, security, performance, and maintainability.", "code-review"],
    ["Test Generation", "Generate focused tests that cover behavior and edge cases.", "test-generation"],
    ["Debugging", "Diagnose failures systematically with reproducible evidence.", "debugging"],
    ["Refactoring", "Improve code structure without changing behavior.", "refactoring"],
    ["API Design", "Design clear, stable, secure REST and RPC APIs.", "api-design"],
    ["Release Notes", "Turn changes into concise release documentation.", "release-notes"],
    ["Documentation", "Write accurate documentation with examples and constraints.", "documentation"],
    ["Type Safety", "Improve static typing and eliminate unsafe casts.", "type-safety"],
    ["Performance Audit", "Find bottlenecks and propose measurable optimizations.", "performance-audit"],
    ["Security Review", "Audit for exploitable flaws and propose precise mitigations.", "security-review"],
    ["Web Research", "Research a topic from authoritative sources and cite evidence.", "web-research"],
    ["Source Verification", "Cross-check claims across independent sources.", "source-verification"],
    ["Market Scan", "Analyze a market, competitors, trends, and risks.", "market-scan"],
    ["Trend Analysis", "Separate signal from noise in recent developments.", "trend-analysis"],
    ["Fact Checking", "Verify factual claims and distinguish confidence levels.", "fact-checking"],
    ["News Briefing", "Create a concise daily briefing with source links.", "news-briefing"],
    ["Citation Builder", "Produce consistent, accurate citations.", "citation-builder"],
    ["Literature Review", "Synthesize sources into themes and open questions.", "literature-review"],
    ["Competitive Intel", "Build a grounded competitor and positioning analysis.", "competitive-intel"],
    ["Research Plan", "Plan an efficient research strategy and stop criteria.", "research-plan"],
    ["Product Spec", "Write an implementation-ready product specification.", "product-spec"],
    ["PRD Writer", "Create objectives, requirements, scope, and success metrics.", "prd-writer"],
    ["User Stories", "Convert requirements into complete acceptance criteria.", "user-stories"],
    ["Roadmap Planning", "Prioritize work with dependencies and measurable outcomes.", "roadmap-planning"],
    ["Sprint Planning", "Turn a backlog into a balanced executable sprint.", "sprint-planning"],
    ["Stakeholder Update", "Summarize progress, risks, decisions, and next steps.", "stakeholder-update"],
    ["Decision Memo", "Present options, tradeoffs, and a recommendation.", "decision-memo"],
    ["Project Retro", "Run a blameless review and identify durable improvements.", "project-retro"],
    ["Risk Register", "Identify, score, own, and mitigate project risks.", "risk-register"],
    ["Launch Checklist", "Create a complete launch readiness checklist.", "launch-checklist"],
    ["SQL Analyst", "Inspect schemas and produce correct, efficient SQL.", "sql-analyst"],
    ["Data Cleaning", "Profile, validate, and clean structured datasets.", "data-cleaning"],
    ["Dashboard Builder", "Define metrics, visual hierarchy, and data validation.", "dashboard-builder"],
    ["Experiment Analysis", "Analyze experiments with uncertainty and confounders.", "experiment-analysis"],
    ["CSV Reporter", "Transform tabular data into an accurate report.", "csv-reporter"],
    ["Schema Migration", "Plan safe migrations with rollback and verification.", "schema-migration"],
    ["Query Optimization", "Diagnose slow queries and improve execution plans.", "query-optimization"],
    ["Data Modeling", "Design normalized, scalable domain models.", "data-modeling"],
    ["Metric Definition", "Define event, formula, segmentation, and edge cases.", "metric-definition"],
    ["Anomaly Detection", "Identify anomalies and distinguish data issues.", "anomaly-detection"],
    ["UI Copy", "Write concise, accessible interface copy.", "ui-copy"],
    ["UX Critique", "Audit usability, clarity, accessibility, and hierarchy.", "ux-critique"],
    ["Design Tokens", "Create consistent semantic design-token systems.", "design-tokens"],
    ["Wireframe Review", "Review wireframes against goals and interaction states.", "wireframe-review"],
    ["Accessibility Audit", "Identify WCAG issues with fixes and test steps.", "accessibility-audit"],
    ["Component Spec", "Specify reusable component API and visual states.", "component-spec"],
    ["Responsive Review", "Check layouts across breakpoints and input modes.", "responsive-review"],
    ["Content Hierarchy", "Structure copy around user intent and scannability.", "content-hierarchy"],
    ["Brand Voice", "Apply consistent brand tone while preserving clarity.", "brand-voice"],
    ["User Interview", "Plan neutral interviews and synthesize themes.", "user-interview"],
    ["Git Commit", "Write focused conventional commits from diffs.", "git-commit"],
    ["Changelog", "Produce a complete, user-readable changelog.", "changelog"],
    ["Code Explainer", "Explain unfamiliar code precisely and progressively.", "code-explainer"],
    ["Architecture Review", "Evaluate boundaries, dependencies, failure modes, and scale.", "architecture-review"],
    ["Migration Planner", "Plan phased migrations with verification and rollback.", "migration-planner"],
    ["Incident Postmortem", "Write a blameless incident timeline and remediation plan.", "incident-postmortem"],
    ["Runbook", "Create operational procedures with ownership and recovery steps.", "runbook"],
    ["On-call Triage", "Triage alerts by impact, evidence, and urgency.", "on-call-triage"],
    ["Log Analysis", "Find patterns and root causes in structured logs.", "log-analysis"],
    ["Deploy Review", "Check release readiness and rollback conditions.", "deploy-review"],
    ["Email Drafter", "Draft clear, respectful, outcome-oriented email.", "email-drafter"],
    ["Meeting Notes", "Turn notes into decisions, owners, and action items.", "meeting-notes"],
    ["Agenda Builder", "Create focused meetings with outcomes and timeboxes.", "agenda-builder"],
    ["Executive Summary", "Compress complex material without losing caveats.", "executive-summary"],
    ["Status Report", "Summarize progress, blockers, dependencies, and forecasts.", "status-report"],
    ["Negotiation Prep", "Prepare objectives, concessions, alternatives, and red lines.", "negotiation-prep"],
    ["Policy Writer", "Write enforceable policies with scope and exceptions.", "policy-writer"],
    ["SOP Writer", "Create repeatable standard operating procedures.", "sop-writer"],
    ["Training Plan", "Build practical, measurable learning plans.", "training-plan"],
    ["Feedback Writer", "Give specific, kind, actionable feedback.", "feedback-writer"],
    ["Spreadsheet Formula", "Explain and produce correct spreadsheet formulas.", "spreadsheet-formula"],
    ["Presentation Builder", "Structure persuasive, evidence-led presentations.", "presentation-builder"],
    ["Slide Reviewer", "Critique slide clarity, hierarchy, and narrative.", "slide-reviewer"],
    ["Proposal Writer", "Build a compelling proposal with scope and proof.", "proposal-writer"],
    ["Budget Review", "Analyze assumptions, variance, and financial risk.", "budget-review"],
    ["Forecast", "Create transparent forecasts with scenarios and uncertainty.", "forecast"],
    ["Vendor Evaluation", "Compare vendors using weighted criteria and evidence.", "vendor-evaluation"],
    ["Contract Review", "Flag material contractual risks and clarify obligations.", "contract-review"],
    ["Privacy Review", "Identify privacy risks and data minimization gaps.", "privacy-review"],
    ["Compliance Checklist", "Build a control checklist with evidence and owners.", "compliance-checklist"],
    ["Prompt Reviewer", "Critique prompts for ambiguity, robustness, and output control.", "prompt-reviewer"],
    ["Prompt Optimizer", "Improve a prompt with explicit constraints and tests.", "prompt-optimizer"],
    ["Tool Selection", "Choose tools based on capability, cost, risk, and evidence.", "tool-selection"],
    ["Agent Planner", "Decompose goals into bounded agents and verification steps.", "agent-planner"],
    ["Workflow Builder", "Design reliable workflows with branches and retries.", "workflow-builder"],
    ["Eval Builder", "Create measurable evaluations and regression suites.", "eval-builder"],
    ["RAG Auditor", "Audit retrieval quality, grounding, and context safety.", "rag-auditor"],
    ["Memory Auditor", "Detect stale, duplicate, sensitive, or low-confidence memory.", "memory-auditor"],
    ["Threat Model", "Model assets, attackers, trust boundaries, and mitigations.", "threat-model"],
    ["Privacy Engineer", "Apply data minimization and privacy-by-design.", "privacy-engineer"],
    ["Reliability Review", "Assess availability, recovery, capacity, and failure domains.", "reliability-review"],
    ["Cost Review", "Find avoidable resource and infrastructure costs.", "cost-review"],
    ["Observability", "Define signals, dashboards, alerts, and runbook links.", "observability"],
    ["Docker Review", "Audit containers for reproducibility and security.", "docker-review"],
    ["CI/CD Review", "Review pipelines for speed, isolation, and trust boundaries.", "cicd-review"],
    ["Infrastructure Review", "Evaluate infrastructure for drift, scale, and recovery.", "infrastructure-review"],
    ["Kubernetes Review", "Audit manifests for scheduling, security, and resilience.", "kubernetes-review"],
    ["Mobile UX Review", "Review mobile flows for ergonomics and platform conventions.", "mobile-ux-review"],
    ["Social Copy", "Write platform-native content with a clear call to action.", "social-copy"],
    ["Customer Support", "Resolve issues empathetically with clear next steps.", "customer-support"]
  ].map(([name, description, slashCommand]) => ({
    name,
    description,
    slashCommand,
    instructions: `Act as a specialist for ${name}. ${description}\n\nFollow these rules:\n1. Gather only relevant context and state assumptions explicitly.\n2. Use a structured, concise workflow.\n3. Separate facts, inference, and uncertainty.\n4. Provide actionable output, verification steps, and unresolved risks.\n5. Do not invent sources, data, credentials, or results.\n6. Return the result in the format that best serves the user's actual task.`,
    source: "NEXUS library"
  }));

export function AutomateView({
  onRunInChat,
  toast
}: {
  onRunInChat?: (prompt: string) => void;
  toast: ToastFn;
}) {
  const [tab, setTab] = useState<"overview" | "bots" | "skills" | "agents" | "reminders" | "outcomes" | "approvals">("overview");
  const [autoDraft, setAutoDraft] = useState("");
  const [autoEffort, setAutoEffort] = useState<"Light" | "Balanced" | "Deep">("Light");
  const [tplOffset, setTplOffset] = useState(0);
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
  const [skImportBusy, setSkImportBusy] = useState(false);
  const [skSearch, setSkSearch] = useState("");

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

  const parseImportedSkill = (text: string, filename: string): Array<{ name: string; description: string; instructions: string; slashCommand?: string }> => {
    const cleanName = filename.replace(/\.(json|md|markdown|txt)$/i, "").replace(/[_-]+/g, " ").replace(/\.zip$/i, "").trim();
    try {
      const parsed = JSON.parse(text);
      const candidates = Array.isArray(parsed?.skills) ? parsed.skills : Array.isArray(parsed) ? parsed : [parsed];
      return candidates.map((item: any, index: number) => ({
        name: String(item?.name || item?.title || `${cleanName || "Imported Skill"}${candidates.length > 1 ? ` ${index + 1}` : ""}`).trim().slice(0, 80),
        description: String(item?.description || "").trim().slice(0, 400),
        instructions: String(item?.instructions || item?.prompt || item?.content || item?.markdown || "").trim().slice(0, 12000),
        slashCommand: item?.slashCommand ? String(item.slashCommand).replace(/^\//, "").slice(0, 28) : undefined
      })).filter((item: { name: string; instructions: string }) => item.name && item.instructions);
    } catch {
      let fmName = "";
      let description = "";
      let slashCommand: string | undefined;
      let instructions = text.trim();
      const frontmatter = instructions.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
      if (frontmatter) {
        for (const line of frontmatter[1].split("\n")) {
          const match = line.match(/^([a-zA-Z_-]+)\s*:\s*(.+)$/);
          if (!match) continue;
          const k = match[1].toLowerCase();
          const v = match[2].trim().replace(/^["']|["']$/g, "");
          if (k === "name" || k === "title") fmName = v.slice(0, 80);
          else if (k === "description") description = v.slice(0, 400);
          else if (k === "slashcommand" || k === "slash_command" || k === "command") slashCommand = v.replace(/^\//, "").slice(0, 28);
        }
        instructions = instructions.slice(frontmatter[0].length).trim();
      }
      if (!instructions) return [];
      return [{
        name: fmName || cleanName || "Imported Skill",
        description,
        instructions: instructions.slice(0, 12000),
        ...(slashCommand ? { slashCommand } : {})
      }];
    }
  };

  const installSkillCatalogItem = async (skill: (typeof SKILL_LIBRARY)[number]) => {
    setBusyKey(`catalog_${skill.slashCommand}`);
    const d = await api({
      action: "skill_save",
      name: skill.name,
      description: skill.description,
      instructions: skill.instructions,
      slashCommand: skill.slashCommand,
      tags: ["nexus-library"]
    });
    setBusyKey(null);
    if (d?.success !== false) {
      toast(`${skill.name} added`, "ok");
      void loadSkills();
    } else {
      toast(d?.error || `Could not add ${skill.name}`, "err");
    }
  };

  const importSkillFile = async (file: File) => {
    if (file.size > 20 * 1024 * 1024) {
      toast("Skill file must be 20 MB or smaller", "err");
      return;
    }
    setSkImportBusy(true);
    setSkErr(null);
    try {
      const candidates: Array<{ name: string; description: string; instructions: string; slashCommand?: string }> = [];
      if (/\.zip$/i.test(file.name)) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const entries = unzipSync(bytes);
        let importedEntries = 0;
        for (const [path, data] of Object.entries(entries)) {
          if (path.includes("__MACOSX") || path.endsWith("/")) continue;
          if (!/\.(json|md|markdown|txt)$/i.test(path)) continue;
          if (importedEntries >= 100) break;
          if (data.length > 20 * 1024 * 1024) continue;
          const parts = path.split("/").filter(Boolean);
          const baseFile = parts[parts.length - 1] || path;
          const derivedName = /^skill\.(md|markdown|txt)$/i.test(baseFile) && parts.length >= 2 ? parts[parts.length - 2] : baseFile;
          candidates.push(...parseImportedSkill(strFromU8(data), derivedName));
          importedEntries++;
        }
      } else {
        if (!/\.(json|md|markdown|txt)$/i.test(file.name)) {
          toast("Upload a JSON, Markdown, text, or ZIP skill file", "err");
          setSkImportBusy(false);
          return;
        }
        const text = await file.text();
        candidates.push(...parseImportedSkill(text, file.name));
      }

      if (!candidates.length) {
        toast("No valid SKILL.md or skill JSON files found", "err");
        setSkImportBusy(false);
        return;
      }

      let imported = 0;
      for (const skill of candidates.slice(0, 100)) {
        const d = await api({
          action: "skill_import",
          bundle: {
            name: skill.name,
            description: skill.description,
            instructions: skill.instructions,
            slashCommand: skill.slashCommand,
            tags: ["imported"]
          }
        });
        if (d?.success !== false) imported++;
      }
      toast(imported ? `${imported} skill${imported === 1 ? "" : "s"} imported` : "Skill import failed", imported ? "ok" : "err");
      await loadSkills();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not read the skill file";
      setSkErr(message);
      toast(message, "err");
    } finally {
      setSkImportBusy(false);
    }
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

  const AUTO_SUGGESTIONS = [
    { title: "Industry news digest", desc: "Send a morning rundown of AI, tech, and India market news.", prompt: "Every morning at 8 AM IST, send a concise digest of top AI and India tech news." },
    { title: "Morning Inbox Digest", desc: "Summarize unread messages, deadlines, and urgent replies.", prompt: "Every weekday at 9 AM IST, summarize my urgent emails and action items." },
    { title: "Draft Weekly notes", desc: "Scan updates from this week and draft a clean standup summary.", prompt: "Every Friday at 6 PM IST, draft my weekly progress notes and next steps." },
    { title: "GitHub PR Watcher", desc: "Check open pull requests, CI failures, and review requests.", prompt: "Every morning at 10 AM IST, list my open GitHub pull requests and failing checks." },
    { title: "Study Revision Ping", desc: "Send a 5-question flashcard quiz on your active topic.", prompt: "Every evening at 7 PM IST, remind me to review key formulas and quiz me." },
    { title: "Cloudflare Health Check", desc: "Review worker status, errors, and traffic spikes automatically.", prompt: "Every day at 9 AM IST, inspect my Cloudflare Workers health and alert on errors." }
  ];
  const visibleSuggestions = [0, 1, 2].map((i) => AUTO_SUGGESTIONS[(tplOffset + i) % AUTO_SUGGESTIONS.length]);

  const submitQuickAutomation = async () => {
    const text = autoDraft.trim();
    if (!text) return;
    setAutoDraft("");
    const res = await api({ action: "reminder_set", message: text, text });
    if (res && res.success !== false) {
      toast("Automation scheduled! Check Reminders tab.", "ok");
      void loadReminders();
    } else if (onRunInChat) {
      onRunInChat(`Set up this automation: ${text}`);
    } else {
      toast(res?.error || "Could not create automation", "err");
    }
  };

  return (
    <div className="nx-page">
      <div className="nx-page-inner nx-auto-page-inner">
        <div className="nx-page-header">
          <div>
            <h1 className="nx-page-title">Automations</h1>
            <p className="nx-page-desc">Scheduled workflows, persistent @Bots, 100 Skills, Specialist Agents, and Reminders.</p>
          </div>
        </div>

        <div className="nx-subtabs">
          <button className={`nx-subtab${tab === "overview" ? " active" : ""}`} onClick={() => setTab("overview")}>Automations</button>
          <button className={`nx-subtab${tab === "bots" ? " active" : ""}`} onClick={() => { setTab("bots"); void loadBots(); }}>@Bots / Teammates</button>
          <button className={`nx-subtab${tab === "skills" ? " active" : ""}`} onClick={() => { setTab("skills"); void loadSkills(); }}>Skills &amp; Packs</button>
          <button className={`nx-subtab${tab === "agents" ? " active" : ""}`} onClick={() => { setTab("agents"); void loadAgents(); }}>Specialist Agents</button>
          <button className={`nx-subtab${tab === "reminders" ? " active" : ""}`} onClick={() => { setTab("reminders"); void loadReminders(); }}>Reminders</button>
          <button className={`nx-subtab${tab === "outcomes" ? " active" : ""}`} onClick={() => { setTab("outcomes"); void loadDispatches(); }}>Outcomes &amp; Dispatch</button>
          <button className={`nx-subtab${tab === "approvals" ? " active" : ""}`} onClick={() => { setTab("approvals"); void loadApprovals(); }}>Workflows &amp; Approvals</button>
        </div>

        {tab === "overview" && (
          <div className="nx-auto-overview">
            <div className="nx-auto-empty">
              <div className="nx-auto-float-icons" aria-hidden="true">
                <span className="nx-auto-fi a"><Clock size={18} /></span>
                <span className="nx-auto-fi b"><ListChecks size={18} /></span>
                <span className="nx-auto-fi c"><Calendar size={18} /></span>
              </div>
              <h2>Automate anything with Computer</h2>
              <p>Run workflows on a custom schedule or when specific conditions are met and get results delivered automatically.</p>
              <button type="button" className="nx-btn primary sm" onClick={() => setTab("reminders")}>
                <Plus size={13} /> Create
              </button>
            </div>

            <div className="nx-auto-dock">
              <div className="nx-auto-sug-head">
                <span>Suggested for you</span>
                <button
                  type="button"
                  className="nx-icon-btn"
                  title="Shuffle suggestions"
                  onClick={() => setTplOffset((n) => (n + 3) % AUTO_SUGGESTIONS.length)}
                >
                  <Shuffle size={13} />
                </button>
              </div>
              <div className="nx-auto-sug-grid">
                {visibleSuggestions.map((s) => (
                  <button
                    key={s.title}
                    type="button"
                    className="nx-auto-sug-card"
                    onClick={() => setAutoDraft(s.prompt)}
                  >
                    <FileText size={14} className="nx-muted" />
                    <strong>{s.title}</strong>
                    <small>{s.desc}</small>
                  </button>
                ))}
              </div>
              <div className="nx-auto-composer">
                <input
                  placeholder="Or type what you want your automation to do"
                  value={autoDraft}
                  onChange={(e) => setAutoDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") void submitQuickAutomation(); }}
                />
                <div className="nx-auto-comp-bar">
                  <div className="nx-row-nowrap" style={{ gap: 6 }}>
                    <button type="button" className="nx-plus-btn" onClick={() => setTab("reminders")} title="Full schedule form">
                      <Plus size={14} />
                    </button>
                    <span className="nx-auto-chip"><Monitor size={12} /> Computer</span>
                  </div>
                  <div className="nx-row-nowrap" style={{ gap: 6 }}>
                    <CustomSelect
                      value={autoEffort}
                      options={[
                        { value: "Light", label: "Light", desc: "Fast everyday runs" },
                        { value: "Balanced", label: "Balanced", desc: "Thoughtful multi-step" },
                        { value: "Deep", label: "Deep", desc: "Full research & verification" }
                      ]}
                      onChange={(next) => setAutoEffort(next as any)}
                      size="sm"
                      align="right"
                      ariaLabel="Automation depth"
                    />
                    <button
                      type="button"
                      className="nx-send-btn nx-ref-orb"
                      disabled={!autoDraft.trim()}
                      onClick={() => void submitQuickAutomation()}
                      title="Create automation"
                    >
                      <ArrowUp size={15} />
                    </button>
                  </div>
                </div>
              </div>
              <div className="nx-auto-ctx-row">
                <button type="button" onClick={() => setTab("bots")}><Hash size={11} /> Choose a teammate</button>
                <button type="button" onClick={() => setTab("skills")}><Plug size={11} /> Skills &amp; plugins</button>
                <span className="nx-auto-ctx-static"><Cloud size={11} /> Cloud</span>
              </div>
            </div>
          </div>
        )}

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

            <div className="nx-panel" style={{ gap: 12 }}>
              <div className="nx-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 7 }}>
                    <Library size={15} color="var(--accent)" /> NEXUS Skill Library
                  </h3>
                  <div className="nx-muted" style={{ fontSize: 12, marginTop: 4 }}>100 reusable NEXUS slash skills — add with one click, import .md/.json/.zip (up to 20 MB), or run <code>/install-skill</code> in chat.</div>
                </div>
                <div className="nx-row" style={{ gap: 6 }}>
                  <input
                    className="nx-input"
                    style={{ width: 160, height: 32 }}
                    value={skSearch}
                    onChange={(event) => setSkSearch(event.target.value)}
                    placeholder="Search library…"
                    aria-label="Search skill library"
                  />
                <label className="nx-btn sm" style={{ cursor: skImportBusy ? "wait" : "pointer", opacity: skImportBusy ? 0.7 : 1 }}>
                  <Upload size={12} /> {skImportBusy ? "Importing…" : "Import Skills"}
                  <input
                    type="file"
                    accept=".json,.md,.markdown,.txt,.zip"
                    disabled={skImportBusy}
                    style={{ display: "none" }}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) void importSkillFile(file);
                    }}
                  />
                </label>
              </div>
              </div>
              <div className="nx-muted" style={{ fontSize: 11.5 }}>Supports SKILL.md, Markdown, text, JSON, JSON bundles, and ZIP archives up to 20 MB. ZIP imports up to 100 skill files.</div>
              <div className="nx-grid-3" style={{ maxHeight: 360, overflowY: "auto", paddingRight: 4 }}>
                {SKILL_LIBRARY.filter((skill) =>
                  !skSearch.trim() ||
                  `${skill.name} ${skill.description} ${skill.slashCommand}`.toLowerCase().includes(skSearch.trim().toLowerCase())
                ).map((skill) => (
                  <div className="nx-item-card" key={skill.slashCommand}>
                    <div className="nx-row" style={{ justifyContent: "space-between", gap: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        <strong style={{ fontSize: 13, display: "flex", alignItems: "center", gap: 6 }}>
                          <SkillBadgeIcon id={skill.slashCommand} /> {skill.name}
                        </strong>
                        <div className="nx-muted" style={{ fontSize: 11.5, marginTop: 3 }}>/{skill.slashCommand}</div>
                      </div>
                      <button
                        className="nx-btn sm"
                        disabled={busyKey === `catalog_${skill.slashCommand}`}
                        onClick={() => void installSkillCatalogItem(skill)}
                        title={`Add ${skill.name}`}
                      >
                        <Plus size={12} /> {busyKey === `catalog_${skill.slashCommand}` ? "…" : "Add"}
                      </button>
                    </div>
                    <div className="nx-muted" style={{ fontSize: 12, lineHeight: 1.4, marginTop: 7 }}>{skill.description}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="nx-panel">
              <div className="nx-row" style={{ justifyContent: "space-between" }}>
                <h3>Saved Skills ({skills.length})</h3>
                <div className="nx-row" style={{ gap: 6 }}>
                  <input
                    className="nx-input"
                    style={{ width: 180, height: 32 }}
                    value={skSearch}
                    onChange={(event) => setSkSearch(event.target.value)}
                    placeholder="Search skills…"
                    aria-label="Search saved skills"
                  />
                  <button className="nx-btn sm" onClick={() => void loadSkills()}><RefreshCw size={12} /> Refresh</button>
                </div>
              </div>
              {skills.length > 0 ? (
                <div className="nx-grid-2">
                  {skills.filter((skill) =>
                    !skSearch.trim() ||
                    `${skill.name || ""} ${skill.description || ""} ${skill.slashCommand || ""}`
                      .toLowerCase()
                      .includes(skSearch.trim().toLowerCase())
                  ).map((s) => (
                    <div className="nx-item-card" key={s.id}>
                      <div className="nx-row" style={{ justifyContent: "space-between" }}>
                        <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <SkillBadgeIcon id={s.slashCommand || s.name || s.id} /> {s.name}
                        </strong>
                        <div className="nx-row" style={{ gap: 4 }}>
                          {onRunInChat && (
                            <button className="nx-chip active" onClick={() => onRunInChat(`/${(s.slashCommand || s.id).replace(/^\//, "")} `)} title="Use this skill in Chat">
                              <MessageSquare size={11} /> Use in Chat
                            </button>
                          )}
                          <button className="nx-chip" onClick={async () => {
                            const d = await api({ action: "skill_export", id: s.id, skillId: s.id });
                            if (d?.bundle || d?.skill || d?.markdown || d?.content) {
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
