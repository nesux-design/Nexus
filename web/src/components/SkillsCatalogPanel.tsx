import { useMemo, useState } from "react";
import {
  ArrowRight, Check, ChevronRight, FileText, Folder, FolderOpen, Link2, Plus
} from "lucide-react";
import { copyText } from "../lib/api";
import type { ToastFn } from "../lib/types";
import { CustomSelect } from "./CustomSelect";

interface SkillEntry {
  id: string;
  name: string;
  desc: string;
  category: string;
  publisher: string;
  prompt: string;
  workflow: string[];
}

const RAW_SKILLS: Array<[string, string, string, string]> = [
  // Productivity & Collaboration
  ["JSON Canvas", "Turn ideas into JSON Canvas mind maps, flowcharts, and project boards.", "Productivity & Collaboration", "NEXUS Core"],
  ["Obsidian Bases", "Build structured bases with tables, cards, and dynamic filters.", "Productivity & Collaboration", "NEXUS Core"],
  ["Obsidian Markdown", "Write clean notes with wikilinks, callouts, and structured YAML frontmatter.", "Productivity & Collaboration", "NEXUS Core"],
  ["Meeting Notes", "Turn raw transcripts into crisp decisions, owners, and action items.", "Productivity & Collaboration", "NEXUS Core"],
  ["Executive Summary", "Compress long documents without losing key risks or caveats.", "Productivity & Collaboration", "NEXUS Core"],
  ["SOP Writer", "Draft repeatable standard operating procedures with clear ownership.", "Productivity & Collaboration", "NEXUS Core"],
  // Growing Businesses
  ["Account Outreach", "Research target accounts and craft crisp personalized outreach.", "Growing Businesses", "NEXUS Growth"],
  ["Account Profiles", "Compile deep company profiles with market position and key metrics.", "Growing Businesses", "NEXUS Growth"],
  ["Billable Hours", "Estimate accurate billable hours and project milestones for client work.", "Growing Businesses", "NEXUS Growth"],
  ["Brand Inspiration", "Analyze standout sites and extract typography, spacing, and visual cues.", "Growing Businesses", "NEXUS Growth"],
  ["Brand Reputation", "Monitor sentiment and synthesize public feedback into clear action items.", "Growing Businesses", "NEXUS Growth"],
  ["Competitive Intel", "Track competitor launches, pricing shifts, and positioning changes.", "Growing Businesses", "NEXUS Growth"],
  // Engineering
  ["Code Review", "Audit diffs for correctness, security, edge cases, and maintainability.", "Engineering", "NEXUS Engineering"],
  ["Ruthless Debugger", "5-gate evidence-first debugging with root-cause proof and regression tests.", "Engineering", "NEXUS Engineering"],
  ["Architecture Review", "Evaluate system boundaries, failure modes, scaling limits, and trade-offs.", "Engineering", "NEXUS Engineering"],
  ["Security Audit", "Identify OWASP issues, auth flaws, and injection risks with exact patches.", "Engineering", "NEXUS Engineering"],
  ["Three.js Studio", "Build responsive 3D interactive WebGL scenes and shader experiences.", "Engineering", "NEXUS Engineering"],
  ["API Design", "Design clean, versioned REST and streaming APIs with strict schemas.", "Engineering", "NEXUS Engineering"],
  ["Refactoring", "Simplify legacy modules safely while keeping all existing behavior intact.", "Engineering", "NEXUS Engineering"],
  ["Test Generation", "Write focused unit and adversarial edge-case regression suites.", "Engineering", "NEXUS Engineering"],
  ["SQL Optimizer", "Diagnose slow queries, missing indexes, and execution plans.", "Engineering", "NEXUS Engineering"],
  // Marketing
  ["Content Hierarchy", "Restructure landing copy for clarity, scannability, and conversion.", "Marketing", "NEXUS Growth"],
  ["Brand Voice", "Keep tone sharp, authentic, and consistent across every channel.", "Marketing", "NEXUS Growth"],
  ["Launch Checklist", "Ship new releases smoothly with complete pre-launch readiness checks.", "Marketing", "NEXUS Growth"],
  // Commerce
  ["Store Performance", "Generate weekly storefront reviews covering AOV, conversion, and churn.", "Commerce", "Public"],
  ["Catalog Audit", "Compare product assortments, pricing gaps, and top-selling categories.", "Commerce", "Public"],
  ["Proposal Writer", "Create persuasive client proposals backed by scope and deliverables.", "Commerce", "Public"],
  // Investing & Markets
  ["Market Scan", "Synthesize sector trends, catalysts, and macro risks with citations.", "Investing & Markets", "Public"],
  ["Company Comps", "Build clean comparison tables with revenue growth and valuation multiples.", "Investing & Markets", "Public"],
  ["Budget Review", "Analyze variance, cash burn, and practical cost-optimization scenarios.", "Investing & Markets", "Public"],
  // Design & AI
  ["Design Tokens", "Build semantic color, spacing, type, and motion token systems.", "Design & UX", "NEXUS Design"],
  ["Accessibility Audit", "Catch contrast, keyboard, focus, and ARIA issues with exact CSS fixes.", "Design & UX", "NEXUS Design"],
  ["UX Critique", "Review screens for friction, hierarchy, empty states, and polish.", "Design & UX", "NEXUS Design"],
  ["Prompt Optimizer", "Refine prompts with clear constraints, schemas, and evaluation tests.", "AI & Agents", "NEXUS Core"],
  ["RAG Auditor", "Audit retrieval grounding, chunking quality, and hallucination defenses.", "AI & Agents", "NEXUS Core"],
  ["Eval Builder", "Create deterministic regression suites to verify AI quality.", "AI & Agents", "NEXUS Core"]
];

const SKILLS: SkillEntry[] = RAW_SKILLS.map(([name, desc, category, publisher]) => {
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return {
    id,
    name,
    desc,
    category,
    publisher,
    prompt: `Use the ${name} skill`,
    workflow: [
      `Inspect the user request, inputs, and constraints before acting.`,
      `Verify facts and edge cases against real files or live sources.`,
      `Deliver a concise, structured, directly usable result.`,
      `Include clear verification notes or next steps.`
    ]
  };
});

export function SkillsCatalogPanel({
  searchQuery,
  scope,
  toast,
  onRunInChat
}: {
  searchQuery: string;
  scope: "discover" | "installed";
  toast: ToastFn;
  onRunInChat?: (prompt: string) => void;
}) {
  const [publisher, setPublisher] = useState("all");
  const [catFilter, setCatFilter] = useState("all");
  const [installedIds, setInstalledIds] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem("nx_installed_skills_v1") || '["ruthless-debugger","code-review","security-audit"]'); } catch { return ["ruthless-debugger"]; }
  });
  const [detailSkill, setDetailSkill] = useState<SkillEntry | null>(null);
  const [activeFile, setActiveFile] = useState<"SKILL.md" | "references/guide.md" | "examples/sample.md">("SKILL.md");
  const [fileView, setFileView] = useState<"preview" | "markdown">("preview");

  const toggleInstall = (s: SkillEntry) => {
    setInstalledIds((prev) => {
      const has = prev.includes(s.id);
      const next = has ? prev.filter((x) => x !== s.id) : [...prev, s.id];
      try { localStorage.setItem("nx_installed_skills_v1", JSON.stringify(next)); } catch (err) { console.warn("Could not save installed skills", err); }
      toast(has ? `Removed ${s.name}` : `Installed ${s.name}`, "ok");
      return next;
    });
  };

  const publishers = useMemo(() => [
    { value: "all", label: "All publishers" },
    ...Array.from(new Set(SKILLS.map((s) => s.publisher))).map((p) => ({ value: p, label: p }))
  ], []);

  const categories = useMemo(() => [
    { value: "all", label: "All categories" },
    ...Array.from(new Set(SKILLS.map((s) => s.category))).map((c) => ({ value: c, label: c }))
  ], []);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return SKILLS.filter((s) => {
      if (scope === "installed" && !installedIds.includes(s.id)) return false;
      if (publisher !== "all" && s.publisher !== publisher) return false;
      if (catFilter !== "all" && s.category !== catFilter) return false;
      if (!q) return true;
      return `${s.name} ${s.desc} ${s.category} ${s.publisher}`.toLowerCase().includes(q);
    });
  }, [catFilter, installedIds, publisher, scope, searchQuery]);

  const grouped = useMemo(() => {
    const map = new Map<string, SkillEntry[]>();
    for (const s of filtered) {
      if (!map.has(s.category)) map.set(s.category, []);
      map.get(s.category)!.push(s);
    }
    return [...map.entries()];
  }, [filtered]);

  if (detailSkill) {
    const isInstalled = installedIds.includes(detailSkill.id);
    const mdContent = activeFile === "SKILL.md"
      ? `---\nname: ${detailSkill.id}\ndescription: ${detailSkill.desc}\npublisher: ${detailSkill.publisher}\n---\n\n# ${detailSkill.name}\n\n${detailSkill.desc}\n\n## Workflow\n${detailSkill.workflow.map((w, i) => `${i + 1}. ${w}`).join("\n")}`
      : activeFile === "references/guide.md"
        ? `# ${detailSkill.name} — Reference Guide\n\n- Category: ${detailSkill.category}\n- Publisher: ${detailSkill.publisher}\n- Compatible with: NEXUS Chat, NEXUS Computer, and NEXUS CLI.`
        : `# Example Prompt\n\n"${detailSkill.prompt} on my current workspace and explain key findings."`;

    return (
      <div className="nx-skill-detail nx-fade-in">
        <div className="nx-pd-breadcrumb">
          <button type="button" onClick={() => setDetailSkill(null)}>Skills</button>
          <ChevronRight size={13} />
          <span>{detailSkill.name}</span>
        </div>

        <div className="nx-pd-hero">
          <div className="nx-pd-hero-left">
            <div className="nx-skill-detail-ico"><FileText size={22} /></div>
            <div className="nx-pd-hero-text">
              <div className="nx-pd-title-row"><h1>{detailSkill.name}</h1></div>
              <p>{detailSkill.desc}</p>
              <div className="nx-pd-byline">by {detailSkill.publisher}</div>
            </div>
          </div>
          <div className="nx-row-nowrap" style={{ gap: 8 }}>
            <button type="button" className={`nx-btn sm${isInstalled ? "" : " primary"}`} onClick={() => toggleInstall(detailSkill)}>
              {isInstalled ? <><Check size={13} /> Installed</> : <><Plus size={13} /> Install</>}
            </button>
            <button
              type="button"
              className="nx-icon-btn"
              title="Copy skill link"
              onClick={async () => {
                await copyText(`${window.location.origin}/app?skill=${encodeURIComponent(detailSkill.id)}`);
                toast("Skill link copied", "ok");
              }}
            >
              <Link2 size={15} />
            </button>
          </div>
        </div>

        <section className="nx-pd-sec">
          <h2>Try asking</h2>
          <button
            type="button"
            className="nx-skill-try-pill"
            onClick={() => onRunInChat?.(detailSkill.prompt)}
          >
            <span>{detailSkill.prompt}</span>
            <ArrowRight size={13} />
          </button>
        </section>

        <section className="nx-pd-sec">
          <h2>Files</h2>
          <div className="nx-skill-files-box">
            <aside className="nx-skill-tree">
              <div className="nx-skill-tree-hdr"><FolderOpen size={12} /> Files</div>
              <button type="button" className={activeFile === "SKILL.md" ? "active" : ""} onClick={() => setActiveFile("SKILL.md")}>
                <FileText size={12} /> SKILL.md
              </button>
              <div className="nx-skill-tree-dir"><Folder size={12} /> references</div>
              <button type="button" className={`sub${activeFile === "references/guide.md" ? " active" : ""}`} onClick={() => setActiveFile("references/guide.md")}>
                <FileText size={12} /> guide.md
              </button>
              <div className="nx-skill-tree-dir"><Folder size={12} /> examples</div>
              <button type="button" className={`sub${activeFile === "examples/sample.md" ? " active" : ""}`} onClick={() => setActiveFile("examples/sample.md")}>
                <FileText size={12} /> sample.md
              </button>
            </aside>
            <div className="nx-skill-file-pane">
              <div className="nx-skill-file-top">
                <span>{activeFile}</span>
                <div className="nx-plugins-seg">
                  <button type="button" className={fileView === "preview" ? "active" : ""} onClick={() => setFileView("preview")}>Preview</button>
                  <button type="button" className={fileView === "markdown" ? "active" : ""} onClick={() => setFileView("markdown")}>Markdown</button>
                </div>
              </div>
              {fileView === "markdown" ? (
                <pre className="nx-skill-md-raw">{mdContent}</pre>
              ) : (
                <div className="nx-skill-md-preview">
                  <h3>{detailSkill.name}</h3>
                  <p>{detailSkill.desc}</p>
                  <h4>Workflow</h4>
                  <ol>
                    {detailSkill.workflow.map((w) => <li key={w}>{w}</li>)}
                  </ol>
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="nx-pd-sec">
          <h2>Information</h2>
          <div className="nx-pd-info-grid">
            <span>Publisher</span><div>{detailSkill.publisher}</div>
            <span>Categories</span><div><span className="nx-pd-cat-chip">{detailSkill.category}</span></div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="nx-skills-mkt nx-fade-in">
      <div className="nx-skills-mkt-filters">
        <CustomSelect value={publisher} options={publishers} onChange={setPublisher} size="sm" ariaLabel="Filter by publisher" />
        <CustomSelect value={catFilter} options={categories} onChange={setCatFilter} size="sm" align="right" ariaLabel="Filter by category" />
      </div>
      {grouped.length === 0 ? (
        <div className="nx-empty">No skills match your filter.</div>
      ) : (
        grouped.map(([catName, items]) => (
          <section key={catName} className="nx-skills-cat-sec">
            <div className="nx-skills-cat-head">
              <h3>{catName} <ChevronRight size={14} /></h3>
              <p>Curated workflows ready for NEXUS Chat and Computer.</p>
            </div>
            <div className="nx-skills-grid-3">
              {items.map((s) => {
                const isInst = installedIds.includes(s.id);
                return (
                  <div
                    key={s.id}
                    className="nx-skill-mkt-card"
                    onClick={() => {
                      setDetailSkill(s);
                      document.querySelector(".nx-page")?.scrollTo({ top: 0, behavior: "smooth" });
                      document.querySelector(".nx-stage")?.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                  >
                    <div className="nx-skill-mkt-top">
                      <strong>{s.name}</strong>
                      <button
                        type="button"
                        className={`nx-skill-plus-btn${isInst ? " installed" : ""}`}
                        title={isInst ? "Installed" : "Install skill"}
                        onClick={(e) => { e.stopPropagation(); toggleInstall(s); }}
                      >
                        {isInst ? <Check size={13} /> : <Plus size={14} />}
                      </button>
                    </div>
                    <p>{s.desc}</p>
                  </div>
                );
              })}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
