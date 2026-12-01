#!/usr/bin/env python3
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE4_MEMORY_SKIP_MCP" in w:
    print("already"); sys.exit(0)
old3 = '''  // PHASE_B_DAY46 — also when planner wrongly chose web_search (e.g. "cloudflare whoami")
  if ((thinking.action === "general_chat" || thinking.action === "web_search") && typeof ensureMcpToolsForMessage === "function") {'''
new3 = '''  // PHASE4_MEMORY_SKIP_MCP — define once for all MCP force gates
  const isMemoryUtterance = /\\b(remember|yaad\\s*rakh|memory_save|forget that)\\b/i.test(String(message||""));
  // PHASE_B_DAY46 — also when planner wrongly chose web_search (e.g. "cloudflare whoami")
  if (!isMemoryUtterance && (thinking.action === "general_chat" || thinking.action === "web_search") && typeof ensureMcpToolsForMessage === "function") {'''
if old3 not in w:
    print("MISS ensure"); sys.exit(1)
w = w.replace(old3, new3, 1)
w = w.replace(
    'if ((thinking.action === "general_chat" || thinking.action === "web_search") && typeof listMcpTools === "function") {',
    'if (!isMemoryUtterance && (thinking.action === "general_chat" || thinking.action === "web_search") && typeof listMcpTools === "function") {',
    1)
w = w.replace(
    'if ((thinking.action === "general_chat" || thinking.action === "web_search") && /\\b(cloudflare|github|vercel|netlify|supabase|linear|notion)\\b/i.test(String(message||"")) && /\\b(whoami|identity|profile|connected)\\b/i.test(String(message||""))) {',
    'if (!isMemoryUtterance && (thinking.action === "general_chat" || thinking.action === "web_search") && /\\b(cloudflare|github|vercel|netlify|supabase|linear|notion)\\b/i.test(String(message||"")) && /\\b(whoami|identity|profile|connected)\\b/i.test(String(message||""))) {',
    1)
Path("worker.ts").write_text(w)
assert "PHASE4_MEMORY_SKIP_MCP" in Path("worker.ts").read_text()
print("DONE")
