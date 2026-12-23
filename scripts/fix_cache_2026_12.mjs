import fs from "node:fs";

const p = "worker.ts";
let s = fs.readFileSync(p, "utf8");
const target = "!_hasInjectedMemories && !sessionContext.trim() && !_isLiveQuery";
if (!s.includes(target)) throw new Error("target missing");
s = s.replace(
  target,
  '!_hasInjectedMemories && !/## (?:Previous Conversation|Last Code|Last Image)|\\*\\*Conversation history:|\\*\\*PROJECT WORKSPACE:|\\*\\*RAG DOCUMENT SOURCES/.test(sessionContext) && !_isLiveQuery'
);
fs.writeFileSync(p, s, "utf8");
console.log("OK: cache eligibility fixed");
