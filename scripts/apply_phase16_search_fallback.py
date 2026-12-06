#!/usr/bin/env python3
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE16 always soft-fallback" in w:
    print("already"); sys.exit(0)
start = w.find("  let results = [];\n  try {\n    results = await memorySystem.searchChats(query);")
end = w.find("  if (!Array.isArray(results)) results = [];", start)
if start < 0 or end < 0:
    print("MISS", start, end); sys.exit(1)
new = """  let results = [];
  try {
    results = await memorySystem.searchChats(query);
  } catch (e) {
    results = [];
  }
  // PHASE16 always soft-fallback if empty
  if (!results || !results.length) {
    try {
      const all = await memorySystem.getChatFromSupabase();
      const list = Array.isArray(all) ? all : [];
      const q = query.toLowerCase();
      results = list.filter((c) => {
        const title = String(c.title || "").toLowerCase();
        const msgs = Array.isArray(c.messages) ? c.messages : [];
        if (title.includes(q)) return true;
        return msgs.some((m) => String(m.content || "").toLowerCase().includes(q));
      });
    } catch (e2) {
      if (!results) results = [];
    }
  }
  """
Path("worker.ts").write_text(w[:start] + new + w[end:])
print("DONE")
