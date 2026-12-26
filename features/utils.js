/**
 * NEXUS Frontier v2 — Shared zero-dependency utilities (Cloudflare Workers + Node 22 safe).
 * Never calls KV.list() and never relies on Vectorize metadata filters.
 */

export const CORS_DEFAULT = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-API-Key, X-User-ID, X-Session-ID, X-Nexus-Client, X-Admin-Token, X-Admin-Secret, X-Artifact-Token, X-Telegram-Bot-Api-Secret-Token, X-Nexus-Bridge-Secret"
};

export function nowIso() {
  return new Date().toISOString();
}

export function uid(prefix = "id") {
  const raw = (typeof crypto !== "undefined" && crypto.randomUUID)
    ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
    : Math.random().toString(36).slice(2, 14);
  return prefix ? `${prefix}-${raw}` : raw;
}

export function slugify(input, maxLen = 40) {
  return String(input || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLen) || "item";
}

export function userOk(auth) {
  return !!(auth && auth.userId && auth.userId !== "anonymous");
}

export function jsonRes(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS_DEFAULT, "Content-Type": "application/json", ...extraHeaders }
  });
}

export function errRes(code, message, status = 400, extra = {}) {
  return jsonRes({ success: false, error: message, code, ...extra, schemaVersion: 2 }, status);
}

export function safeParseJson(text, fallback = null) {
  if (text && typeof text === "object") return text;
  const raw = String(text || "").trim();
  if (!raw) return fallback;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  try {
    return JSON.parse(candidate);
  } catch {
    const startObj = candidate.indexOf("{");
    const endObj = candidate.lastIndexOf("}");
    if (startObj >= 0 && endObj > startObj) {
      try { return JSON.parse(candidate.slice(startObj, endObj + 1)); } catch {}
    }
    const startArr = candidate.indexOf("[");
    const endArr = candidate.lastIndexOf("]");
    if (startArr >= 0 && endArr > startArr) {
      try { return JSON.parse(candidate.slice(startArr, endArr + 1)); } catch {}
    }
    return fallback;
  }
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function safeUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  return "";
}

export function sanitizeText(str, maxLen = 4000) {
  return String(str ?? "").replace(/\u0000/g, "").trim().slice(0, maxLen);
}

/** Per-user / bounded KV index upsert (avoids KV.list() completely). */
export async function upsertIndex(kv, indexKey, entry, matchKey = "id", maxItems = 50, prepend = true) {
  const raw = await kv.get(indexKey, { type: "json" }).catch(() => null);
  const arr = Array.isArray(raw) ? raw : [];
  const val = entry[matchKey];
  const filtered = arr.filter((item) => item && item[matchKey] !== val);
  const next = prepend ? [entry, ...filtered].slice(0, maxItems) : [...filtered, entry].slice(-maxItems);
  await kv.put(indexKey, JSON.stringify(next));
  return next;
}

export async function removeFromIndex(kv, indexKey, matchVal, matchKey = "id") {
  const raw = await kv.get(indexKey, { type: "json" }).catch(() => null);
  const arr = Array.isArray(raw) ? raw : [];
  const next = arr.filter((item) => item && item[matchKey] !== matchVal);
  await kv.put(indexKey, JSON.stringify(next));
  return next;
}

export async function readIndex(kv, indexKey) {
  const raw = await kv.get(indexKey, { type: "json" }).catch(() => null);
  return Array.isArray(raw) ? raw : [];
}

// ── Resilient KV with transparent D1 overflow fallback (zero KV.list()) ──
let __kvWriteBlockedUntil = 0;
let __kvOverflowSchemaReady = false;

function isKvWriteQuotaError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  return msg.includes("limit exceeded") || msg.includes("put() limit") || msg.includes("daily limit") || msg.includes("429") || msg.includes("too many requests") || msg.includes("quota");
}

async function ensureKvOverflowTable(db) {
  if (__kvOverflowSchemaReady || !db || typeof db.prepare !== "function") return;
  try {
    await db.prepare("CREATE TABLE IF NOT EXISTS kv_overflow (k TEXT PRIMARY KEY, v TEXT NOT NULL, exp INTEGER)").run();
    __kvOverflowSchemaReady = true;
  } catch {}
}

export function wrapResilientKV(kv, db) {
  if (!kv || kv.__nexusResilient) return kv;
  const hasDb = !!(db && typeof db.prepare === "function");

  const d1Get = async (key, opts) => {
    if (!hasDb) return null;
    try {
      await ensureKvOverflowTable(db);
      const row = await db.prepare("SELECT v, exp FROM kv_overflow WHERE k = ?").bind(String(key)).first();
      if (!row || typeof row.v !== "string") return null;
      if (row.exp && Number(row.exp) < Date.now()) {
        await db.prepare("DELETE FROM kv_overflow WHERE k = ?").bind(String(key)).run().catch(() => {});
        return null;
      }
      const mode = typeof opts === "string" ? opts : opts?.type;
      if (mode === "json") {
        try { return JSON.parse(row.v); } catch { return null; }
      }
      if (mode === "arrayBuffer") {
        return new TextEncoder().encode(row.v).buffer;
      }
      return row.v;
    } catch {
      return null;
    }
  };

  const d1Put = async (key, value, opts) => {
    if (!hasDb) throw new Error("KV write quota exceeded and D1 fallback unavailable");
    const valStr = typeof value === "string" ? value : (value instanceof ArrayBuffer ? new TextDecoder().decode(new Uint8Array(value)) : String(value ?? ""));
    if (valStr.length > 900000) {
      throw new Error("KV_QUOTA_AND_VALUE_TOO_LARGE");
    }
    await ensureKvOverflowTable(db);
    const exp = opts?.expirationTtl ? Date.now() + Number(opts.expirationTtl) * 1000 : (opts?.expiration ? Number(opts.expiration) * 1000 : null);
    await db.prepare("INSERT OR REPLACE INTO kv_overflow (k, v, exp) VALUES (?, ?, ?)").bind(String(key), valStr, exp).run();
  };

  const d1Del = async (key) => {
    if (!hasDb) return;
    try {
      await ensureKvOverflowTable(db);
      await db.prepare("DELETE FROM kv_overflow WHERE k = ?").bind(String(key)).run();
    } catch {}
  };

  return {
    __nexusResilient: true,
    async get(key, opts) {
      const mode = typeof opts === "string" ? opts : opts?.type;
      if (hasDb && mode !== "stream") {
        const hit = await d1Get(key, opts);
        if (hit !== null && hit !== undefined) return hit;
      }
      try {
        return await kv.get(key, opts);
      } catch {
        return null;
      }
    },
    async getWithMetadata(key, opts) {
      if (typeof kv.getWithMetadata === "function") {
        if (hasDb) {
          const hit = await d1Get(key, opts);
          if (hit !== null && hit !== undefined) return { value: hit, metadata: null };
        }
        return await kv.getWithMetadata(key, opts);
      }
      return { value: await this.get(key, opts), metadata: null };
    },
    async put(key, value, opts) {
      if (Date.now() < __kvWriteBlockedUntil) {
        await d1Put(key, value, opts);
        return;
      }
      try {
        await kv.put(key, value, opts);
        if (hasDb && __kvOverflowSchemaReady) {
          await d1Del(key);
        }
      } catch (err) {
        if (isKvWriteQuotaError(err)) {
          __kvWriteBlockedUntil = Date.now() + 10 * 60 * 1000;
        }
        if (hasDb) {
          await d1Put(key, value, opts);
          return;
        }
        throw err;
      }
    },
    async delete(key) {
      await d1Del(key);
      try {
        await kv.delete(key);
      } catch {}
    },
    async list(opts) {
      return await kv.list(opts);
    }
  };
}

/** Simple LCS-backed line diff capped to keep Worker CPU predictable. */
export function computeLineDiff(beforeText = "", afterText = "", maxLines = 200) {
  const a = String(beforeText || "").replace(/\r\n/g, "\n").split("\n").slice(0, maxLines);
  const b = String(afterText || "").replace(/\r\n/g, "\n").split("\n").slice(0, maxLines);
  const m = a.length;
  const n = b.length;
  const lines = [];
  let additions = 0;
  let deletions = 0;

  if (m * n <= 16000) {
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (a[i] === b[j]) {
        lines.push(`  ${a[i]}`);
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        lines.push(`- ${a[i]}`);
        deletions++;
        i++;
      } else {
        lines.push(`+ ${b[j]}`);
        additions++;
        j++;
      }
    }
    while (i < m) { lines.push(`- ${a[i++]}`); deletions++; }
    while (j < n) { lines.push(`+ ${b[j++]}`); additions++; }
  } else {
    const setA = new Set(a);
    const setB = new Set(b);
    for (const ln of a) {
      if (!setB.has(ln)) { lines.push(`- ${ln}`); deletions++; }
    }
    for (const ln of b) {
      if (!setA.has(ln)) { lines.push(`+ ${ln}`); additions++; }
    }
  }
  const changed = lines.filter((l) => l.startsWith("+ ") || l.startsWith("- "));
  return {
    diff: changed.slice(0, 120).join("\n"),
    additions,
    deletions,
    summary: `+${additions} / -${deletions} lines`
  };
}

export function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .split(/[^a-z0-9\u0900-\u097f_@#]+/)
    .filter((t) => t.length >= 2);
}

export function jaccardScore(textA, textB) {
  const sA = new Set(tokenize(textA));
  const sB = new Set(tokenize(textB));
  if (!sA.size || !sB.size) return 0;
  let inter = 0;
  for (const tok of sA) if (sB.has(tok)) inter++;
  const union = sA.size + sB.size - inter;
  return union ? inter / union : 0;
}

export function lexicalScore(query, text) {
  const qToks = [...new Set(tokenize(query))];
  if (!qToks.length) return 0;
  const hay = String(text || "").toLowerCase();
  let hits = 0;
  for (const tok of qToks) {
    if (hay.includes(tok)) hits++;
  }
  return hits / Math.sqrt(qToks.length);
}

export async function hmacSignHex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(String(message)));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function constantTimeEqual(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (sa.length !== sb.length || !sa.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

export async function hmacVerifyHex(secret, message, hexSig) {
  if (!secret || !hexSig) return false;
  const expected = await hmacSignHex(secret, message);
  return constantTimeEqual(expected, String(hexSig).toLowerCase());
}

export function b64ToBytes(input) {
  const raw = String(input || "").replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
  const bin = atob(raw);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function bytesToB64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < arr.length; i += chunk) {
    bin += String.fromCharCode.apply(null, arr.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function stripDataUrlPrefix(input) {
  const s = String(input || "").trim();
  const m = s.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (m) return { mimeType: m[1], base64: m[2].replace(/\s+/g, "") };
  return { mimeType: "image/png", base64: s.replace(/\s+/g, "") };
}

export function getTokenSecret(env) {
  return String(
    env?.NEXUS_INTERNAL_AUTH_SECRET ||
    env?.ENCRYPTION_KEY ||
    ""
  ).trim();
}

export function isValidIstHour(date = new Date()) {
  const istMs = date.getTime() + 5.5 * 3600 * 1000;
  return new Date(istMs).getUTCHours();
}
