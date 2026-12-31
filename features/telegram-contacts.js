/**
 * NEXUS Telegram Contacts & Smart Fuzzy Resolution Engine
 * - Zero KV.list() — strictly per-user KV key `tg:contacts:user:<userId>`
 * - Syncs friends, groups, channels from Telegram dialogs (+ optional raw contacts list)
 * - Preserves custom user aliases/nicknames across re-syncs
 * - Handles typos & Hinglish spelling variations via Damerau-Levenshtein + phonetic skeleton
 *   (e.g. "anju" -> "Anuj", "pooja" -> "Puja", "aakash" -> "Akash", "rauhl" -> "Rahul")
 * - Safe confirmation classifier: never silently sends to a fuzzy or ambiguous match
 */

const CONTACTS_KEY = (userId) => `tg:contacts:user:${String(userId || "").trim()}`;
const HONORIFICS = new Set(["ji", "bhai", "bhaiya", "bro", "brother", "sir", "maam", "madam", "di", "didi", "sis", "yaar", "dost", "friend"]);
const STOP_NAMES = new Set(["telegram", "tg", "bot", "me", "mera", "meri", "mere", "my", "ko", "to", "pe", "par", "on", "from", "se", "ke", "ka", "ki", "ko", "message", "msg", "chat", "chats", "friend", "friends", "contact", "contacts", "user", "users", "all", "sab", "sabko", "everyone", "someone", "kisi", "koi"]);

export function normalizeTelegramPhone(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const hasPlus = s.startsWith("+");
  const digits = s.replace(/\D+/g, "");
  if (!digits) return "";
  if (hasPlus) return `+${digits}`;
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `+91${digits.slice(1)}`;
  return `+${digits}`;
}

export function normalizePersonText(raw) {
  return String(raw || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function stripHonorifics(raw) {
  const tokens = normalizePersonText(raw).split(" ").filter(Boolean);
  if (tokens.length <= 1) return tokens.join(" ");
  const filtered = tokens.filter((t) => !HONORIFICS.has(t));
  return (filtered.length ? filtered : tokens).join(" ");
}

/**
 * Hinglish-friendly phonetic skeleton:
 * - Collapses double vowels & repeated letters (aakash -> akas, pooja -> puja)
 * - Normalizes common transliteration pairs (sh/s, ph/f, v/w, bh/b, kh/k, gh/g, th/t, dh/d, z/j, ee/i, oo/u)
 */
export function phoneticSkeleton(raw) {
  let s = normalizePersonText(raw).replace(/\s+/g, "");
  if (!s) return "";
  s = s
    .replace(/ph/g, "f")
    .replace(/sh/g, "s")
    .replace(/ch/g, "c")
    .replace(/th/g, "t")
    .replace(/dh/g, "d")
    .replace(/bh/g, "b")
    .replace(/gh/g, "g")
    .replace(/kh/g, "k")
    .replace(/jh/g, "j")
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/aa/g, "a")
    .replace(/w/g, "v")
    .replace(/z/g, "j")
    .replace(/q/g, "k")
    .replace(/x/g, "ks")
    .replace(/(.)\1+/g, "$1");
  return s;
}

/**
 * Optimal String Alignment (Damerau-Levenshtein) distance.
 * Treats adjacent character transpositions (e.g. "anju" <-> "anuj") as cost 1.
 */
export function damerauLevenshtein(a, b) {
  const s = String(a || "");
  const t = String(b || "");
  const m = s.length;
  const n = t.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      let best = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        best = Math.min(best, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = best;
    }
  }
  return dp[m][n];
}

function similarityRatio(a, b) {
  const maxLen = Math.max(a.length, b.length);
  if (!maxLen) return 0;
  return 1 - damerauLevenshtein(a, b) / maxLen;
}

function hasAdjacentTransposition(a, b) {
  if (a.length !== b.length || a.length < 2) return false;
  const diffs = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) diffs.push(i);
    if (diffs.length > 2) return false;
  }
  if (diffs.length !== 2) return false;
  const [i, j] = diffs;
  return j === i + 1 && a[i] === b[j] && a[j] === b[i];
}

function normalizeDialogType(raw) {
  const t = String(raw?.type || raw?.kind || "").toLowerCase();
  if (t.includes("channel") && !t.includes("group") || raw?.isChannel) return "channel";
  if (t.includes("group") || raw?.isGroup) return "group";
  if (t.includes("bot") || raw?.isBot) return "bot";
  const idStr = String(raw?.id ?? raw?.chatId ?? "");
  if (idStr.startsWith("-100")) return "channel";
  if (idStr.startsWith("-")) return "group";
  return "user";
}

function extractRawContactsList(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload.dialogs)) return payload.dialogs;
  if (Array.isArray(payload.matches)) return payload.matches;
  if (Array.isArray(payload.candidates)) return payload.candidates;
  if (Array.isArray(payload.chats)) return payload.chats;
  if (Array.isArray(payload.contacts)) return payload.contacts;
  if (Array.isArray(payload.items)) return payload.items;
  if (payload.data) return extractRawContactsList(payload.data);
  return [];
}

export function normalizeTelegramContact(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = raw.id ?? raw.chatId ?? raw.chat_id ?? raw.userId ?? raw.peerId;
  if (id === undefined || id === null || String(id).trim() === "") return null;
  const firstName = String(raw.firstName || raw.first_name || "").trim();
  const lastName = String(raw.lastName || raw.last_name || "").trim();
  const fullFromParts = [firstName, lastName].filter(Boolean).join(" ").trim();
  const username = raw.username ? String(raw.username).replace(/^@+/, "").trim() : "";
  const title = String(raw.title || raw.name || fullFromParts || (username ? `@${username}` : `Chat ${id}`)).trim();
  const phone = raw.phone ? String(raw.phone).trim() : "";
  const phoneLast4 = raw.phoneLast4 ? String(raw.phoneLast4).trim() : (phone ? phone.replace(/\D+/g, "").slice(-4) : "");
  const type = normalizeDialogType(raw);
  const unreadCount = Math.max(0, Number(raw.unreadCount ?? raw.unread ?? 0) || 0);
  const lastMessageAt = raw.lastMessageAt || raw.date || raw.timestamp || null;
  return {
    id: String(id),
    title,
    firstName: firstName || (type === "user" ? title.split(/\s+/)[0] || "" : ""),
    lastName: lastName || (type === "user" ? title.split(/\s+/).slice(1).join(" ") : ""),
    username,
    phone,
    phoneLast4,
    type,
    unreadCount,
    lastMessageAt: lastMessageAt ? String(lastMessageAt) : null,
    aliases: Array.isArray(raw.aliases) ? [...new Set(raw.aliases.map((a) => String(a).trim()).filter(Boolean))].slice(0, 8) : [],
    interactionCount: Math.max(0, Number(raw.interactionCount || 0) || 0)
  };
}

export function mergeTelegramContacts(existingList, incomingRaw, source = "dialogs") {
  const prevById = new Map();
  for (const c of (Array.isArray(existingList) ? existingList : [])) {
    if (c && c.id !== undefined) prevById.set(String(c.id), c);
  }
  const merged = new Map();
  for (const raw of incomingRaw) {
    const norm = normalizeTelegramContact(raw);
    if (!norm) continue;
    const prev = prevById.get(norm.id);
    merged.set(norm.id, {
      ...norm,
      // Keep previously learned metadata if newer payload omits it
      username: norm.username || prev?.username || "",
      phone: norm.phone || prev?.phone || "",
      phoneLast4: norm.phoneLast4 || prev?.phoneLast4 || "",
      firstName: norm.firstName || prev?.firstName || "",
      lastName: norm.lastName || prev?.lastName || "",
      aliases: [...new Set([...(prev?.aliases || []), ...(norm.aliases || [])])].slice(0, 10),
      interactionCount: Math.max(norm.interactionCount || 0, prev?.interactionCount || 0)
    });
  }
  // Keep previous contacts that had user-defined aliases even if they scrolled out of top dialogs
  for (const [id, prev] of prevById.entries()) {
    if (!merged.has(id) && Array.isArray(prev?.aliases) && prev.aliases.length > 0) {
      merged.set(id, prev);
    }
  }
  const contacts = [...merged.values()]
    .sort((a, b) => {
      const typeWeight = (t) => (t === "user" ? 0 : t === "group" ? 1 : t === "channel" ? 2 : 3);
      return (
        (b.interactionCount || 0) - (a.interactionCount || 0) ||
        typeWeight(a.type) - typeWeight(b.type) ||
        String(a.title).localeCompare(String(b.title))
      );
    })
    .slice(0, 500);
  return {
    contacts,
    count: contacts.length,
    source,
    syncedAt: new Date().toISOString()
  };
}

export async function getStoredTelegramContacts(env, userId) {
  if (!env?.KV || !userId || userId === "anonymous") {
    return { contacts: [], count: 0, source: "none", syncedAt: null };
  }
  try {
    const data = await env.KV.get(CONTACTS_KEY(userId), { type: "json" });
    if (data && Array.isArray(data.contacts)) {
      return {
        contacts: data.contacts,
        count: data.contacts.length,
        source: data.source || "dialogs",
        syncedAt: data.syncedAt || null
      };
    }
  } catch {}
  return { contacts: [], count: 0, source: "none", syncedAt: null };
}

export async function saveTelegramContactsStore(env, userId, store) {
  if (!env?.KV || !userId || userId === "anonymous") return store;
  await env.KV.put(CONTACTS_KEY(userId), JSON.stringify(store));
  return store;
}

export async function clearTelegramContacts(env, userId) {
  if (!env?.KV || !userId || userId === "anonymous") return;
  try {
    await env.KV.delete(CONTACTS_KEY(userId));
  } catch {}
}

export async function syncTelegramContacts(env, userId, sessionString, fetchDialogsFn, fetchExtraContactsFn = null) {
  const prev = await getStoredTelegramContacts(env, userId);
  const incoming = [];
  let source = "dialogs";

  if (typeof fetchDialogsFn === "function" && sessionString) {
    const dRes = await fetchDialogsFn(sessionString);
    if (dRes && dRes.success === false && !extractRawContactsList(dRes).length) {
      return { success: false, error: dRes.error || "Could not fetch Telegram dialogs", ...prev };
    }
    incoming.push(...extractRawContactsList(dRes));
  }

  if (typeof fetchExtraContactsFn === "function" && sessionString) {
    try {
      const cRes = await fetchExtraContactsFn(sessionString);
      const extra = extractRawContactsList(cRes);
      if (extra.length) {
        incoming.push(...extra);
        source = "contacts+dialogs";
      }
    } catch {}
  }

  const merged = mergeTelegramContacts(prev.contacts, incoming, source);
  await saveTelegramContactsStore(env, userId, merged);
  return { success: true, ...merged };
}

export async function setTelegramContactAlias(env, userId, contactId, alias, remove = false) {
  const store = await getStoredTelegramContacts(env, userId);
  const cleanId = String(contactId || "").trim();
  const cleanAlias = String(alias || "").trim().slice(0, 40);
  if (!cleanId || !cleanAlias) {
    return { success: false, error: "contactId and alias are required" };
  }
  const idx = store.contacts.findIndex((c) => String(c.id) === cleanId);
  if (idx === -1) {
    return { success: false, error: "Contact not found in synced Telegram list" };
  }
  const contact = { ...store.contacts[idx] };
  const current = Array.isArray(contact.aliases) ? contact.aliases : [];
  const lower = cleanAlias.toLowerCase();
  if (remove) {
    contact.aliases = current.filter((a) => String(a).toLowerCase() !== lower);
  } else if (!current.some((a) => String(a).toLowerCase() === lower)) {
    contact.aliases = [...current, cleanAlias].slice(0, 10);
  }
  store.contacts[idx] = contact;
  store.updatedAt = new Date().toISOString();
  await saveTelegramContactsStore(env, userId, store);
  return { success: true, contact, contacts: store.contacts, count: store.count, syncedAt: store.syncedAt };
}

export async function bumpTelegramContactInteraction(env, userId, contactId) {
  if (!env?.KV || !userId || !contactId) return;
  try {
    const store = await getStoredTelegramContacts(env, userId);
    const idx = store.contacts.findIndex((c) => String(c.id) === String(contactId));
    if (idx === -1) return;
    store.contacts[idx] = {
      ...store.contacts[idx],
      interactionCount: (Number(store.contacts[idx].interactionCount || 0) || 0) + 1
    };
    await saveTelegramContactsStore(env, userId, store);
  } catch {}
}

function scoreField(qNorm, qPhon, qTokens, fieldRaw, baseWeight, kindLabel) {
  const fNorm = normalizePersonText(fieldRaw);
  if (!fNorm) return null;
  if (qNorm === fNorm) {
    return { score: baseWeight, matchType: kindLabel === "alias" ? "alias" : kindLabel === "username" ? "username" : "exact", reason: kindLabel === "alias" ? `Matched nickname "${fieldRaw}"` : kindLabel === "username" ? `Exact @${fieldRaw.replace(/^@+/, "")}` : "Exact name match" };
  }
  const fNoSpace = fNorm.replace(/\s+/g, "");
  const qNoSpace = qNorm.replace(/\s+/g, "");
  if (qNoSpace && fNoSpace === qNoSpace) {
    return { score: baseWeight * 0.99, matchType: kindLabel === "alias" ? "alias" : "exact", reason: "Exact match" };
  }

  const fTokens = fNorm.split(" ").filter(Boolean);
  let best = null;
  const consider = (score, matchType, reason) => {
    if (!best || score > best.score) best = { score, matchType, reason };
  };

  // Multi-word / single token exact match (e.g. "anuj" matches "Anuj Sharma")
  if (qTokens.length === 1 && fTokens.includes(qNorm)) {
    consider(baseWeight * 0.96, kindLabel === "alias" ? "alias" : "exact", `Matched ${kindLabel === "alias" ? "nickname" : "first/last name"} "${fieldRaw}"`);
  }

  // Exact phonetic match (e.g. "aakash" <-> "akash", "pooja" <-> "puja")
  const fPhon = phoneticSkeleton(fNorm);
  if (qPhon && fPhon && qPhon === fPhon && qPhon.length >= 3) {
    consider(baseWeight * 0.93, "phonetic", `Similar spelling/sound to "${fieldRaw}"`);
  }

  // Adjacent transposition check ("anju" <-> "anuj")
  const candidates = [fNoSpace, ...fTokens];
  for (const cand of candidates) {
    if (!cand || cand.length < 2) continue;
    if (hasAdjacentTransposition(qNoSpace, cand)) {
      consider(baseWeight * 0.92, "typo", `Swapped letters — did you mean "${fieldRaw}"?`);
      continue;
    }
    const dist = damerauLevenshtein(qNoSpace, cand);
    const ratio = 1 - dist / Math.max(qNoSpace.length, cand.length);
    const candPhon = phoneticSkeleton(cand);
    if (qPhon && candPhon && qPhon === candPhon && qPhon.length >= 3) {
      consider(baseWeight * 0.91, "phonetic", `Sounds like "${fieldRaw}"`);
    } else if (dist === 1 && Math.min(qNoSpace.length, cand.length) >= 3) {
      consider(baseWeight * Math.max(0.84, Math.min(0.92, ratio + 0.09)), "typo", `1-letter typo — did you mean "${fieldRaw}"?`);
    } else if (dist === 2 && Math.max(qNoSpace.length, cand.length) >= 5 && ratio >= 0.58) {
      consider(baseWeight * Math.max(0.68, ratio + 0.06), "typo", `Close spelling match to "${fieldRaw}"`);
    } else if (cand.startsWith(qNoSpace) && qNoSpace.length >= 2) {
      consider(baseWeight * (0.76 + 0.14 * (qNoSpace.length / cand.length)), "prefix", `Starts with "${qNorm}"`);
    } else if (cand.includes(qNoSpace) && qNoSpace.length >= 3) {
      consider(baseWeight * 0.72, "partial", `Contains "${qNorm}"`);
    }
  }

  // Full multi-word fuzzy match
  if (qTokens.length > 1 || fTokens.length > 1) {
    const fullRatio = similarityRatio(qNorm, fNorm);
    if (fullRatio >= 0.62) {
      consider(baseWeight * fullRatio * 0.95, fullRatio >= 0.9 ? "exact" : "typo", `Close match to "${fieldRaw}"`);
    }
    const overlap = qTokens.filter((qt) => fTokens.some((ft) => ft === qt || (qt.length >= 3 && damerauLevenshtein(qt, ft) <= 1))).length;
    if (overlap > 0 && qTokens.length > 1) {
      consider(baseWeight * (0.58 + 0.34 * (overlap / qTokens.length)), "partial", `Matched ${overlap}/${qTokens.length} words`);
    }
  }

  return best;
}

export function fuzzyMatchTelegramContacts(contacts, rawQuery, opts = {}) {
  const limit = Math.max(1, Math.min(20, Number(opts.limit || 6)));
  const minScore = Number(opts.minScore ?? 0.56);
  const qNorm = stripHonorifics(rawQuery);
  if (!qNorm || !Array.isArray(contacts) || !contacts.length) {
    return { query: String(rawQuery || "").trim(), status: "not_found", matches: [], best: null };
  }
  const qPhon = phoneticSkeleton(qNorm);
  const qTokens = qNorm.split(" ").filter(Boolean);
  const scored = [];

  for (const contact of contacts) {
    if (!contact) continue;
    let best = null;
    const tryBest = (res) => {
      if (res && (!best || res.score > best.score)) best = res;
    };
    tryBest(scoreField(qNorm, qPhon, qTokens, contact.title, 1.0, "title"));
    if (contact.firstName) tryBest(scoreField(qNorm, qPhon, qTokens, contact.firstName, 0.98, "firstName"));
    if (contact.lastName) tryBest(scoreField(qNorm, qPhon, qTokens, contact.lastName, 0.88, "lastName"));
    if (contact.username) tryBest(scoreField(qNorm, qPhon, qTokens, contact.username, 0.97, "username"));
    if (Array.isArray(contact.aliases)) {
      for (const alias of contact.aliases) {
        tryBest(scoreField(qNorm, qPhon, qTokens, alias, 1.0, "alias"));
      }
    }
    if (contact.phone && /^\d{4,}$/.test(qNorm.replace(/\s+/g, ""))) {
      const pDigits = String(contact.phone).replace(/\D+/g, "");
      const qDigits = qNorm.replace(/\D+/g, "");
      if (pDigits.endsWith(qDigits)) {
        tryBest({ score: 0.96, matchType: "exact", reason: `Phone ends with ${qDigits}` });
      }
    }

    if (best && best.score >= minScore) {
      // Slight preference for direct personal user chats over channels/bots
      const typeBonus = contact.type === "user" ? 0.025 : contact.type === "group" ? 0.005 : -0.02;
      const finalScore = Math.min(1, best.score + typeBonus);
      scored.push({
        contact,
        score: Number(finalScore.toFixed(3)),
        confidence: Math.round(finalScore * 100),
        matchType: best.matchType,
        reason: best.reason
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || (b.contact.interactionCount || 0) - (a.contact.interactionCount || 0));
  const matches = scored.slice(0, limit);
  const best = matches[0] || null;
  const second = matches[1] || null;

  let status = "not_found";
  if (best) {
    const gap = second ? best.score - second.score : 1;
    const isExactish = best.matchType === "exact" || best.matchType === "alias" || best.matchType === "username";
    if (isExactish && gap >= 0.06) {
      status = "exact_unique";
    } else if (second && second.score >= 0.7 && gap < 0.08) {
      status = "ambiguous";
    } else if (best.score >= 0.62) {
      status = isExactish ? "exact_unique" : "fuzzy_confirm";
    } else {
      status = "fuzzy_confirm";
    }
  }

  return { query: String(rawQuery || "").trim(), status, matches, best };
}

function cleanMessagePayload(raw) {
  return String(raw || "")
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .replace(/\s+(?:on|pe|par)\s+(?:telegram|tg)\s*$/i, "")
    .replace(/\s+(?:bhej(?:\s*(?:o|do|de|na|dena))?|send\s+kar(?:\s*(?:o|do|de|na|dena))?|bol(?:\s*(?:o|do|de|na|dena))?|likh(?:\s*(?:o|do|de|na|dena))?|kah(?:\s*(?:o|do|de|na|dena))?|msg\s+kar(?:\s*(?:o|do|de|na))?|message\s+kar(?:\s*(?:o|do|de|na))?)\s*$/i, "")
    .trim();
}

function cleanRecipientCandidate(raw) {
  const s = String(raw || "")
    .trim()
    .replace(/^["'“”@]+|["'“”]+$/g, "")
    .replace(/^(?:telegram|tg)\s+(?:pe|par|on|user|friend|contact)\s+/i, "")
    .replace(/^(?:mere|meri|my)\s+(?:friend|dost|contact)\s+/i, "")
    .replace(/\s+(?:on|in)\s+(?:telegram|tg)$/i, "")
    .trim();
  const norm = normalizePersonText(s);
  if (!norm || STOP_NAMES.has(norm) || norm.length > 48) return "";
  return s;
}

/**
 * Parses natural English & Hinglish Telegram chat commands.
 * Returns null if the message is not a Telegram command.
 */
export function parseTelegramChatIntent(message, opts = {}) {
  const text = String(message || "").trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  const connectorSelected = Boolean(opts.connectorSelected);
  const hasTgWord = /\b(telegram|tg)\b/i.test(lower) || connectorSelected;
  const telegramConnected = Boolean(opts.telegramConnected);

  // Explicit sync contacts / friends
  if (hasTgWord && /\b(sync|refresh|reload|update)\b/i.test(lower) && /\b(friend|friends|contact|contacts|chat|chats|list|dialog|dialogs)\b/i.test(lower)) {
    return { action: "sync_contacts" };
  }

  // List friends / contacts / chats
  if (hasTgWord && /\b(friends?|contacts?|chats?|dialogs?|list|dost|connected\s+list)\b/i.test(lower) && !/\b(send|bhej|bol|msg|message\s+to|messages?\s+from|last\s+messages?|history|search|dhoondh|find|who\s+is)\b/i.test(lower)) {
    return { action: "list_contacts" };
  }

  // Profile / me (don't confuse "saved messages" with profile)
  if (hasTgWord && /\b(profile|whoami|my\s+account|mera\s+account)\b/i.test(lower) && !/\b(send|bhej|bol|message|saved)\b/i.test(lower)) {
    return { action: "get_me" };
  }

  // Saved Messages send / read (bridge v4 natively resolves "me")
  if (hasTgWord && /\bsaved\s+messages?\b/i.test(lower)) {
    const saveSend = text.match(/(?:saved\s+messages?)\s*(?:me|mein|pe|par|:|-)?\s*(?:save|send|bhej\w*|likh\w*)?\s*[:\-]?\s*(.+)$/i);
    if (/\b(read|show|check|dikhao|last|recent|latest)\b/i.test(lower) && !/\b(save|send|bhej|likh)\b/i.test(lower)) {
      return { action: "read_messages", recipientQuery: "me", isSavedMessages: true, explicitTelegram: true };
    }
    if (saveSend && /\b(save|send|bhej|likh)\b/i.test(lower)) {
      const cleaned = cleanMessagePayload(saveSend[1]);
      if (cleaned) return { action: "send_message", recipientQuery: "me", text: cleaned, isSavedMessages: true, explicitTelegram: true };
    }
  }

  // Search messages inside a friend's chat first (bridge v4 supports `search`)
  if (hasTgWord || telegramConnected) {
    const inChatSearch =
      text.match(/(?:telegram|tg)?\s*(?:pe|par|me|mein)?\s*([^\n]+?)\s+(?:ke|ka|ki)\s+(?:telegram\s+|tg\s+)?(?:messages?|msgs?|chat)\s+(?:me|mein)\s+["'“]?([^"'”\n]+?)["'”]?\s+(?:search|find|dhoondh\w*|dhund\w*)/i) ||
      text.match(/\bsearch\s+["'“]?([^"'”\n]+?)["'”]?\s+in\s+(?:my\s+)?([^\n]+?)(?:'s)?\s+(?:telegram|tg)\s+(?:chat|messages?)/i);
    if (inChatSearch) {
      const isQueryFirst = /^search\s+/i.test(text);
      const target = cleanRecipientCandidate(isQueryFirst ? inChatSearch[2] : inChatSearch[1]);
      const search = String(isQueryFirst ? inChatSearch[1] : inChatSearch[2]).trim();
      if (target && search && (hasTgWord || telegramConnected)) {
        return { action: "read_messages", recipientQuery: target, search, explicitTelegram: hasTgWord };
      }
    }
  }

  // Find / search a friend on Telegram
  if (hasTgWord && !/\b(?:messages?|msgs?)\s+(?:me|mein)\b/i.test(lower)) {
    const findMatch =
      text.match(/\b(?:find|search|dhoondh\w*|dhund\w*|who\s+is|check)\s+(?:my\s+friend\s+|mere\s+friend\s+|user\s+|contact\s+)?([^\n]{1,48}?)\s+(?:on|in|pe|par)\s+(?:telegram|tg)\b/i) ||
      text.match(/\b(?:telegram|tg)\s+(?:pe|par|me|mein)\s+([^\n]{1,48}?)\s+(?:ko\s+)?(?:dhoondh\w*|dhund\w*|search|find|hai\s+kya|kaun\s+hai)\b/i);
    if (findMatch) {
      const target = cleanRecipientCandidate(findMatch[1]);
      if (target) return { action: "search_contacts", query: target };
    }
  }

  // Read messages from a friend (Unicode/emoji-safe, e.g. "Nihal😈😈 Jaiswal")
  if (hasTgWord || telegramConnected) {
    const readPatterns = [
      /(?:telegram|tg)\s+(?:pe|par|ke|ka|ki|me|mein)\s+([^\n]{1,56}?)\s+(?:ke|ka|ki|se)\s+(?:last\s+|recent\s+|latest\s+|naye\s+|new\s+)?(?:messages?|msgs?|chats?)/i,
      /^([^\n]{1,56}?)\s+(?:ke|ka|ki)\s+(?:last\s+|recent\s+|latest\s+)?(?:telegram|tg)\s+(?:messages?|msgs?|chats?)/i,
      /(?:show|read|check|get|fetch|dikhao|batao)\s+(?:last\s+|recent\s+|latest\s+)?(?:telegram|tg\s+)?(?:messages?|msgs?|chat)\s+(?:from|with|of)\s+([^\n]{1,56}?)(?:\s+(?:on|in)\s+(?:telegram|tg))?$/i
    ];
    for (const rx of readPatterns) {
      const m = text.match(rx);
      if (m && (hasTgWord || /\b(last|recent|latest|messages?|msgs?)\b/i.test(lower))) {
        const target = cleanRecipientCandidate(m[1]);
        if (target && !/\b(my|mera|meri|mere|all|unread)\b/i.test(target)) {
          return { action: "read_messages", recipientQuery: target, explicitTelegram: hasTgWord };
        }
      }
    }
  }

  // Negation guard: NEVER turn "mat bhejo" / "don't send" / "nahi bhejna" into a send_message command!
  const isNegatedSend =
    /\b(?:don'?t|do\s+not|never|stop|cancel|avoid)\s+(?:send|text|dm|msg|message)\b/i.test(lower) ||
    /\b(?:mat|nahi|nhi|na|naa|nakko)\s+(?:bhej\w*|send|bol\w*|likh\w*|msg|message)\b/i.test(lower) ||
    /\b(?:message|msg|text)\s+(?:mat|nahi|nhi|na)\s+(?:bhej\w*|send|kar\w*)\b/i.test(lower) ||
    /(?:मत|नहीं|न)\s*(?:भेज|बोल|लिख)/i.test(text);

  if (isNegatedSend) return null;

  if (opts.hasAttachment) {
    const mediaSendPatterns = [
      /\b(?:send|share|forward|upload|attach)\s+(?:(?:this|that|it|the|attached|selected)\s+){0,2}(?:(?:photo|image|picture|file|document|attachment|video|pdf|docx|xlsx|csv|zip)\s+|[\w.-]+\.(?:pdf|docx|xlsx|csv|zip)\s+)?(?:to|with)\s+([^\n]+?)(?:\s+(?:on|via|in)\s+(?:telegram|tg))?[.!?\s]*$/i,
      /^(?:(?:is|ye|yeh|this|the|attached|selected)\s+)?(?:photo|image|picture|file|document|attachment|video|pdf|docx|xlsx|csv|zip)\s+(?:ko\s+)?(?:telegram|tg)\s+(?:pe|par|me|mein)\s+([^\n]{1,56}?)\s+(?:ko|को)\s+(?:bhej\w*(?:\s+(?:do|de|dena|na))?|send(?:\s+kar)?(?:\s+(?:do|de|dena|na))?|share)[.!?\s]*$/i,
      /(?:telegram|tg)\s+(?:pe|par|me|mein)\s+([^\n]{1,56}?)\s+(?:ko|को)\s+(?:(?:yeh|ye|this|that|it|attached|selected|meri|mera|is)\s+)?(?:photo|image|picture|file|document|attachment|video)?\s*(?:bhej\w*(?:\s+(?:do|de|dena|na))?|send(?:\s+kar)?(?:\s+(?:do|de|dena|na))?|share)[.!?\s]*$/i,
      /([^\n]{1,56}?)\s+(?:ko|to)\s+(?:(?:yeh|ye|this|that|it|attached|selected)\s+)?(?:photo|image|picture|file|document|attachment|video)\s+(?:bhej\w*(?:\s+(?:do|de|dena|na))?|send(?:\s+kar)?(?:\s+(?:do|de|dena|na))?|share)[.!?\s]*$/i
    ];
    for (const rx of mediaSendPatterns) {
      const m = text.match(rx);
      if (!m) continue;
      const recipientQuery = cleanRecipientCandidate(m[1]);
      if (recipientQuery) return { action: "send_file", recipientQuery, explicitTelegram: hasTgWord };
    }
  }

  // Send message (English + Hinglish + Devanagari patterns, Unicode/emoji-safe)
  const sendPatterns = [
    // "Telegram pe Anju ko hi bol do" / "tg pe Nihal😈😈 ko message bhejo: kal milte hai" / "Telegram pe निहाल को hello bhejo"
    /(?:telegram|tg)\s+(?:pe|par|me|mein)\s+(?:mere\s+friend\s+|my\s+friend\s+)?([^\n]{1,56}?)\s+(?:ko|को)\s+(?:message|msg|text)?\s*(?:bhej(?:o|do|de|na)?|send\s+kar(?:o|do|de)?|bol(?:o|do|de)?|likh(?:o|do|de)?|kah(?:o|do|de)?)?\s*[:\-]?\s*(.+)$/i,
    // "Anju ko telegram pe hi bol do"
    /^(?:mere\s+friend\s+|my\s+friend\s+)?([^\n]{1,56}?)\s+(?:ko|को)\s+(?:telegram|tg)\s+(?:pe|par|me|mein)\s+(?:message|msg|text)?\s*[:\-]?\s*(.+)$/i,
    // "message Anju on telegram saying kal milte hai" / "send hi to Anuj on tg"
    /\b(?:send|text|dm|msg|message)\s+(?:a\s+message\s+)?(.+?)\s+(?:to)\s+([^\n]{1,56}?)\s+(?:on|via|in)\s+(?:telegram|tg)\b/i,
    /\b(?:dm|text|msg|message|tell)\s+([^\n]{1,56}?)\s+(?:on|via|in)\s+(?:telegram|tg)\s*(?:saying|that|:|-)?\s*(.+)$/i,
    // "Anju ko message bhejo: hello" (only when Telegram is connected — resolved strictly against synced friends)
    ...(telegramConnected ? [
      /^(?:mere\s+friend\s+|my\s+friend\s+)?([^\n]{1,48}?)\s+(?:ko|को)\s+(?:message|msg|text)\s+(?:bhej(?:o|do|de|na)?|send\s+kar(?:o|do|de)?)\s*[:\-]?\s*(.+)$/i,
      /^(?:mere\s+friend\s+|my\s+friend\s+)?([^\n]{1,48}?)\s+(?:ko|को)\s+["'“](.+?)["'”]\s*(?:bhej(?:o|do|de)?|bol(?:o|do|de)?|send\s+kar(?:o|do)?)?$/i
    ] : [])
  ];

  for (let i = 0; i < sendPatterns.length; i++) {
    const m = text.match(sendPatterns[i]);
    if (!m) continue;
    const isTextFirst = i === 2;
    const rawRec = isTextFirst ? m[2] : m[1];
    const rawBody = isTextFirst ? m[1] : m[2];
    const recipientQuery = cleanRecipientCandidate(rawRec);
    const messageText = cleanMessagePayload(rawBody);
    // Reject dangling negation words as payload
    if (/^(?:mat|nahi|nhi|na)$/i.test(messageText)) continue;
    if (recipientQuery && messageText) {
      return { action: "send_message", recipientQuery, text: messageText, explicitTelegram: hasTgWord };
    }
    if (recipientQuery && !messageText) {
      return { action: "send_message", recipientQuery, text: "", explicitTelegram: hasTgWord };
    }
  }

  return null;
}
