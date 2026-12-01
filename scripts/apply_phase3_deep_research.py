#!/usr/bin/env python3
"""Phase 3 — Deep Research multi-query + cited report prompt. No model/MCP/code break."""
from pathlib import Path
import sys

w = Path("worker.ts").read_text(encoding="utf-8")
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
if "PHASE3_DEEP_RESEARCH" in w:
    print("already"); sys.exit(0)

changes = 0

old = '''  try {
    if (reasoning.plan && reasoning.plan.needsSearch && reasoning.plan.complexity === "complex" && didRunWebSearch) {
      const thin = !webSources.length || (webSources.length < 2);
      if (thin) {
        const q2 = String(query || "").trim() + " key facts statistics sources " + getCurrentDate().full;
        const search2 = await performWebSearch(q2);
        if (search2 && search2.content && search2.content.length > 80) {
          enrichedContext = "\\n\\n**LIVE SEARCH (pass 2):**\\n" + search2.content + "\\n" + enrichedContext;
          if (search2.sources && search2.sources.length) {
            webSources = normalizeWebSources((webSources || []).concat(search2.sources));
          }
          agentSteps.push({ title: "Deepen search", detail: "Second pass for complex query", status: "done" });
        }
      }
    }
  } catch (e2) {
    console.error("PHASE2 second search", e2 && e2.message);
    agentSteps.push({ title: "Deepen search", detail: "failed soft", status: "blocked" });
  }

  let finalPrompt;'''

new = '''  try {
    if (reasoning.plan && reasoning.plan.needsSearch && reasoning.plan.complexity === "complex" && didRunWebSearch) {
      const thin = !webSources.length || (webSources.length < 2);
      if (thin) {
        const q2 = String(query || "").trim() + " key facts statistics sources " + getCurrentDate().full;
        const search2 = await performWebSearch(q2);
        if (search2 && search2.content && search2.content.length > 80) {
          enrichedContext = "\\n\\n**LIVE SEARCH (pass 2):**\\n" + search2.content + "\\n" + enrichedContext;
          if (search2.sources && search2.sources.length) {
            webSources = normalizeWebSources((webSources || []).concat(search2.sources));
          }
          agentSteps.push({ title: "Deepen search", detail: "Second pass for complex query", status: "done" });
        }
      }
    }
  } catch (e2) {
    console.error("PHASE2 second search", e2 && e2.message);
    agentSteps.push({ title: "Deepen search", detail: "failed soft", status: "blocked" });
  }

  // PHASE3_DEEP_RESEARCH — multi-angle search + report-style synthesis
  let deepResearchMode = false;
  try {
    const qstr = String(query || "");
    const explicitDeep = /\\b(deep research|in-?depth research|comprehensive (?:report|analysis)|research report|with (?:full )?citations)\\b/i.test(qstr);
    const autoDeep = !!(reasoning.plan && reasoning.plan.needsSearch && reasoning.plan.complexity === "complex" && qstr.length > 50);
    deepResearchMode = explicitDeep || autoDeep;
    if (deepResearchMode) {
      agentSteps.push({ title: "Deep research", detail: explicitDeep ? "explicit" : "auto-complex", status: "done" });
      const angles = [
        qstr.trim() + " overview key facts " + getCurrentDate().year,
        qstr.trim() + " statistics data trends India global " + getCurrentDate().year,
        qstr.trim() + " challenges risks criticism limitations"
      ];
      let angleIdx = 0;
      for (const aq of angles) {
        angleIdx++;
        try {
          if (angleIdx === 1 && webSources.length >= 3) continue;
          const sr = await performWebSearch(aq);
          if (sr && sr.content && sr.content.length > 60) {
            enrichedContext = "\\n\\n**DEEP RESEARCH angle " + angleIdx + ":**\\n" + sr.content.substring(0, 3500) + "\\n" + enrichedContext;
            if (sr.sources && sr.sources.length) {
              webSources = normalizeWebSources((webSources || []).concat(sr.sources));
            }
            didRunWebSearch = true;
            agentSteps.push({ title: "Research angle " + angleIdx, detail: "sources +" + ((sr.sources && sr.sources.length) || 0), status: "done" });
          }
        } catch (ae) {
          agentSteps.push({ title: "Research angle " + angleIdx, detail: "soft fail", status: "blocked" });
        }
      }
    }
  } catch (de) {
    console.error("PHASE3 deep research", de && de.message);
  }

  let finalPrompt;'''

if old in w:
    w = w.replace(old, new, 1)
    changes += 1
    print("1 deep multi-angle")
else:
    print("MISS 1")

old_p = '''    finalPrompt = getMasterPrompt() + "\\n\\n**Language: " + (INDIAN_LANGUAGES[responseLanguage]?.name || responseLanguage) + "**\\n**Today: " + TODAY + "**\\n**Complexity: " + (reasoning.plan?.complexity || "medium") + "**\\n**Approach: " + (reasoning.plan?.approach || "direct") + "**\\n\\n" + enrichedContext + "\\n\\n**Query:** " + query;'''

new_p = '''    finalPrompt = getMasterPrompt() + "\\n\\n**Language: " + (INDIAN_LANGUAGES[responseLanguage]?.name || responseLanguage) + "**\\n**Today: " + TODAY + "**\\n**Complexity: " + (reasoning.plan?.complexity || "medium") + "**\\n**Approach: " + (reasoning.plan?.approach || "direct") + "**\\n\\n" + enrichedContext + "\\n\\n**Query:** " + query;
    // PHASE3_DEEP_RESEARCH report format
    if (typeof deepResearchMode !== "undefined" && deepResearchMode) {
      finalPrompt += "\\n\\n**DEEP RESEARCH OUTPUT FORMAT (required):**\\n" +
        "1. Start with a 3–6 sentence executive summary.\\n" +
        "2. Then ## sections with clear headings and bullet findings.\\n" +
        "3. Cite sources inline as [1], [2] matching the source list when you use them.\\n" +
        "4. End with ## Sources listing the numbered titles/URLs you relied on.\\n" +
        "5. Be specific; prefer numbers and dates from LIVE SEARCH blocks. Do not invent statistics.\\n" +
        "6. If evidence is thin, say so explicitly.";
    }'''

if old_p in w:
    w = w.replace(old_p, new_p, 1)
    changes += 1
    print("2 report prompt")
else:
    print("MISS 2")

Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE", changes)
if changes < 2:
    sys.exit(1)
