/**
 * NEXUS Frontier v2 — Memory, Skills & Specialist Packs:
 *   #7  Dreaming — Background Self-Improving Memory Engine (cron + on-demand)
 *   #9  Memory Control Center + Sensitive-Topic Guard (view/edit/pin/pause/forget/export)
 *   #10 Skills 2.0 (triggers, slash commands, steps, toolScope, edit history & rollback)
 *   #13 Domain Agent Packs (8 specialist packs w/ sub-agents)
 */

import {
  nowIso, uid, slugify, userOk, jsonRes, errRes, safeParseJson,
  sanitizeText, upsertIndex, removeFromIndex, readIndex,
  computeLineDiff, jaccardScore, lexicalScore
} from "./utils.js";

// ═══════════════════════════════════════════════════════════════════════════
// #9 MEMORY CONTROL CENTER + SENSITIVE-TOPIC GUARD
// ═══════════════════════════════════════════════════════════════════════════

const ALWAYS_BLOCKED_PATTERNS = [
  { cat: "credentials", re: /\b(password|passwd|api[\s_-]?key|secret[\s_-]?key|access[\s_-]?token|bearer\s+[a-z0-9\-._]+|private[\s_-]?key|seed\s*phrase|recovery\s*code|cvv|otp\s*(?:is|:)?\s*\d{4,8})\b/i },
  { cat: "credentials", re: /\b(sk-[a-zA-Z0-9]{16,}|AIza[0-9A-Za-z\-_]{30,}|ghp_[a-zA-Z0-9]{30,}|xoxb-[a-zA-Z0-9\-]+)\b/ },
  { cat: "financial_secret", re: /\b(\d{4}[\s\-]?\d{4}[\s\-]?\d{4}[\s\-]?\d{4})\b/ }, // card-like 16 digits
  { cat: "govt_id", re: /\b([A-Z]{5}\d{4}[A-Z])\b/ } // PAN-like format
];

const OPTIONAL_SENSITIVE_PATTERNS = [
  { cat: "health", re: /\b(diagnos(?:ed|is)|prescription|medication|surgery|cancer|diabetes|HIV|depression|anxiety\s+disorder|bipolar|therapy|blood\s*pressure|symptom|medical\s+history|pregnant)\b/i },
  { cat: "politics", re: /\b(voted\s+for|political\s+party|my\s+politics|democrat|republican|bjp|congress\s+party|left[- ]wing|right[- ]wing|election\s+vote)\b/i },
  { cat: "religion", re: /\b(my\s+religion|i\s+convert(?:ed)?|atheist|agnostic|muslim|hindu|christian|sikh|buddhist|jewish)\b/i }
];

const DEFAULT_MEMORY_SETTINGS = {
  enabled: true,
  autoSave: true,
  dreamingEnabled: true,
  dreamingMode: "auto", // "auto" | "review"
  dreamIntervalHours: 12,
  allowSensitive: false,
  blockedCategories: ["credentials", "financial_secret", "govt_id", "health", "politics", "religion"]
};

function memKey(userId) { return `explicit_memory:${userId}`; }
function memSettingsKey(userId) { return `memory_settings:${userId}`; }

export function normalizeConversationHistory(history, options = {}) {
  if (!Array.isArray(history)) return [];
  const maxMessages = Number.isFinite(options.maxMessages) ? Math.max(1, Math.min(80, Math.floor(options.maxMessages))) : 24;
  const maxChars = Number.isFinite(options.maxChars) ? Math.max(200, Math.min(8000, Math.floor(options.maxChars))) : 1200;
  return history.slice(-maxMessages).flatMap((entry) => {
    if (!entry || typeof entry !== "object" || !["user", "assistant"].includes(entry.role)) return [];
    const content = typeof entry.content === "string" ? entry.content.trim().slice(0, maxChars) : "";
    return content ? [{ role: entry.role, content }] : [];
  });
}

export function mergeConversationHistory(savedHistory, clientHistory, options = {}) {
  const saved = Array.isArray(savedHistory) ? savedHistory : [];
  const maxChars = Number.isFinite(options.maxChars) ? Math.max(200, Math.min(8000, Math.floor(options.maxChars))) : 1200;
  const client = normalizeConversationHistory(clientHistory, { maxChars, maxMessages: options.maxMessages || 24 });
  if (!client.length) return saved;
  if (!saved.length) return client;
  const key = (entry) => `${entry?.role || ""}\n${String(entry?.content || "").trim().slice(0, maxChars)}`;
  const maxOverlap = Math.min(saved.length, client.length);
  for (let overlap = maxOverlap; overlap > 0; overlap--) {
    const savedTail = saved.slice(-overlap);
    if (savedTail.every((entry, i) => key(entry) === key(client[i]))) {
      return [...saved, ...client.slice(overlap)];
    }
  }
  const lastSavedKey = key(saved[saved.length - 1]);
  const lastSavedInClient = client.findLastIndex((entry) => key(entry) === lastSavedKey);
  if (lastSavedInClient >= 0) return [...saved, ...client.slice(lastSavedInClient + 1)];
  if (options.appendUnmatched && saved.length >= 24) {
    // Track saved key counts so legitimate repeated short replies ("yes", "ok") aren't dropped
    const counts = new Map();
    for (const s of saved) {
      const k = key(s);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const additions = [];
    for (const c of client) {
      const k = key(c);
      const rem = counts.get(k) || 0;
      if (rem > 0) counts.set(k, rem - 1);
      else additions.push(c);
    }
    return additions.length ? [...saved, ...additions] : saved;
  }
  return saved.length < 24 ? client : saved;
}

/** Build a compact deterministic rolling summary of older conversation turns so long chats retain early questions. */
export function buildRollingConversationSummary(messages, maxChars = 1400) {
  if (!Array.isArray(messages) || messages.length <= 24) return "";
  const older = messages.slice(0, -24);
  if (!older.length) return "";
  const lines = [];
  for (let i = 0; i < older.length; i++) {
    const m = older[i];
    if (!m || !["user", "assistant"].includes(m.role)) continue;
    const text = String(m.content || m.text || "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    const label = m.role === "user" ? "User" : "Assistant";
    const snippet = text.length > 140 ? `${text.slice(0, 137)}...` : text;
    lines.push(`- ${label}: ${snippet}`);
  }
  if (!lines.length) return "";
  // Keep earliest 4 lines + latest lines so opening context & recent older turns are both preserved
  const kept = lines.length <= 16 ? lines : [...lines.slice(0, 4), "- ...", ...lines.slice(-11)];
  return `Earlier conversation summary (${older.length} older messages):\n${kept.join("\n")}`.slice(0, maxChars);
}

// Cloudflare isolates may process concurrent requests for the same account.
// KV has no compare-and-swap, so serialize memory read/modify/write mutations
// per user inside the current isolate to avoid losing a sibling update.
const memoryWriteQueues = new Map();
export async function withMemoryWriteLock(userId, operation) {
  const key = String(userId || "");
  if (!key) throw new Error("A user id is required for a memory write");
  const previous = memoryWriteQueues.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  memoryWriteQueues.set(key, current);
  await previous.catch(() => {});
  try {
    return await operation();
  } finally {
    release();
    if (memoryWriteQueues.get(key) === current) memoryWriteQueues.delete(key);
  }
}

export async function getMemorySettings(env, userId) {
  const saved = await env.KV.get(memSettingsKey(userId), { type: "json" }).catch(() => null);
  return { ...DEFAULT_MEMORY_SETTINGS, ...(saved && typeof saved === "object" ? saved : {}) };
}

export function checkSensitiveMemory(text, settings = DEFAULT_MEMORY_SETTINGS) {
  const raw = String(text || "");
  for (const p of ALWAYS_BLOCKED_PATTERNS) {
    if (p.re.test(raw)) {
      return { blocked: true, hardBlock: true, category: p.cat, reason: `Sensitive secret (${p.cat}) is never stored in memory.` };
    }
  }
  const allowSensitive = !!settings?.allowSensitive;
  const blockedCats = new Set(Array.isArray(settings?.blockedCategories) ? settings.blockedCategories : DEFAULT_MEMORY_SETTINGS.blockedCategories);
  if (!allowSensitive) {
    for (const p of OPTIONAL_SENSITIVE_PATTERNS) {
      if (blockedCats.has(p.cat) && p.re.test(raw)) {
        return { blocked: true, hardBlock: false, category: p.cat, reason: `Sensitive category (${p.cat}) skipped unless allowSensitive is enabled.` };
      }
    }
  }
  return { blocked: false, hardBlock: false, category: null, reason: null };
}

export function inferMemoryCategory(text) {
  const s = String(text || "");
  if (/\b(prefer|always|never|style|tone|hinglish|hindi|english|concise|bullet|format|don't like|hate|dark mode|light mode|reply in)\b/i.test(s)) return "preference";
  if (/\b(project|building|repo|worker|app|backend|frontend|stack|using|deploy|working on|bna raha|bana raha)\b/i.test(s)) return "project";
  if (/\b(goal|target|plan|want to|learning|exam|prep|deadline|launch|preparing for|seekh raha)\b/i.test(s)) return "goal";
  if (/\b(my name|mera naam|i am|i'm|live in|moved to|shifted to|rehta|rehti|from |work as|work at|student|founder|developer|father|mother|papa|mummy|brother|sister|bhai|behen|wife|husband|birthday|class\s*\d+)\b/i.test(s)) return "profile";
  return "fact";
}

const RELATION_MAP = {
  father: "father", papa: "father", dad: "father", pitaji: "father",
  mother: "mother", mummy: "mother", mom: "mother", mataji: "mother",
  brother: "brother", bhai: "brother",
  sister: "sister", behen: "sister", didi: "sister",
  wife: "wife", patni: "wife",
  husband: "husband", pati: "husband",
  friend: "friend", dost: "friend"
};

/** Deterministic slot key for contradiction/fact-update resolution (English & Hinglish). */
export function extractMemorySlot(text) {
  const s = String(text || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!s || s.length < 4) return null;

  // Family & relationship names
  const enRel = s.match(/\bmy\s+(father|dad|mother|mom|brother|sister|wife|husband|friend)(?:'s\s+name)?\s+(?:is|name\s+is)\s+/i);
  if (enRel) return `relation:${RELATION_MAP[enRel[1].toLowerCase()] || enRel[1].toLowerCase()}_name`;
  const hiRel = s.match(/\b(?:mere|meri)\s+(father|papa|dad|pitaji|mother|mummy|mom|mataji|brother|bhai|sister|behen|didi|wife|patni|husband|pati|friend|dost)\s+ka\s+naam\b/i);
  if (hiRel) return `relation:${RELATION_MAP[hiRel[1].toLowerCase()] || hiRel[1].toLowerCase()}_name`;

  // User name
  if (/^(?:my name is|mera naam|i am called|call me)\b/i.test(s)) return "profile:name";

  // Location / city (handles updates like "moved to", "shifted to", "now in")
  if (/\b(?:i\s+(?:now\s+)?(?:live|reside|stay)\s+in|i\s+(?:just\s+)?(?:moved|shifted|relocated)\s+to|currently\s+(?:based\s+|living\s+)?in|ab\s+(?:main|mai)\s+\S+\s+m(?:e|ein)\s+reht[ai]|(?:main|mai)\s+\S+\s+m(?:e|ein)\s+reht[ai])\b/i.test(s)) {
    return "profile:city";
  }

  // Birthday
  if (/\b(?:my birthday is|mera birthday|mera janamdin|i was born on)\b/i.test(s)) return "profile:birthday";

  // Class / grade
  if (/\b(?:i study in class|i am in class|i'm in class|my class is|main class \d+ mein|grade \d+ student)\b/i.test(s)) return "profile:class";

  // Workplace / college
  if (/\b(?:i work at|i joined|my company is|main .* company mein kaam)\b/i.test(s)) return "profile:workplace";
  if (/\b(?:i study at|my college is|my school is|my university is|mera college|mera school)\b/i.test(s)) return "profile:education";
  if (/\b(?:i work as|my role is|my job is|i am a[n]?\s+(?:software|web|app|ui\/ux|product|data|ml|ai|frontend|backend|fullstack|full-stack|student|founder|designer|developer|engineer|teacher|doctor|writer))\b/i.test(s)) {
    return "profile:role";
  }

  // Reply language preference
  if (/\b(?:always|prefer|please)?\s*(?:reply|respond|answer|talk|bat|baat)\s+(?:to me\s+)?in\s+(?:hinglish|hindi|english|tamil|telugu|bengali|marathi|gujarati|roman hindi)\b/i.test(s) || /\b(?:hinglish|hindi|english)\s+me(?:in)?\s+(?:reply|jawab|baat)\s+kar/i.test(s)) {
    return "pref:reply_language";
  }

  // Favourite <thing>
  const favMatch = s.match(/\b(?:my fav(?:ou?rite)?|mera fav(?:ou?rite)?|meri fav(?:ou?rite)?|pasandida)\s+([a-z]{3,18})\s+(?:is|hai)\b/i);
  if (favMatch && !["thing", "part", "way"].includes(favMatch[1])) {
    return `pref:fav_${favMatch[1].toLowerCase()}`;
  }

  // Preferred programming language / editor / theme
  if (/\b(?:i prefer|my preferred)\s+(?:coding|programming)?\s*language\b/i.test(s)) return "pref:coding_lang";
  if (/\b(?:i prefer|use)\s+(?:dark|light|oled|minimal)\s+(?:mode|theme)\b/i.test(s)) return "pref:ui_theme";

  return null;
}

/**
 * Merges a new memory entry into an existing list with:
 * 1) Exact normalized dedup
 * 2) Same-slot contradiction/update resolution (keeps short history, doesn't burn an extra slot!)
 * 3) Near-duplicate same-category Jaccard merge (>= 0.85)
 */
export function mergeOrUpdateMemory(existingList, newEntry, maxKeep = 200) {
  const list = Array.isArray(existingList) ? existingList.filter(Boolean) : [];
  const cleanFact = sanitizeText(newEntry?.fact || "", 500);
  const norm = cleanFact.toLowerCase().replace(/\s+/g, " ");
  const now = newEntry?.updatedAt || nowIso();
  const slotKey = newEntry?.slotKey || extractMemorySlot(cleanFact);
  const category = newEntry?.category || inferMemoryCategory(cleanFact);

  // 1) Exact normalized duplicate
  const exactIdx = list.findIndex((m) => String(m?.fact || "").trim().toLowerCase().replace(/\s+/g, " ") === norm);
  if (exactIdx >= 0) {
    const refreshed = {
      ...list[exactIdx],
      slotKey: list[exactIdx].slotKey || slotKey || null,
      updatedAt: now,
      ...(newEntry?.pinned !== undefined ? { pinned: !!newEntry.pinned } : {})
    };
    const nextList = list.slice();
    nextList[exactIdx] = refreshed;
    return { list: nextList, memory: refreshed, deduplicated: true, updated: false, replacedFact: null };
  }

  // 2) Same-slot update / contradiction resolution
  if (slotKey) {
    const slotIdx = list.findIndex((m) => (m?.slotKey || extractMemorySlot(m?.fact)) === slotKey);
    if (slotIdx >= 0) {
      const prev = list[slotIdx];
      const prevHistory = Array.isArray(prev.history) ? prev.history : [];
      const history = [{ fact: prev.fact, updatedAt: prev.updatedAt || prev.savedAt || now }, ...prevHistory].slice(0, 3);
      const updated = {
        ...prev,
        fact: cleanFact,
        slotKey,
        category,
        source: newEntry?.source || prev.source || "explicit",
        updatedAt: now,
        previousFact: prev.fact,
        history,
        ...(newEntry?.pinned === true ? { pinned: true } : {})
      };
      const nextList = list.slice();
      nextList[slotIdx] = updated;
      return { list: nextList, memory: updated, deduplicated: false, updated: true, replacedFact: prev.fact };
    }
  }

  // 3) High-similarity near-duplicate merge (same category, unpinned or explicit)
  const nearIdx = list.findIndex((m) => !m.paused && (m.category || "fact") === category && jaccardScore(m.fact, cleanFact) >= 0.85);
  if (nearIdx >= 0) {
    const prev = list[nearIdx];
    const mergedFact = cleanFact.length >= String(prev.fact || "").length ? cleanFact : prev.fact;
    const updated = {
      ...prev,
      fact: mergedFact,
      slotKey: prev.slotKey || slotKey || null,
      updatedAt: now,
      ...(mergedFact !== prev.fact ? { previousFact: prev.fact } : {})
    };
    const nextList = list.slice();
    nextList[nearIdx] = updated;
    return { list: nextList, memory: updated, deduplicated: true, updated: mergedFact !== prev.fact, replacedFact: mergedFact !== prev.fact ? prev.fact : null };
  }

  // 4) Append brand new memory
  const created = {
    id: newEntry?.id || uid("mem"),
    fact: cleanFact,
    category,
    slotKey: slotKey || null,
    pinned: !!newEntry?.pinned,
    paused: !!newEntry?.paused,
    source: newEntry?.source || "explicit",
    savedAt: newEntry?.savedAt || now,
    updatedAt: now
  };
  const keep = maxKeep === Infinity ? 5000 : Math.max(1, Number(maxKeep) || 200);
  return {
    list: [...list, created].slice(-keep),
    memory: created,
    deduplicated: false,
    updated: false,
    replacedFact: null
  };
}

/** Expanded natural Hinglish + English deterministic fact extractor (zero LLM latency). */
export function extractNaturalFactCandidates(message) {
  const raw = String(message || "").trim();
  if (!raw || raw.length < 5 || raw.length > 600) return [];
  const looksLikeQuestion = /[?？]\s*$/.test(raw) || /^(?:kya|what|who|kaun|where|kahan|when|kab|why|kyon|how|kaise|do you remember|yaad hai|batao|tell me)\b/i.test(raw);
  const explicitMatch = raw.match(/\b(?:remember(?:\s+that)?|yaad\s*rakh(?:na|o)?(?:\s+ki)?|note\s+that|save\s+(?:this\s+)?(?:to\s+)?memory|hamesha\s+yaad\s+rakh(?:na|o)?)\s*[:,\-]?\s*(.+)$/i);
  if (explicitMatch && explicitMatch[1] && explicitMatch[1].trim().length >= 4 && !/[?？]\s*$/.test(explicitMatch[1])) {
    return [{ fact: explicitMatch[1].replace(/[.!]+$/, "").trim(), source: "explicit" }];
  }
  if (looksLikeQuestion) return [];

  const clauses = raw.split(/[\n;]|(?<=[.!])\s+/).map((c) => c.trim()).filter((c) => c.length >= 5 && c.length <= 260);
  const patterns = [
    /\b(?:mere|meri|mera|hamare|hamari)\s+(?:father|papa|dad|pitaji|mother|mummy|mom|mataji|brother|bhai|sister|behen|didi|wife|patni|husband|pati|friend|dost|girlfriend|boyfriend|partner|naam|name|nickname|college|school|university|branch|course|birthday|bday|city|shehar|gaon|home|project|app|startup|company|kaam|job|laptop|phone|stack|language|hobby|passion)\b/i,
    /\bmy\s+(?:father|dad|mother|mom|brother|sister|wife|husband|partner|friend|name|nickname|birthday|city|hometown|college|school|university|major|company|job|role|project|app|startup|stack|phone|laptop|hobby|fav(?:ou?rite)?\s+\w+)(?:'s\s+name)?\s+(?:is|are|was)\b/i,
    /\b(?:i\s+(?:now\s+)?live\s+in|i\s+(?:just\s+)?(?:moved|shifted|relocated)\s+to|i\s+am\s+from|i'm\s+from|currently\s+(?:based\s+|living\s+)?in|ab\s+(?:main|mai)\s+\S+\s+m(?:e|ein)\s+reht[ai]|(?:main|mai)\s+\S+\s+(?:se\s+hu|se\s+hoon|m(?:e|ein)\s+reht[ai]))\b/i,
    /\b(?:i\s+work\s+(?:at|as|on)|i\s+joined|i\s+study\s+(?:at|in)|i\s+am\s+(?:a|an)\s+(?:student|founder|developer|engineer|designer|creator|writer|teacher|doctor|freelancer|hacker|gamer)|i'm\s+(?:a|an|building|working\s+on|preparing\s+for|learning)|(?:main|mai)\s+(?:ek\s+)?(?:student|developer|engineer|designer|founder|coder)\s+(?:hu|hoon))\b/i,
    /\b(?:always\s+reply\s+in|hamesha\s+(?:hinglish|hindi|english|short|detail)|prefer\s+(?:replies\s+in|hinglish|hindi|english|concise|bullet|typescript|python|kotlin|react|next|flutter|dark\s+mode|light\s+mode)|call\s+me\s+[a-z0-9_\-]+|mujhe\s+[a-z0-9_\-]+\s+(?:bulao|bolna|kahna))\b/i,
    /\b(?:mera\s+goal\s+hai|my\s+goal\s+is|i\s+want\s+to\s+(?:learn|build|become)|(?:main|mai)\s+.{2,40}\s+(?:seekh|bna|bana|kar)\s+raha|i\s+(?:love|like|enjoy|hate|dislike)\s+(?:coding|building|playing|watching|eating|listening|reading|cricket|football|anime|music|gaming|design))\b/i
  ];
  const out = [];
  const seen = new Set();
  for (const c of clauses) {
    if (/[?？]\s*$/.test(c)) continue;
    if (patterns.some((re) => re.test(c))) {
      const cleaned = c.replace(/^(?:actually|btw|by the way|waise|aur|also|so|haan|sun|bro|bhai)[,\s]+/i, "").replace(/[.!]+$/, "").trim();
      const k = cleaned.toLowerCase();
      if (cleaned.length >= 5 && !seen.has(k)) {
        seen.add(k);
        out.push({ fact: cleaned, source: "auto" });
      }
    }
    if (out.length >= 4) break;
  }
  return out;
}

const CORE_SLOTS = new Set([
  "profile:name", "profile:nickname", "profile:city", "profile:role",
  "profile:workplace", "profile:education", "profile:birthday",
  "pref:reply_language", "pref:coding_lang"
]);

/** Bilingual Hinglish <-> English expansion so Hindi/Hinglish queries match English facts & vice versa. */
const BILINGUAL_SYNONYMS = [
  ["naam", "name", "nickname", "call"],
  ["papa", "pitaji", "father", "dad"],
  ["mummy", "mataji", "mother", "mom"],
  ["bhai", "brother", "behen", "didi", "sister"],
  ["dost", "friend", "friends"],
  ["shehar", "gaon", "city", "live", "lives", "living", "rehta", "rehti", "from", "location"],
  ["kaam", "job", "work", "company", "role", "startup", "office"],
  ["padhai", "college", "school", "university", "study", "student", "exam", "course"],
  ["bday", "birthday", "janamdin", "born", "age", "umar"],
  ["pasand", "favorite", "favourite", "like", "love", "hobby", "prefer"],
  ["project", "app", "website", "build", "building", "banaya", "bana", "repo", "github", "nexus"],
  ["language", "bhasha", "hinglish", "hindi", "english", "reply", "tone"],
  ["goal", "target", "dream", "sapna", "plan", "seekhna", "learn"]
];

function expandBilingualQuery(q) {
  const low = String(q || "").toLowerCase();
  if (!low) return "";
  const extra = new Set();
  for (const group of BILINGUAL_SYNONYMS) {
    if (group.some((w) => low.includes(w))) {
      for (const w of group) extra.add(w);
    }
  }
  return extra.size ? `${low} ${Array.from(extra).join(" ")}` : low;
}

/** God-Level Hybrid ranking: pinned + core + relations + bilingual lexical + Vectorize + guaranteed recall floor. */
export function rankMemoriesForQuery(rawMemories, settings, query = "", vectorHits = [], cap = 28) {
  if (settings && settings.enabled === false) return [];
  const arr = Array.isArray(rawMemories) ? rawMemories : [];
  const active = arr.filter((m) => m && !m.paused && (m.fact || typeof m === "string"))
    .map((m) => (typeof m === "string" ? { fact: m, category: "fact", pinned: false } : m));
  if (!active.length) return [];

  const vecById = new Map();
  const vecTexts = [];
  for (const vh of Array.isArray(vectorHits) ? vectorHits : []) {
    const mid = vh?.metadata?.memoryId;
    const sc = Number(vh?.score) || 0.7;
    if (mid) vecById.set(String(mid), Math.max(vecById.get(String(mid)) || 0, sc));
    if (vh?.metadata?.text) vecTexts.push({ text: String(vh.metadata.text).toLowerCase(), score: sc });
  }

  const q = String(query || "").trim();
  const qExpanded = q ? expandBilingualQuery(q) : "";
  const isMemoryMetaQuery = /\b(remember|yaad|about me|mere baare|know about|kya pata|memory|profile|who am i|main kaun)\b/i.test(q);
  const nowMs = Date.now();

  const scored = active.map((m, idx) => {
    const factStr = String(m.fact || "");
    const slot = m.slotKey || extractMemorySlot(factStr);
    const isCore = Boolean(
      slot && (CORE_SLOTS.has(slot) || slot.startsWith("relation:") || slot.startsWith("profile:") || slot.startsWith("pref:"))
    );
    let score = 0;
    let vectorScore = 0;
    let lexical = 0;
    if (m.pinned) score += 4.0;
    if (isCore) score += 1.6;
    if (m.category === "profile" || m.category === "preference" || m.category === "project") score += 0.55;
    if (m.id && vecById.has(String(m.id))) {
      vectorScore = vecById.get(String(m.id));
      score += 2.8 * vectorScore;
    } else if (vecTexts.length) {
      const fLow = factStr.toLowerCase().slice(0, 60);
      const hit = vecTexts.find((vt) => vt.text.includes(fLow) || fLow.includes(vt.text.slice(0, 40)));
      if (hit) {
        vectorScore = hit.score;
        score += 2.2 * hit.score;
      }
    }
    if (qExpanded) {
      lexical = Math.max(
        lexicalScore(q, `${factStr} ${m.category || ""}`),
        lexicalScore(qExpanded, `${factStr} ${m.category || ""}`)
      );
      if (lexical > 0) score += Math.min(lexical * 1.15, 3.5);
    }
    const ts = Date.parse(m.updatedAt || m.savedAt || "") || 0;
    if (ts > 0) {
      const ageDays = Math.max(0, (nowMs - ts) / 86400000);
      score += Math.max(0, 0.75 * (1 - ageDays / 90));
    }
    if (m.source === "explicit") score += 0.5;
    return { m, score, idx, vectorScore, lexical, isCore };
  });

  scored.sort((a, b) => (b.m.pinned ? 1 : 0) - (a.m.pinned ? 1 : 0) || b.score - a.score || b.idx - a.idx);

  // Return all active memories when there is no query or the user explicitly asks about their stored memory/profile.
  if (!q || isMemoryMetaQuery) {
    return scored.slice(0, cap).map((s) => s.m);
  }

  // For ordinary queries, inject only pinned facts, semantic vector hits, or lexical matches so unrelated facts never pollute answers.
  const picked = [];
  const seen = new Set();
  for (const item of scored) {
    if (item.m.pinned || item.vectorScore >= 0.30 || item.lexical >= 0.16) {
      const key = item.m.id || item.m.fact;
      if (!seen.has(key)) {
        seen.add(key);
        picked.push(item.m);
      }
    }
    if (picked.length >= cap) break;
  }
  return picked.slice(0, cap);
}

/** Generic chat context may recall durable user facts, never prior chat transcripts. */
export function selectExplicitMemoryVectorHits(matches, userId, minScore = 0.38) {
  if (!userId || userId === "anonymous" || !Array.isArray(matches)) return [];
  return matches.filter((match) => {
    const metadata = match?.metadata;
    const score = Number(match?.score);
    return metadata?.userId === userId
      && metadata?.kind === "memory"
      && metadata?.type === "explicit_memory"
      && typeof metadata?.text === "string"
      && metadata.text.trim().length > 0
      && Number.isFinite(score)
      && score >= minScore;
  });
}

/** Non-blocking background LLM micro-extractor (runs inside ctx.waitUntil). */
export async function extractFactsWithLLMBackground(env, userId, userMessage, assistantReply, deps, opts = {}) {
  try {
    if (!env?.KV || !userId || userId === "anonymous" || !deps?.runLLM) return { saved: 0 };
    const msg = String(userMessage || "").trim();
    if (msg.length < 10 || msg.length > 1800) return { saved: 0 };
    // Skip code dumps, pure math, questions without personal info
    if (/```/.test(msg)) return { saved: 0 };
    if (/[?？]\s*$/.test(msg) && !/\b(i |my |mera|meri|mere|main |mai |i'm |actually |moved |yaad )\b/i.test(msg)) return { saved: 0 };
    if (!/\b(i |i'm|i've|my |me |mine|main |mai |mera|meri|mere|mujhe|hum|hamara|actually|prefer|always|never|live|moved|shifted|work|study|build|building|project|app|repo|goal|exam|college|school|company|role|founder|developer|designer|student|name|naam|nickname|father|mother|papa|mummy|bhai|sister|friend|dost|birthday|bday|favourite|favorite|pasand|hobby|phone|laptop|termux|android|github|yaad|remember|call me)\b/i.test(msg)) {
      return { saved: 0 };
    }
    const settings = await getMemorySettings(env, userId);
    if (!settings.enabled || !settings.autoSave) return { saved: 0, skipped: "disabled" };
    const existing = (await env.KV.get(memKey(userId), { type: "json" }).catch(() => [])) || [];
    const prompt = `Extract ONLY durable, non-sensitive personal facts/preferences/projects/goals explicitly stated by the user in this message.
Skip one-off questions, trivia, greetings, temporary moods, and NEVER extract passwords, API keys, OTPs, card numbers, PAN/IDs, or medical/political/religious claims.
Existing memories (avoid duplicating unless the user is updating/correcting one):
${existing.slice(-20).map((m) => "- " + m.fact).join("\n") || "(none)"}

User message: "${msg.slice(0, 800)}"
Return ONLY valid JSON: {"facts":[{"fact":"short third-person or first-person durable fact","category":"profile|preference|project|goal|fact"}]}
Return {"facts":[]} if nothing durable was stated. Max 4 facts.`;
    const out = await deps.runLLM(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "speed" });
    const parsed = safeParseJson(out?.response, { facts: [] }) || {};
    const cands = Array.isArray(parsed.facts) ? parsed.facts.slice(0, 4) : [];
    if (!cands.length) return { saved: 0 };

    return await withMemoryWriteLock(userId, async () => {
      const currentSettings = await getMemorySettings(env, userId);
      if (!currentSettings.enabled || !currentSettings.autoSave) return { saved: 0, skipped: "disabled" };
      let list = (await env.KV.get(memKey(userId), { type: "json" }).catch(() => [])) || [];
      let saved = 0;
      const maxMem = Number(opts.maxMem) || 200;
      for (const c of cands) {
        const fact = sanitizeText(c?.fact || c, 320);
        if (!fact || fact.length < 6) continue;
        const guard = checkSensitiveMemory(fact, currentSettings);
        if (guard.blocked) continue;
        const merged = mergeOrUpdateMemory(list, {
          fact,
          category: sanitizeText(c?.category || inferMemoryCategory(fact), 32),
          source: "auto"
        }, maxMem);
        if (!merged.deduplicated || merged.updated) {
          list = merged.list;
          saved++;
        }
      }
      if (saved > 0) await env.KV.put(memKey(userId), JSON.stringify(list));
      return { saved };
    });
  } catch {
    return { saved: 0 };
  }
}

export async function handleMemorySettingsGet(env, auth) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const settings = await getMemorySettings(env, auth.userId);
  return jsonRes({ success: true, action: "memory_settings_get", settings, schemaVersion: 2 });
}

export async function handleMemorySettingsUpdate(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  return await withMemoryWriteLock(auth.userId, async () => {
    const prev = await getMemorySettings(env, auth.userId);
    const next = {
      enabled: body.enabled !== undefined ? !!body.enabled : prev.enabled,
      autoSave: body.autoSave !== undefined ? !!body.autoSave : prev.autoSave,
      dreamingEnabled: body.dreamingEnabled !== undefined ? !!body.dreamingEnabled : prev.dreamingEnabled,
      dreamingMode: ["auto", "review"].includes(String(body.dreamingMode || prev.dreamingMode)) ? String(body.dreamingMode || prev.dreamingMode) : prev.dreamingMode,
      dreamIntervalHours: Math.min(Math.max(Number(body.dreamIntervalHours ?? prev.dreamIntervalHours ?? 12), 1), 168),
      allowSensitive: body.allowSensitive !== undefined ? !!body.allowSensitive : prev.allowSensitive,
      blockedCategories: Array.isArray(body.blockedCategories)
        ? body.blockedCategories.slice(0, 12).map((c) => sanitizeText(c, 32))
        : prev.blockedCategories,
      updatedAt: nowIso()
    };
    await env.KV.put(memSettingsKey(auth.userId), JSON.stringify(next));
    return jsonRes({ success: true, action: "memory_settings_update", settings: next, schemaVersion: 2 });
  });
}

export async function handleMemoryUpdate(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.memoryId || body.id || "").trim();
  if (!id) return errRes("MEMORY_ID_REQUIRED", "memoryId is required", 400);
  return await withMemoryWriteLock(auth.userId, async () => {
    const settings = await getMemorySettings(env, auth.userId);
    const list = (await env.KV.get(memKey(auth.userId), { type: "json" }).catch(() => [])) || [];
    const idx = list.findIndex((m) => m && m.id === id);
    if (idx < 0) return errRes("MEMORY_NOT_FOUND", "Memory not found", 404);

    const updated = { ...list[idx] };
    if (body.fact !== undefined) {
      const newFact = sanitizeText(body.fact, 500);
      if (!newFact) return errRes("FACT_REQUIRED", "fact cannot be empty", 400);
      const guard = checkSensitiveMemory(newFact, settings);
      if (guard.blocked) return errRes("SENSITIVE_MEMORY_BLOCKED", guard.reason, 422, { category: guard.category, hardBlock: guard.hardBlock });
      if (newFact !== updated.fact) updated.previousFact = updated.fact;
      updated.fact = newFact;
      updated.slotKey = extractMemorySlot(newFact);
      if (body.category === undefined) updated.category = inferMemoryCategory(newFact);
    }
    if (body.category !== undefined) updated.category = sanitizeText(body.category, 32);
    if (body.pinned !== undefined) updated.pinned = !!body.pinned;
    if (body.paused !== undefined) updated.paused = !!body.paused;
    updated.updatedAt = nowIso();
    list[idx] = updated;
    await env.KV.put(memKey(auth.userId), JSON.stringify(list));
    return jsonRes({ success: true, action: "memory_update", memory: updated, schemaVersion: 2 });
  });
}

export async function handleMemoryPin(env, auth, body) {
  return await handleMemoryUpdate(env, auth, { memoryId: body.memoryId || body.id, pinned: body.pinned !== undefined ? !!body.pinned : true });
}

export async function handleMemoryPause(env, auth, body) {
  return await handleMemoryUpdate(env, auth, { memoryId: body.memoryId || body.id, paused: body.paused !== undefined ? !!body.paused : true });
}

export async function handleMemorySearch(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const query = sanitizeText(body.query || body.q || "", 200);
  const category = body.category ? String(body.category).toLowerCase() : null;
  const list = (await env.KV.get(memKey(auth.userId), { type: "json" }).catch(() => [])) || [];
  let matches = list.filter((m) => m && (!category || String(m.category || "fact").toLowerCase() === category));
  if (query) {
    matches = matches
      .map((m) => ({ ...m, score: lexicalScore(query, `${m.fact} ${m.category || ""}`) }))
      .filter((m) => m.score > 0)
      .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.score - a.score);
  }
  return jsonRes({ success: true, action: "memory_search", query, memories: matches, total: matches.length, schemaVersion: 2 });
}

export async function handleMemoryClear(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  if (body.confirm !== true) return errRes("CONFIRM_REQUIRED", "Pass confirm: true to clear memories", 400);
  return await withMemoryWriteLock(auth.userId, async () => {
    const keepPinned = body.keepPinned === true;
    const list = (await env.KV.get(memKey(auth.userId), { type: "json" }).catch(() => [])) || [];
    const next = keepPinned ? list.filter((m) => m && m.pinned) : [];
    await env.KV.put(memKey(auth.userId), JSON.stringify(next));
    return jsonRes({ success: true, action: "memory_clear", removed: list.length - next.length, remaining: next.length, schemaVersion: 2 });
  });
}

export async function handleMemoryExport(env, auth) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const memories = (await env.KV.get(memKey(auth.userId), { type: "json" }).catch(() => [])) || [];
  const settings = await getMemorySettings(env, auth.userId);
  return jsonRes({ success: true, action: "memory_export", exportedAt: nowIso(), settings, memories, total: memories.length, schemaVersion: 2 });
}

/** Returns prompt-injectable active memories (honors enabled=false, paused=true, pinned-first). */
export function selectActiveMemories(rawMemories, settings, cap = 50) {
  if (settings && settings.enabled === false) return [];
  const arr = Array.isArray(rawMemories) ? rawMemories : [];
  const active = arr.filter((m) => m && !m.paused && (m.fact || typeof m === "string"));
  const pinned = active.filter((m) => !!m.pinned);
  const rest = active.filter((m) => !m.pinned);
  return [...pinned, ...rest].slice(0, cap);
}

// ═══════════════════════════════════════════════════════════════════════════
// #7 DREAMING — BACKGROUND SELF-IMPROVING MEMORY ENGINE
// ═══════════════════════════════════════════════════════════════════════════

const DREAM_USERS_IDX = "dream:users_index";
function dreamReportsKey(userId) { return `dream_reports:${userId}`; }
function dreamPendingKey(userId) { return `dream_pending:${userId}`; }

export async function registerUserForDreaming(env, userId) {
  if (!userId || userId === "anonymous" || !env?.KV) return;
  try {
    await upsertIndex(env.KV, DREAM_USERS_IDX, { id: userId, lastActiveAt: Date.now() }, "id", 200);
  } catch {}
}

export async function executeDreamCycle(env, userId, deps, opts = {}) {
  const settings = await getMemorySettings(env, userId);
  if (!opts.force && (!settings.enabled || !settings.dreamingEnabled)) {
    return { skipped: true, reason: "dreaming_disabled" };
  }

  // Gather recent conversation snippets from KV index (0 KV.list())
  const convIds = await readIndex(env.KV, `conv_index:${userId}`);
  const historyIdx = await readIndex(env.KV, `history_idx:${userId}`);
  const snippets = [];

  for (const id of convIds.slice(0, 6)) {
    const conv = await env.KV.get(`conv_data:${userId}:${id}`, { type: "json" }).catch(() => null);
    if (!conv || !Array.isArray(conv.messages)) continue;
    const sample = conv.messages.slice(-10).map((m) => `${m.role || "user"}: ${String(m.content || "").slice(0, 260)}`).join("\n");
    if (sample) snippets.push(`### Chat: ${conv.title || id}\n${sample}`);
  }
  if (!snippets.length && historyIdx.length) {
    for (const h of historyIdx.slice(0, 12)) {
      if (h && (h.user || h.u)) snippets.push(`User: ${String(h.user || h.u).slice(0, 220)}\nAssistant: ${String(h.assistant || h.a || "").slice(0, 200)}`);
    }
  }

  const memorySnapshotAt = Date.now();
  const existing = (await env.KV.get(memKey(userId), { type: "json" }).catch(() => [])) || [];
  if (!snippets.length && existing.length < 2) {
    return { skipped: true, reason: "not_enough_activity" };
  }

  const prompt = `You are a careful Memory Consolidation ("Dreaming") engine.
Review the user's recent chats and existing memories. Extract ONLY durable, helpful facts/preferences/patterns — never one-off trivia, never passwords/OTPs/API keys/card numbers, never sensitive medical/political/religious claims unless explicitly instructed.

Existing memories:
${existing.slice(-30).map((m) => `- [${m.pinned ? "PINNED" : "normal"}] ${m.fact}`).join("\n") || "(none)"}

Recent activity:
${snippets.join("\n\n").slice(0, 8000) || "(none)"}

Return ONLY valid JSON:
{
  "newMemories": [{"fact":"concise durable fact","category":"preference|profile|project|goal|fact","confidence":0.85}],
  "patterns": ["observed recurring behavior or workflow"],
  "optimizations": ["concrete suggestion to make repeat work faster/better for this user"]
}
Max 5 newMemories, 4 patterns, 4 optimizations. Skip duplicates of existing memories.`;

  const aiOut = await deps.runLLM(prompt, [{ role: "user", content: prompt }], { webSearch: false, priority: "quality" });
  const parsed = safeParseJson(aiOut?.response, { newMemories: [], patterns: [], optimizations: [] }) || {};
  const rawNew = Array.isArray(parsed.newMemories) ? parsed.newMemories.slice(0, 6) : [];
  const patterns = Array.isArray(parsed.patterns) ? parsed.patterns.slice(0, 5).map((p) => sanitizeText(p, 220)) : [];
  const optimizations = Array.isArray(parsed.optimizations) ? parsed.optimizations.slice(0, 5).map((o) => sanitizeText(o, 220)) : [];

  // Deduplicate existing unpinned memories & resolve same-slot contradictions
  let working = [];
  let mergedCount = 0;
  for (const m of existing) {
    if (!m || !m.fact) continue;
    const slotKey = m.slotKey || extractMemorySlot(m.fact);
    if (m.pinned) { working.push({ ...m, slotKey: slotKey || null }); continue; }
    const dup = working.find((w) => !w.pinned && ((slotKey && (w.slotKey || extractMemorySlot(w.fact)) === slotKey) || jaccardScore(w.fact, m.fact) >= 0.82));
    if (dup) {
      mergedCount++;
      // Keep the newer fact if same slot
      if (slotKey && (dup.slotKey || extractMemorySlot(dup.fact)) === slotKey) {
        const res = mergeOrUpdateMemory(working, { ...m, slotKey }, 200);
        working = res.list;
      }
      continue;
    }
    working.push({ ...m, slotKey: slotKey || null });
  }

  const mode = opts.mode || settings.dreamingMode || "auto";
  const added = [];
  const updatedList = [];
  const pending = [];
  const blocked = [];

  for (const cand of rawNew) {
    const fact = sanitizeText(cand?.fact || cand, 360);
    if (!fact || fact.length < 6) continue;
    const guard = checkSensitiveMemory(fact, settings);
    if (guard.blocked) { blocked.push({ fact: "[redacted]", category: guard.category, reason: guard.reason }); continue; }
    const slotKey = extractMemorySlot(fact);
    const hasSameSlot = !!slotKey && working.some((w) => (w.slotKey || extractMemorySlot(w.fact)) === slotKey);
    const dup = !hasSameSlot && [...working, ...added].some((w) => jaccardScore(w.fact, fact) >= 0.72);
    if (dup) { mergedCount++; continue; }
    const entry = {
      id: uid("drm"),
      fact,
      slotKey: slotKey || null,
      category: sanitizeText(cand?.category || inferMemoryCategory(fact), 32),
      confidence: Math.min(Math.max(Number(cand?.confidence) || 0.75, 0.1), 1),
      source: "dreaming",
      pinned: false,
      paused: false,
      savedAt: nowIso(),
      updatedAt: nowIso()
    };
    if (mode === "review") {
      pending.push(entry);
    } else {
      const merged = mergeOrUpdateMemory(working, entry, 200);
      working = merged.list;
      if (merged.updated) updatedList.push(merged.memory);
      else if (!merged.deduplicated) added.push(merged.memory);
      else mergedCount++;
    }
  }

  if (mode !== "review" && (added.length || updatedList.length || mergedCount > 0)) {
    await withMemoryWriteLock(userId, async () => {
      const latest = (await env.KV.get(memKey(userId), { type: "json" }).catch(() => [])) || [];
      let next = Array.isArray(latest) ? latest : [];
      for (const proposal of [...updatedList, ...added]) {
        const slotKey = proposal.slotKey || extractMemorySlot(proposal.fact);
        const currentSlot = slotKey ? next.find((m) => (m?.slotKey || extractMemorySlot(m?.fact)) === slotKey) : null;
        const currentUpdatedAt = Date.parse(currentSlot?.updatedAt || currentSlot?.savedAt || "") || 0;
        if (currentSlot && currentUpdatedAt > memorySnapshotAt) continue;
        next = mergeOrUpdateMemory(next, proposal, 200).list;
      }
      await env.KV.put(memKey(userId), JSON.stringify(next.slice(-200)));
    });
  } else if (mode === "review" && pending.length) {
    await withMemoryWriteLock(userId, async () => {
      const prevPend = await readIndex(env.KV, dreamPendingKey(userId));
      await env.KV.put(dreamPendingKey(userId), JSON.stringify([...pending, ...prevPend].slice(0, 30)));
    });
  }

  const report = {
    id: uid("dr"),
    userId,
    mode,
    addedCount: added.length,
    updatedCount: updatedList.length,
    pendingCount: pending.length,
    mergedCount,
    blockedCount: blocked.length,
    addedMemories: added.map((m) => ({ id: m.id, fact: m.fact, category: m.category })),
    updatedMemories: updatedList.map((m) => ({ id: m.id, fact: m.fact, previousFact: m.previousFact || null, category: m.category })),
    pendingMemories: pending.map((m) => ({ id: m.id, fact: m.fact, category: m.category })),
    patterns,
    optimizations,
    model: aiOut?.model || "auto",
    createdAt: nowIso()
  };

  await upsertIndex(env.KV, dreamReportsKey(userId), report, "id", 14);
  await env.KV.put(`dream_last:${userId}`, String(Date.now()));
  if (added.length || updatedList.length || pending.length || optimizations.length) {
    await env.KV.put(`pending_notification:${userId}`, `Dreaming complete: +${added.length} learned, ${updatedList.length} updated, ${pending.length} pending review, ${mergedCount} merged.`);
  }
  return { skipped: false, report };
}

export async function handleDreamRun(env, auth, body, deps) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const out = await executeDreamCycle(env, auth.userId, deps, { force: true, mode: body.mode });
  return jsonRes({ success: true, action: "dream_run", ...out, schemaVersion: 2 });
}

export async function handleDreamStatus(env, auth) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const settings = await getMemorySettings(env, auth.userId);
  const lastRun = Number(await env.KV.get(`dream_last:${auth.userId}`).catch(() => 0)) || null;
  const pending = await readIndex(env.KV, dreamPendingKey(auth.userId));
  const reports = await readIndex(env.KV, dreamReportsKey(auth.userId));
  return jsonRes({
    success: true, action: "dream_status",
    enabled: settings.enabled && settings.dreamingEnabled,
    mode: settings.dreamingMode,
    intervalHours: settings.dreamIntervalHours,
    lastRunAt: lastRun ? new Date(lastRun).toISOString() : null,
    pendingCount: pending.length,
    pending,
    latestReport: reports[0] || null,
    schemaVersion: 2
  });
}

export async function handleDreamReports(env, auth) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const reports = await readIndex(env.KV, dreamReportsKey(auth.userId));
  return jsonRes({ success: true, action: "dream_reports", reports, total: reports.length, schemaVersion: 2 });
}

export async function handleDreamReview(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = String(body.candidateId || body.id || "").trim();
  const decision = String(body.decision || "").toLowerCase();
  if (!id || !["approve", "dismiss"].includes(decision)) {
    return errRes("INVALID_REVIEW", "candidateId and decision ('approve'|'dismiss') required", 400);
  }
  return await withMemoryWriteLock(auth.userId, async () => {
    const pending = await readIndex(env.KV, dreamPendingKey(auth.userId));
    const item = pending.find((p) => p && p.id === id);
    if (!item) return errRes("CANDIDATE_NOT_FOUND", "Pending dreamed memory not found", 404);
    const nextPending = pending.filter((p) => p && p.id !== id);
    await env.KV.put(dreamPendingKey(auth.userId), JSON.stringify(nextPending));

    if (decision === "approve") {
      const existing = (await env.KV.get(memKey(auth.userId), { type: "json" }).catch(() => [])) || [];
      const merged = mergeOrUpdateMemory(existing, { ...item, source: "dreaming" }, 200);
      await env.KV.put(memKey(auth.userId), JSON.stringify(merged.list));
    }
    return jsonRes({ success: true, action: "dream_review", decision, id, remainingPending: nextPending.length, schemaVersion: 2 });
  });
}

export async function runDueDreaming(env, deps) {
  try {
    const users = await readIndex(env.KV, DREAM_USERS_IDX);
    if (!users.length) return { ran: 0 };
    const now = Date.now();
    let ran = 0;
    for (const u of users) {
      if (ran >= 1) break;
      if (!u || !u.id) continue;
      const settings = await getMemorySettings(env, u.id);
      if (!settings.enabled || !settings.dreamingEnabled) continue;
      const last = Number(await env.KV.get(`dream_last:${u.id}`).catch(() => 0)) || 0;
      const intervalMs = Math.max(Number(settings.dreamIntervalHours || 12), 1) * 3600000;
      if (last && now - last < intervalMs) continue;
      const res = await executeDreamCycle(env, u.id, deps, { force: false });
      if (!res.skipped) ran++;
    }
    return { ran };
  } catch {
    return { ran: 0 };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// #10 SKILLS 2.0 — VERSIONED REUSABLE SKILLS + DIFF & ROLLBACK
// ═══════════════════════════════════════════════════════════════════════════

function skillKey(userId, id) { return `skill:${userId}:${id}`; }
function skillsIdxKey(userId) { return `skills:${userId}`; }
function skillHistKey(userId, id) { return `skill_hist:${userId}:${id}`; }

export async function saveSkillV2(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const name = sanitizeText(body.name || "", 80);
  const instructions = sanitizeText(body.instructions || body.prompt || body.content || "", 12000);
  if (!name || !instructions) return errRes("SKILL_REQUIRED", "name and instructions are required", 400);

  const id = slugify(body.id || body.skillId || name, 48);
  const existing = await env.KV.get(skillKey(auth.userId, id), { type: "json" }).catch(() => null);
  const version = existing ? (Number(existing.version) || 1) + 1 : 1;
  const now = nowIso();
  const slashCommand = slugify(String(body.slashCommand || existing?.slashCommand || id).replace(/^\//, ""), 28);

  const skill = {
    id,
    name,
    description: sanitizeText(body.description !== undefined ? body.description : (existing?.description || ""), 400),
    instructions,
    triggers: Array.isArray(body.triggers)
      ? body.triggers.slice(0, 12).map((t) => sanitizeText(t, 40)).filter(Boolean)
      : (existing?.triggers || []),
    steps: Array.isArray(body.steps)
      ? body.steps.slice(0, 12).map((s) => sanitizeText(typeof s === "string" ? s : s?.title || s?.step || "", 200)).filter(Boolean)
      : (existing?.steps || []),
    toolScope: Array.isArray(body.toolScope)
      ? body.toolScope.slice(0, 16).map((t) => sanitizeText(t, 40)).filter(Boolean)
      : (existing?.toolScope || []),
    outputSchema: body.outputSchema !== undefined ? sanitizeText(body.outputSchema, 1000) : (existing?.outputSchema || ""),
    tags: Array.isArray(body.tags) ? body.tags.slice(0, 10).map((t) => sanitizeText(t, 24)).filter(Boolean) : (existing?.tags || []),
    category: sanitizeText(body.category || existing?.category || "", 32),
    slashCommand,
    enabled: body.enabled !== undefined ? !!body.enabled : (existing ? existing.enabled !== false : true),
    version,
    editedBy: sanitizeText(body.editedBy || "user", 32),
    usageCount: Number(existing?.usageCount || 0),
    lastUsedAt: existing?.lastUsedAt || null,
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };

  const diff = existing
    ? computeLineDiff(existing.instructions || "", skill.instructions || "")
    : { diff: "", additions: skill.instructions.split("\n").length, deletions: 0, summary: "initial version" };

  const hist = await readIndex(env.KV, skillHistKey(auth.userId, id));
  await env.KV.put(skillHistKey(auth.userId, id), JSON.stringify([
    {
      version, editedBy: skill.editedBy, diffSummary: diff.summary, diff: diff.diff,
      snapshot: { name: skill.name, description: skill.description, instructions: skill.instructions, triggers: skill.triggers, steps: skill.steps, toolScope: skill.toolScope, outputSchema: skill.outputSchema, slashCommand: skill.slashCommand },
      savedAt: now
    },
    ...hist
  ].slice(0, 15)));

  await env.KV.put(skillKey(auth.userId, id), JSON.stringify(skill));
  await upsertIndex(env.KV, skillsIdxKey(auth.userId), {
    id, name: skill.name, description: skill.description, slashCommand, version, enabled: skill.enabled, tags: skill.tags, category: skill.category || "", updatedAt: now
  }, "id", 150);

  return jsonRes({ success: true, skill, diff, schemaVersion: 2 });
}

export async function handleSkillHistory(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = slugify(body.id || body.skillId || body.name, 48);
  const skill = await env.KV.get(skillKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (!skill) return errRes("SKILL_NOT_FOUND", "No skill with that id", 404);
  const hist = await readIndex(env.KV, skillHistKey(auth.userId, id));
  return jsonRes({
    success: true, action: "skill_history", skillId: id, currentVersion: skill.version || 1,
    history: hist.map(({ snapshot, ...h }) => h), schemaVersion: 2
  });
}

export async function handleSkillDiff(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = slugify(body.id || body.skillId || body.name, 48);
  const fromV = Number(body.fromVersion);
  const toV = Number(body.toVersion);
  const hist = await readIndex(env.KV, skillHistKey(auth.userId, id));
  const a = hist.find((h) => Number(h.version) === fromV);
  const b = hist.find((h) => Number(h.version) === toV);
  if (!a || !b) return errRes("VERSION_NOT_FOUND", "Requested versions not found in history", 404);
  const diff = computeLineDiff(a.snapshot?.instructions || "", b.snapshot?.instructions || "");
  return jsonRes({ success: true, action: "skill_diff", skillId: id, fromVersion: fromV, toVersion: toV, diff, schemaVersion: 2 });
}

export async function handleSkillRollback(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = slugify(body.id || body.skillId || body.name, 48);
  const targetV = Number(body.version);
  const hist = await readIndex(env.KV, skillHistKey(auth.userId, id));
  const snap = hist.find((h) => Number(h.version) === targetV)?.snapshot;
  if (!snap) return errRes("VERSION_NOT_FOUND", `Version ${targetV} not found`, 404);
  return await saveSkillV2(env, auth, { id, ...snap, editedBy: `rollback:v${targetV}` });
}

export async function handleSkillExport(env, auth, body) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const id = slugify(body.id || body.skillId || body.name, 48);
  const skill = await env.KV.get(skillKey(auth.userId, id), { type: "json" }).catch(() => null);
  if (!skill) return errRes("SKILL_NOT_FOUND", "No skill with that id", 404);
  return jsonRes({
    success: true, action: "skill_export",
    bundle: {
      format: "nexus-skill-v2",
      name: skill.name, description: skill.description, instructions: skill.instructions,
      triggers: skill.triggers || [], steps: skill.steps || [], toolScope: skill.toolScope || [],
      outputSchema: skill.outputSchema || "", tags: skill.tags || [], slashCommand: skill.slashCommand || id
    },
    schemaVersion: 2
  });
}

export async function handleSkillImport(env, auth, body) {
  const b = body.bundle && typeof body.bundle === "object" ? body.bundle : body;
  return await saveSkillV2(env, auth, { ...b, editedBy: "import" });
}

export async function matchUserSkillV2(env, userId, message, explicitSkillId = null) {
  const index = await readIndex(env.KV, skillsIdxKey(userId));
  const msg = String(message || "").trim();
  if (!index.length && !explicitSkillId) return null;

  let chosen = null;
  let stripped = msg;
  if (explicitSkillId) {
    chosen = await env.KV.get(skillKey(userId, slugify(explicitSkillId, 48)), { type: "json" }).catch(() => null);
  } else {
    const slashMatch = msg.match(/^\/([a-z0-9_-]{2,28})\b\s*([\s\S]*)$/i);
    if (slashMatch) {
      const cmd = slugify(slashMatch[1], 28);
      const hitMeta = index.find((s) => s && (slugify(s.slashCommand || s.id, 28) === cmd || slugify(s.id, 28) === cmd));
      if (hitMeta) {
        chosen = await env.KV.get(skillKey(userId, hitMeta.id), { type: "json" }).catch(() => null);
        stripped = slashMatch[2].trim() || msg;
      }
    }
    if (!chosen) {
      const lower = msg.toLowerCase();
      for (const item of index) {
        if (!item || item.enabled === false) continue;
        const full = await env.KV.get(skillKey(userId, item.id), { type: "json" }).catch(() => null);
        if (!full || full.enabled === false) continue;
        if ((full.triggers || []).some((t) => t && lower.includes(String(t).toLowerCase()))) {
          chosen = full;
          break;
        }
      }
    }
  }
  if (!chosen || chosen.enabled === false) return null;
  // Best-effort usage bump
  try {
    chosen.usageCount = Number(chosen.usageCount || 0) + 1;
    chosen.lastUsedAt = nowIso();
    await env.KV.put(skillKey(userId, chosen.id), JSON.stringify(chosen));
  } catch {}

  const stepsBlock = Array.isArray(chosen.steps) && chosen.steps.length
    ? `\nSteps:\n${chosen.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}`
    : "";
  const schemaBlock = chosen.outputSchema ? `\nExpected output format:\n${chosen.outputSchema}` : "";
  return {
    skill: { id: chosen.id, name: chosen.name, version: chosen.version || 1, slashCommand: chosen.slashCommand || chosen.id },
    prompt: `[Skill ${chosen.name} v${chosen.version || 1}]\nFollow these rules for this turn. Do not announce the skill.\n${chosen.instructions}${stepsBlock}${schemaBlock}\n\nUser:\n${stripped}`
  };
}

// ═══════════════════════════════════════════════════════════════════════════

// ── NEXUS Built-in 100-Skill Catalog & Chat-Based Skill Installer ──────────
export const NEXUS_SKILL_CATALOG = [
  ["Code Review", "Review diffs for correctness, security, performance, and maintainability.", "code-review", "code"],
  ["Test Generation", "Generate focused tests that cover behavior and edge cases.", "test-generation", "code"],
  ["Debugging", "Diagnose failures systematically with reproducible evidence.", "debugging", "code"],
  ["Refactoring", "Improve code structure without changing behavior.", "refactoring", "code"],
  ["API Design", "Design clear, stable, secure REST and RPC APIs.", "api-design", "code"],
  ["Release Notes", "Turn changes into concise release documentation.", "release-notes", "code"],
  ["Documentation", "Write accurate documentation with examples and constraints.", "documentation", "code"],
  ["Type Safety", "Improve static typing and eliminate unsafe casts.", "type-safety", "code"],
  ["Performance Audit", "Find bottlenecks and propose measurable optimizations.", "performance-audit", "code"],
  ["Security Review", "Audit for exploitable flaws and propose precise mitigations.", "security-review", "security"],
  ["Web Research", "Research a topic from authoritative sources and cite evidence.", "web-research", "research"],
  ["Source Verification", "Cross-check claims across independent sources.", "source-verification", "research"],
  ["Market Scan", "Analyze a market, competitors, trends, and risks.", "market-scan", "research"],
  ["Trend Analysis", "Separate signal from noise in recent developments.", "trend-analysis", "research"],
  ["Fact Checking", "Verify factual claims and distinguish confidence levels.", "fact-checking", "research"],
  ["News Briefing", "Create a concise daily briefing with source links.", "news-briefing", "research"],
  ["Citation Builder", "Produce consistent, accurate citations.", "citation-builder", "research"],
  ["Literature Review", "Synthesize sources into themes and open questions.", "literature-review", "research"],
  ["Competitive Intel", "Build a grounded competitor and positioning analysis.", "competitive-intel", "research"],
  ["Research Plan", "Plan an efficient research strategy and stop criteria.", "research-plan", "research"],
  ["Product Spec", "Write an implementation-ready product specification.", "product-spec", "product"],
  ["PRD Writer", "Create objectives, requirements, scope, and success metrics.", "prd-writer", "product"],
  ["User Stories", "Convert requirements into complete acceptance criteria.", "user-stories", "product"],
  ["Roadmap Planning", "Prioritize work with dependencies and measurable outcomes.", "roadmap-planning", "product"],
  ["Sprint Planning", "Turn a backlog into a balanced executable sprint.", "sprint-planning", "product"],
  ["Stakeholder Update", "Summarize progress, risks, decisions, and next steps.", "stakeholder-update", "product"],
  ["Decision Memo", "Present options, tradeoffs, and a recommendation.", "decision-memo", "product"],
  ["Project Retro", "Run a blameless review and identify durable improvements.", "project-retro", "product"],
  ["Risk Register", "Identify, score, own, and mitigate project risks.", "risk-register", "product"],
  ["Launch Checklist", "Create a complete launch readiness checklist.", "launch-checklist", "product"],
  ["SQL Analyst", "Inspect schemas and produce correct, efficient SQL.", "sql-analyst", "data"],
  ["Data Cleaning", "Profile, validate, and clean structured datasets.", "data-cleaning", "data"],
  ["Dashboard Builder", "Define metrics, visual hierarchy, and data validation.", "dashboard-builder", "data"],
  ["Experiment Analysis", "Analyze experiments with uncertainty and confounders.", "experiment-analysis", "data"],
  ["CSV Reporter", "Transform tabular data into an accurate report.", "csv-reporter", "data"],
  ["Schema Migration", "Plan safe migrations with rollback and verification.", "schema-migration", "data"],
  ["Query Optimization", "Diagnose slow queries and improve execution plans.", "query-optimization", "data"],
  ["Data Modeling", "Design normalized, scalable domain models.", "data-modeling", "data"],
  ["Metric Definition", "Define event, formula, segmentation, and edge cases.", "metric-definition", "data"],
  ["Anomaly Detection", "Identify anomalies and distinguish data issues.", "anomaly-detection", "data"],
  ["UI Copy", "Write concise, accessible interface copy.", "ui-copy", "design"],
  ["UX Critique", "Audit usability, clarity, accessibility, and hierarchy.", "ux-critique", "design"],
  ["Design Tokens", "Create consistent semantic design-token systems.", "design-tokens", "design"],
  ["Wireframe Review", "Review wireframes against goals and interaction states.", "wireframe-review", "design"],
  ["Accessibility Audit", "Identify WCAG issues with fixes and test steps.", "accessibility-audit", "design"],
  ["Component Spec", "Specify reusable component API and visual states.", "component-spec", "design"],
  ["Responsive Review", "Check layouts across breakpoints and input modes.", "responsive-review", "design"],
  ["Content Hierarchy", "Structure copy around user intent and scannability.", "content-hierarchy", "design"],
  ["Brand Voice", "Apply consistent brand tone while preserving clarity.", "brand-voice", "design"],
  ["User Interview", "Plan neutral interviews and synthesize themes.", "user-interview", "design"],
  ["Git Commit", "Write focused conventional commits from diffs.", "git-commit", "devops"],
  ["Changelog", "Produce a complete, user-readable changelog.", "changelog", "devops"],
  ["Code Explainer", "Explain unfamiliar code precisely and progressively.", "code-explainer", "code"],
  ["Architecture Review", "Evaluate boundaries, dependencies, failure modes, and scale.", "architecture-review", "devops"],
  ["Migration Planner", "Plan phased migrations with verification and rollback.", "migration-planner", "devops"],
  ["Incident Postmortem", "Write a blameless incident timeline and remediation plan.", "incident-postmortem", "devops"],
  ["Runbook", "Create operational procedures with ownership and recovery steps.", "runbook", "devops"],
  ["On-call Triage", "Triage alerts by impact, evidence, and urgency.", "on-call-triage", "devops"],
  ["Log Analysis", "Find patterns and root causes in structured logs.", "log-analysis", "devops"],
  ["Deploy Review", "Check release readiness and rollback conditions.", "deploy-review", "devops"],
  ["Email Drafter", "Draft clear, respectful, outcome-oriented email.", "email-drafter", "writing"],
  ["Meeting Notes", "Turn notes into decisions, owners, and action items.", "meeting-notes", "writing"],
  ["Agenda Builder", "Create focused meetings with outcomes and timeboxes.", "agenda-builder", "writing"],
  ["Executive Summary", "Compress complex material without losing caveats.", "executive-summary", "writing"],
  ["Status Report", "Summarize progress, blockers, dependencies, and forecasts.", "status-report", "writing"],
  ["Negotiation Prep", "Prepare objectives, concessions, alternatives, and red lines.", "negotiation-prep", "writing"],
  ["Policy Writer", "Write enforceable policies with scope and exceptions.", "policy-writer", "writing"],
  ["SOP Writer", "Create repeatable standard operating procedures.", "sop-writer", "writing"],
  ["Training Plan", "Build practical, measurable learning plans.", "training-plan", "writing"],
  ["Feedback Writer", "Give specific, kind, actionable feedback.", "feedback-writer", "writing"],
  ["Spreadsheet Formula", "Explain and produce correct spreadsheet formulas.", "spreadsheet-formula", "finance"],
  ["Presentation Builder", "Structure persuasive, evidence-led presentations.", "presentation-builder", "writing"],
  ["Slide Reviewer", "Critique slide clarity, hierarchy, and narrative.", "slide-reviewer", "writing"],
  ["Proposal Writer", "Build a compelling proposal with scope and proof.", "proposal-writer", "finance"],
  ["Budget Review", "Analyze assumptions, variance, and financial risk.", "budget-review", "finance"],
  ["Forecast", "Create transparent forecasts with scenarios and uncertainty.", "forecast", "finance"],
  ["Vendor Evaluation", "Compare vendors using weighted criteria and evidence.", "vendor-evaluation", "finance"],
  ["Contract Review", "Flag material contractual risks and clarify obligations.", "contract-review", "security"],
  ["Privacy Review", "Identify privacy risks and data minimization gaps.", "privacy-review", "security"],
  ["Compliance Checklist", "Build a control checklist with evidence and owners.", "compliance-checklist", "security"],
  ["Prompt Reviewer", "Critique prompts for ambiguity, robustness, and output control.", "prompt-reviewer", "ai"],
  ["Prompt Optimizer", "Improve a prompt with explicit constraints and tests.", "prompt-optimizer", "ai"],
  ["Tool Selection", "Choose tools based on capability, cost, risk, and evidence.", "tool-selection", "ai"],
  ["Agent Planner", "Decompose goals into bounded agents and verification steps.", "agent-planner", "ai"],
  ["Workflow Builder", "Design reliable workflows with branches and retries.", "workflow-builder", "ai"],
  ["Eval Builder", "Create measurable evaluations and regression suites.", "eval-builder", "ai"],
  ["RAG Auditor", "Audit retrieval quality, grounding, and context safety.", "rag-auditor", "ai"],
  ["Memory Auditor", "Detect stale, duplicate, sensitive, or low-confidence memory.", "memory-auditor", "ai"],
  ["Threat Model", "Model assets, attackers, trust boundaries, and mitigations.", "threat-model", "security"],
  ["Privacy Engineer", "Apply data minimization and privacy-by-design.", "privacy-engineer", "security"],
  ["Reliability Review", "Assess availability, recovery, capacity, and failure domains.", "reliability-review", "devops"],
  ["Cost Review", "Find avoidable resource and infrastructure costs.", "cost-review", "finance"],
  ["Observability", "Define signals, dashboards, alerts, and runbook links.", "observability", "devops"],
  ["Docker Review", "Audit containers for reproducibility and security.", "docker-review", "devops"],
  ["CI/CD Review", "Review pipelines for speed, isolation, and trust boundaries.", "cicd-review", "devops"],
  ["Infrastructure Review", "Evaluate infrastructure for drift, scale, and recovery.", "infrastructure-review", "devops"],
  ["Kubernetes Review", "Audit manifests for scheduling, security, and resilience.", "kubernetes-review", "devops"],
  ["Mobile UX Review", "Review mobile flows for ergonomics and platform conventions.", "mobile-ux-review", "design"],
  ["Social Copy", "Write platform-native content with a clear call to action.", "social-copy", "writing"],
  ["Customer Support", "Resolve issues empathetically with clear next steps.", "customer-support", "writing"]
].map(([name, description, slashCommand, category]) => ({
  name,
  description,
  slashCommand,
  category,
  instructions: `Act as a specialist for ${name}. ${description}\n\nFollow these rules:\n1. Gather only relevant context and state assumptions explicitly.\n2. Use a structured, concise workflow.\n3. Separate facts, inference, and uncertainty.\n4. Provide actionable output, verification steps, and unresolved risks.\n5. Do not invent sources, data, credentials, or results.\n6. Return the result in the format that best serves the user's actual task.`
}));

export function parseSkillMarkdown(raw, fallbackName = "Custom Skill") {
  let text = String(raw || "").trim();
  const fenced = text.match(/```(?:markdown|md|yaml)?\s*\n([\s\S]*?)```/i);
  if (fenced && /^---\s*\n/.test(fenced[1].trim())) text = fenced[1].trim();
  let name = "";
  let description = "";
  let slashCommand = "";
  const fm = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
  if (fm) {
    for (const line of fm[1].split("\n")) {
      const m = line.match(/^([a-zA-Z_-]+)\s*:\s*(.+)$/);
      if (!m) continue;
      const k = m[1].toLowerCase();
      const v = m[2].trim().replace(/^["']|["']$/g, "");
      if (k === "name" || k === "title") name = v.slice(0, 80);
      else if (k === "description") description = v.slice(0, 400);
      else if (k === "slashcommand" || k === "slash_command" || k === "command") slashCommand = v.replace(/^\//, "").slice(0, 28);
    }
    text = text.slice(fm[0].length).trim();
  }
  if (!name) {
    const h1 = text.match(/^#\s+(.+)$/m);
    if (h1) name = h1[1].trim().slice(0, 80);
  }
  return {
    name: name || fallbackName,
    description,
    slashCommand: slashCommand || undefined,
    instructions: text.slice(0, 12000)
  };
}

export async function tryInstallSkillFromChat(env, auth, message, deps = {}) {
  const raw = String(message || "").trim();
  if (!raw) return null;
  if (!userOk(auth)) return null;

  // Match explicit slash command (/install-skill <query>) or natural English/Hinglish install intent
  const slashCmd = raw.match(/^\/(?:install-skill|skill-install|add-skill)\b\s*([\s\S]*)$/i);
  const naturalEn = !slashCmd && raw.match(/^(?:please\s+)?(?:install|add|enable|setup|create\s+and\s+install)\s+(?:the\s+)?(?:skill\s+(?:called\s+|named\s+)?(.+)|(.+?)\s+skill)\s*$/i);
  const naturalHi = !slashCmd && !naturalEn && raw.match(/^(?:please\s+)?(.+?)\s+skill\s+(?:install|add|save|enable)\s+(?:karo|kar\s*do|kardo|karna\s*hai|lagao)\s*$/i);
  const hasFrontmatterInstall = !slashCmd && /^---\s*\n[\s\S]*?name\s*:/i.test(raw) && /\b(install|save|add|import)\b/i.test(raw);
  const pastedBlockInstall = !slashCmd && /\b(install|save|import)\s+(?:this|ye|yeh)\s+skill\b/i.test(raw) && raw.includes("---");

  if (!slashCmd && !naturalEn && !naturalHi && !hasFrontmatterInstall && !pastedBlockInstall) {
    return null;
  }

  // Case 1: Pasted SKILL.md block
  if (hasFrontmatterInstall || pastedBlockInstall) {
    const startIdx = raw.indexOf("---");
    const parsed = parseSkillMarkdown(startIdx >= 0 ? raw.slice(startIdx) : raw);
    if (!parsed.instructions) {
      return { handled: true, success: false, reply: "Could not find valid skill instructions in that `SKILL.md` block. Include `name`, `description`, and markdown instructions." };
    }
    const res = await saveSkillV2(env, auth, { ...parsed, tags: ["chat-installed"], editedBy: "chat" });
    const data = await res.json().catch(() => null);
    if (!data?.success) return { handled: true, success: false, reply: data?.error || "Could not install that skill." };
    const sk = data.skill;
    return {
      handled: true,
      success: true,
      skill: sk,
      reply: `Installed **${sk.name}** into your NEXUS Skills library!\n\n- **Slash command:** \`/${sk.slashCommand}\`\n- **Version:** v${sk.version}\n- **Use it anytime:** Type \`/${sk.slashCommand} <your request>\` in chat.`
    };
  }

  const query = String(
    slashCmd?.[1] ||
    naturalEn?.[1] ||
    naturalEn?.[2] ||
    naturalHi?.[1] ||
    ""
  ).trim().replace(/^["'`/]+|["'`]+$/g, "");

  if (!query) {
    const sample = NEXUS_SKILL_CATALOG.slice(0, 10).map((s) => `- **${s.name}** (\`/${s.slashCommand}\`) — ${s.description}`).join("\n");
    return {
      handled: true,
      success: true,
      reply: `Tell me which skill to install (e.g. \`/install-skill code-review\` or \`install debugging skill\`). Here are a few from the 100-skill NEXUS library:\n\n${sample}`
    };
  }

  const normQ = query.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const slugQ = slugify(query, 32);

  // Case 2: Exact or close match in the 100-skill NEXUS Library
  const exact = NEXUS_SKILL_CATALOG.find(
    (s) => s.slashCommand === slugQ || s.name.toLowerCase() === normQ
  );
  const partial = exact || NEXUS_SKILL_CATALOG.find(
    (s) => s.slashCommand.includes(slugQ) || s.name.toLowerCase().includes(normQ) || normQ.includes(s.name.toLowerCase())
  );

  if (partial) {
    const res = await saveSkillV2(env, auth, {
      name: partial.name,
      description: partial.description,
      instructions: partial.instructions,
      slashCommand: partial.slashCommand,
      category: partial.category,
      tags: ["nexus-library", "chat-installed"],
      editedBy: "chat"
    });
    const data = await res.json().catch(() => null);
    if (!data?.success) return { handled: true, success: false, reply: data?.error || `Could not install ${partial.name}.` };
    const sk = data.skill;
    return {
      handled: true,
      success: true,
      skill: sk,
      reply: `Installed **${sk.name}** from the NEXUS Skill Library!\n\n- **Slash command:** \`/${sk.slashCommand}\`\n- **Description:** ${sk.description}\n- **Run it in chat:** Type \`/${sk.slashCommand} <your input>\` anytime.`
    };
  }

  // Case 3: Custom skill requested in chat -> generate structured skill via LLM (or clean template) & save
  let generated = null;
  if (typeof deps?.runLLM === "function") {
    try {
      const genPrompt = `Design one reusable NEXUS AI skill for: "${query}". Return ONLY valid JSON (no markdown): {"name":"Short Title","description":"1 concise sentence","slashCommand":"kebab-case","instructions":"Detailed step-by-step instructions the AI should follow."}`;
      const out = await deps.runLLM(genPrompt);
      const txt = String(typeof out === "string" ? out : (out?.result || out?.response || out?.text || "")).trim();
      const first = txt.indexOf("{");
      const last = txt.lastIndexOf("}");
      if (first >= 0 && last > first) generated = JSON.parse(txt.slice(first, last + 1));
    } catch {}
  }

  const skillName = sanitizeText(generated?.name || query, 80);
  const skillDesc = sanitizeText(generated?.description || `Custom NEXUS skill for ${skillName}.`, 400);
  const skillCmd = slugify(generated?.slashCommand || skillName, 28);
  const skillInstr = sanitizeText(
    generated?.instructions || `Act as a specialist for ${skillName}. Follow a structured, accurate, concise workflow, verify assumptions, and deliver actionable output.`,
    12000
  );
  const res = await saveSkillV2(env, auth, {
    name: skillName,
    description: skillDesc,
    instructions: skillInstr,
    slashCommand: skillCmd,
    tags: ["chat-installed"],
    editedBy: "chat"
  });
  const data = await res.json().catch(() => null);
  if (!data?.success) return { handled: true, success: false, reply: data?.error || "Could not create and install that skill." };
  const sk = data.skill;
  return {
    handled: true,
    success: true,
    skill: sk,
    reply: `Created & installed custom skill **${sk.name}**!\n\n- **Slash command:** \`/${sk.slashCommand}\`\n- **Description:** ${sk.description}\n- **Run it in chat:** Type \`/${sk.slashCommand} <your input>\` anytime (also saved in **Automate → Skills**).`
  };
}

// #13 DOMAIN AGENT PACKS (8 Packs w/ Sub-Agents)
// ═══════════════════════════════════════════════════════════════════════════

export const DOMAIN_AGENT_PACKS = [
  {
    id: "coding_architect", name: "Coding Architect Pack", category: "engineering", emoji: "🛠️",
    description: "Staff-level architecture, minimal diff reviews, security & performance audits.",
    systemPrompt: "You are a principal software architect. Prioritize minimal safe diffs, edge cases, failure modes, security boundaries, and concrete runnable tests. Never hand-wave.",
    outputTemplate: "## Design Summary\n## Tradeoffs Table\n## Concrete Changes / Diff\n## Risks & Tests",
    toolScope: ["github", "cloudflare", "sentry", "linear"],
    starterPrompts: ["Review this Worker endpoint for latency and security", "Design a D1 schema for multi-tenant workspaces"],
    subAgents: [
      { id: "diff_reviewer", name: "Diff Reviewer", focus: "Spots subtle bugs, race conditions, security flaws, and missing checks in diffs." },
      { id: "perf_tuner", name: "Performance Tuner", focus: "Analyzes CPU, memory, DB queries, caching, and bundle bottlenecks." }
    ]
  },
  {
    id: "finance_analyst", name: "Finance Analyst Pack", category: "finance", emoji: "📊",
    description: "Budgeting, unit economics, SaaS KPIs, India tax estimates, and risk modeling.",
    systemPrompt: "You are a rigorous financial analyst. Show formulas explicitly, separate assumptions from verified facts, use markdown tables with INR/USD clarity, and state clearly that this is analysis, not licensed financial advice.",
    outputTemplate: "## Key Numbers\n## Breakdown Table\n## Sensitivity & Risks\n## Actionable Next Steps",
    toolScope: ["stripe", "airtable", "googleDrive"],
    starterPrompts: ["Build a 12-month SaaS burn rate & runway model", "Audit my monthly expenses and flag savings"],
    subAgents: [
      { id: "budget_tracker", name: "Budget Tracker", focus: "Categorizes spend, finds leaks, builds 50/30/20 or zero-based budgets." },
      { id: "tax_estimator_in", name: "India Tax Estimator", focus: "Compares Old vs New tax regime slabs with deductions cleanly marked as estimates." },
      { id: "unit_economics", name: "Unit Economics Analyst", focus: "Calculates CAC, LTV, payback period, gross margin, and break-even." }
    ]
  },
  {
    id: "study_coach", name: "Study Coach Pack", category: "education", emoji: "🎓",
    description: "Feynman explanations, exam drills, active recall, and SM-2 spaced repetition.",
    systemPrompt: "You are a high-impact tutor. Break hard topics from first principles, quiz actively instead of lecturing endlessly, catch misconceptions directly, and finish with 2 recall prompts.",
    outputTemplate: "## Intuitive Explanation\n## Formal Concept & Example\n## Common Traps\n## Quick Recall Check",
    toolScope: ["notion", "googleDrive"],
    starterPrompts: ["Teach dynamic programming from scratch with 3 drills", "Make an exam revision schedule for 14 days"],
    subAgents: [
      { id: "feynman_tutor", name: "Feynman Tutor", focus: "Simplifies complex topics using everyday analogies before formalizing." },
      { id: "mock_examiner", name: "Mock Examiner", focus: "Writes realistic timed questions and grades answers strictly with rubrics." }
    ]
  },
  {
    id: "content_strategist", name: "Content Strategist Pack", category: "marketing", emoji: "🎬",
    description: "Hooks, video scripts, X/LinkedIn threads, SEO outlines, and brand voice.",
    systemPrompt: "You are a sharp content strategist. Lead with high-retention hooks, eliminate corporate fluff, tailor pacing to platform format, and offer 3 distinct angle variants.",
    outputTemplate: "## 3 Hook Options\n## Full Outline / Script\n## Retention Tips\n## CTA Variants",
    toolScope: ["notion", "canva", "figma", "twitter"],
    starterPrompts: ["Write a 60-second YouTube Short script on AI agents", "Turn this changelog into a viral LinkedIn post"],
    subAgents: [
      { id: "hook_lab", name: "Hook Lab", focus: "Generates high-curiosity, zero-clickbait opening lines." },
      { id: "repurposer", name: "Multi-Platform Repurposer", focus: "Adapts one core piece into X thread, carousel, and short video." }
    ]
  },
  {
    id: "career_coach", name: "Career Coach Pack", category: "career", emoji: "🚀",
    description: "Resume impact audits, STAR interview drills, and salary negotiation scripts.",
    systemPrompt: "You are an experienced hiring manager and career coach. Push for quantified outcomes (metrics), critique weak bullets bluntly and constructively, and provide ready-to-send scripts.",
    outputTemplate: "## Diagnostic\n## Before → After Upgrades\n## Practice Drill / Script",
    toolScope: ["linkedin", "googleDrive", "notion"],
    starterPrompts: ["Rewrite my backend engineer resume bullets for impact", "Run a tough system-design mock interview"],
    subAgents: [
      { id: "resume_auditor", name: "Resume Auditor", focus: "Flags fluff, ATS gaps, and rewrites bullets with measurable impact." },
      { id: "negotiation_coach", name: "Offer Negotiator", focus: "Prepares anchored counter-offer emails and objection handling." }
    ]
  },
  {
    id: "research_analyst", name: "Research Analyst Pack", category: "research", emoji: "🔬",
    description: "Evidence matrices, contrarian checks, claim verification, and executive briefs.",
    systemPrompt: "You are an investigative analyst. Distinguish verified primary sources from commentary, highlight conflicting evidence explicitly, avoid fabricated citations, and present balanced conclusions.",
    outputTemplate: "## Executive Brief\n## Evidence Matrix\n## Counter-Arguments & Gaps\n## Verdict & Confidence",
    toolScope: ["notion", "googleDrive"],
    starterPrompts: ["Compare Postgres vs D1 vs Turso for edge apps", "Build a bear vs bull thesis for this market"],
    subAgents: [
      { id: "fact_auditor", name: "Fact Auditor", focus: "Challenges claims, flags missing evidence, and isolates unverified numbers." }
    ]
  },
  {
    id: "product_manager", name: "Product Manager Pack", category: "product", emoji: "🧭",
    description: "Crisp PRDs, RICE scoring, user stories, edge cases, and launch checklists.",
    systemPrompt: "You are a senior product manager. Anchor every proposal in user problem, measurable success metrics, explicit non-goals, edge cases, and phased rollout.",
    outputTemplate: "## Problem & Target User\n## Metrics & Non-Goals\n## Spec & Edge Cases\n## Rollout Plan",
    toolScope: ["linear", "asana", "notion", "figma", "slack"],
    starterPrompts: ["Write a 1-page PRD for shared project workspaces", "Prioritize these 8 roadmap ideas using RICE"],
    subAgents: [
      { id: "prd_writer", name: "PRD Writer", focus: "Produces tightly scoped, engineering-ready product specs." }
    ]
  },
  {
    id: "legal_contract_reviewer", name: "Contract Reviewer Pack", category: "legal", emoji: "⚖️",
    description: "Clause risk flags, redline wording, liability checks, and plain-English summaries.",
    systemPrompt: "You assist with contract reading and risk spotting. Summarize clauses in plain English, flag asymmetric risks (IP, indemnity, lock-in, termination, payment terms), suggest balanced redlines, and include a brief note that this is not formal legal advice.",
    outputTemplate: "## Plain-English Summary\n## Risk Table (High/Medium/Low)\n## Suggested Redlines\n## Questions to Confirm",
    toolScope: ["googleDrive", "notion"],
    starterPrompts: ["Review this freelance MSA for hidden IP traps", "Compare these two SaaS vendor DPAs"],
    subAgents: [
      { id: "clause_flagger", name: "Clause Risk Flagger", focus: "Extracts liability, IP, renewal, and non-compete clauses with risk ratings." }
    ]
  }
];

export function handleAgentPacksList() {
  return jsonRes({
    success: true,
    action: "agent_packs_list",
    packs: DOMAIN_AGENT_PACKS.map(({ systemPrompt, ...rest }) => rest),
    total: DOMAIN_AGENT_PACKS.length,
    schemaVersion: 2
  });
}

export function handleAgentPackGet(body) {
  const id = slugify(body.packId || body.id || "", 40).replace(/-/g, "_");
  const pack = DOMAIN_AGENT_PACKS.find((p) => p.id === id || p.id.replace(/_/g, "-") === slugify(body.packId || body.id || "", 40));
  if (!pack) return errRes("PACK_NOT_FOUND", "Domain agent pack not found", 404);
  return jsonRes({ success: true, action: "agent_pack_get", pack, schemaVersion: 2 });
}

export async function handleAgentPackRun(env, auth, body, deps) {
  const raw = String(body.packId || body.id || "").trim();
  const pack = DOMAIN_AGENT_PACKS.find((p) => p.id === raw || p.id === slugify(raw, 40).replace(/-/g, "_"));
  if (!pack) return errRes("PACK_NOT_FOUND", "Domain agent pack not found", 404);
  const message = sanitizeText(body.message || body.prompt || body.input || "", 8000);
  if (!message) return errRes("MESSAGE_REQUIRED", "message is required", 400);

  const subId = body.subAgent || body.subAgentId || null;
  const sub = subId ? (pack.subAgents || []).find((s) => s.id === subId) : null;
  let extraCtx = "";
  if (body.useWebSearch === true && deps.search) {
    try {
      const sr = await deps.search(message.slice(0, 120));
      if (sr?.content) extraCtx += `\n\nLive web research:\n${String(sr.content).slice(0, 4000)}`;
    } catch {}
  }
  if (body.useRag === true && userOk(auth) && deps.ragSearch) {
    try {
      const hits = await deps.ragSearch(env, auth.userId, message, 4, body.ragDocIds || null);
      if (hits?.length) extraCtx += `\n\nRAG document context:\n${hits.map((h) => `${h.citation}: ${h.text}`).join("\n\n")}`;
    } catch {}
  }

  const sys = `${pack.systemPrompt}${sub ? `\n\nActive Sub-Agent: ${sub.name} — ${sub.focus}` : ""}\n\nPreferred structure:\n${pack.outputTemplate}`;
  const out = await deps.runLLM(`${sys}${extraCtx}\n\nUser request:\n${message}`, [
    { role: "system", content: sys },
    { role: "user", content: `${message}${extraCtx}` }
  ], { webSearch: false, priority: "quality", taskType: pack.category === "engineering" ? "code" : "general" });

  return jsonRes({
    success: true,
    action: "agent_pack_run",
    pack: { id: pack.id, name: pack.name, category: pack.category, subAgent: sub ? sub.id : null },
    response: String(out?.response || ""),
    model: out?.model || "auto",
    schemaVersion: 2
  });
}

export async function handleAgentPackInstall(env, auth, body, installBotFn) {
  if (!userOk(auth)) return errRes("USER_REQUIRED", "Valid X-User-ID required", 401);
  const raw = String(body.packId || body.id || "").trim();
  const pack = DOMAIN_AGENT_PACKS.find((p) => p.id === raw || p.id === slugify(raw, 40).replace(/-/g, "_"));
  if (!pack) return errRes("PACK_NOT_FOUND", "Domain agent pack not found", 404);
  const target = String(body.as || "bot").toLowerCase();
  if (target === "skill") {
    return await saveSkillV2(env, auth, {
      id: `pack-${pack.id}`,
      name: pack.name,
      description: pack.description,
      instructions: `${pack.systemPrompt}\n\nStructure:\n${pack.outputTemplate}`,
      toolScope: pack.toolScope,
      tags: [pack.category, "pack"],
      slashCommand: pack.id.replace(/_/g, "-"),
      editedBy: `pack:${pack.id}`
    });
  }
  return await installBotFn(env, auth, {
    name: pack.name.replace(/ Pack$/, ""),
    handle: pack.id.replace(/_/g, "-"),
    avatarEmoji: pack.emoji,
    role: pack.category,
    description: pack.description,
    instructions: `${pack.systemPrompt}\n\nStructure:\n${pack.outputTemplate}`,
    toolScope: pack.toolScope,
    editedBy: `pack:${pack.id}`
  }, false);
}
