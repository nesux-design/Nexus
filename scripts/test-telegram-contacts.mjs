import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  normalizeTelegramPhone,
  damerauLevenshtein,
  phoneticSkeleton,
  mergeTelegramContacts,
  fuzzyMatchTelegramContacts,
  parseTelegramChatIntent,
  syncTelegramContacts,
  setTelegramContactAlias,
  clearTelegramContacts,
  getStoredTelegramContacts
} from "../features/telegram-contacts.js";

function createMockKv() {
  const map = new Map();
  return {
    async get(key, opts) {
      if (!map.has(key)) return null;
      const val = map.get(key);
      return opts?.type === "json" ? JSON.parse(val) : val;
    },
    async put(key, val) {
      map.set(key, String(val));
    },
    async delete(key) {
      map.delete(key);
    },
    async list() {
      throw new Error("KV.list() is forbidden in telegram-contacts!");
    }
  };
}

const SAMPLE_FRIENDS = [
  { id: "101", title: "Anuj", firstName: "Anuj", username: "anuj_k", type: "user" },
  { id: "102", title: "Rahul Verma", firstName: "Rahul", lastName: "Verma", username: "rahulv", type: "user" },
  { id: "103", title: "Akash Singh", firstName: "Akash", lastName: "Singh", username: "akash_dev", type: "user" },
  { id: "104", title: "Puja Kumari", firstName: "Puja", lastName: "Kumari", username: "puja99", type: "user" },
  { id: "201", title: "Anuj Sharma", firstName: "Anuj", lastName: "Sharma", username: "anuj_sh", type: "user" },
  { id: "-10099", title: "NEXUS Builders", type: "group" }
];

test("normalizeTelegramPhone normalizes spaces, dashes, and 10-digit Indian numbers", () => {
  assert.equal(normalizeTelegramPhone("+91 98765 43210"), "+919876543210");
  assert.equal(normalizeTelegramPhone("9876543210"), "+919876543210");
  assert.equal(normalizeTelegramPhone("+1 (415) 555-0199"), "+14155550199");
});

test("damerauLevenshtein treats transposed letters 'anju' <-> 'anuj' as distance 1", () => {
  assert.equal(damerauLevenshtein("anju", "anuj"), 1);
  assert.equal(damerauLevenshtein("rauhl", "rahul"), 1);
  assert.equal(phoneticSkeleton("aakash"), phoneticSkeleton("akash"));
  assert.equal(phoneticSkeleton("pooja"), phoneticSkeleton("puja"));
});

test("fuzzyMatchTelegramContacts catches 'anju' -> 'Anuj' safely with fuzzy_confirm (never silent send!)", () => {
  const res = fuzzyMatchTelegramContacts(SAMPLE_FRIENDS, "anju");
  assert.ok(res.best, "should find a match for anju");
  assert.match(res.best.contact.title, /Anuj/);
  assert.notEqual(res.status, "exact_unique", "typo must require confirmation before sending!");
  assert.ok(res.best.confidence >= 80, `expected high confidence, got ${res.best.confidence}`);
});

test("fuzzyMatchTelegramContacts handles Hinglish phonetic typos 'aakash' -> 'Akash' and 'pooja' -> 'Puja'", () => {
  const aakash = fuzzyMatchTelegramContacts(SAMPLE_FRIENDS, "aakash");
  assert.equal(aakash.best.contact.id, "103");
  assert.notEqual(aakash.status, "exact_unique");

  const pooja = fuzzyMatchTelegramContacts(SAMPLE_FRIENDS, "pooja");
  assert.equal(pooja.best.contact.id, "104");
  assert.notEqual(pooja.status, "exact_unique");
});

test("fuzzyMatchTelegramContacts flags multiple Anuj matches as ambiguous", () => {
  const res = fuzzyMatchTelegramContacts(SAMPLE_FRIENDS, "anuj");
  assert.ok(res.matches.length >= 2);
  assert.ok(res.status === "ambiguous" || res.best.contact.id === "101");
});

test("fuzzyMatchTelegramContacts resolves exact custom alias and preserves it across re-sync", async () => {
  const env = { KV: createMockKv() };
  const s1 = await syncTelegramContacts(env, "u1", "sess", async () => ({ dialogs: SAMPLE_FRIENDS }));
  assert.equal(s1.success, true);
  assert.equal(s1.count, SAMPLE_FRIENDS.length);

  const a1 = await setTelegramContactAlias(env, "u1", "102", "bhai");
  assert.equal(a1.success, true);

  // Re-sync without alias in incoming payload — alias must survive!
  const s2 = await syncTelegramContacts(env, "u1", "sess", async () => ({ dialogs: SAMPLE_FRIENDS }));
  const rahul = s2.contacts.find((c) => c.id === "102");
  assert.deepEqual(rahul.aliases, ["bhai"]);

  const matched = fuzzyMatchTelegramContacts(s2.contacts, "bhai");
  assert.equal(matched.status, "exact_unique");
  assert.equal(matched.best.contact.id, "102");
  assert.equal(matched.best.matchType, "alias");

  await clearTelegramContacts(env, "u1");
  const after = await getStoredTelegramContacts(env, "u1");
  assert.equal(after.count, 0);
});

test("parseTelegramChatIntent parses Hinglish & English send/read/list/sync/search intents", () => {
  const send1 = parseTelegramChatIntent("Telegram pe Anju ko hi bol do");
  assert.deepEqual(send1, { action: "send_message", recipientQuery: "Anju", text: "hi", explicitTelegram: true });

  const send2 = parseTelegramChatIntent("tg pe Anuj ko message bhejo: kal milte hai");
  assert.deepEqual(send2, { action: "send_message", recipientQuery: "Anuj", text: "kal milte hai", explicitTelegram: true });

  const send3 = parseTelegramChatIntent("Anju ko telegram pe hello bhejo");
  assert.deepEqual(send3, { action: "send_message", recipientQuery: "Anju", text: "hello", explicitTelegram: true });

  const send4 = parseTelegramChatIntent("send good morning to Rahul on telegram");
  assert.deepEqual(send4, { action: "send_message", recipientQuery: "Rahul", text: "good morning", explicitTelegram: true });

  const send5 = parseTelegramChatIntent("message Anju on telegram saying kal milte hai");
  assert.equal(send5.action, "send_message");
  assert.equal(send5.recipientQuery, "Anju");
  assert.match(send5.text, /kal milte hai/i);

  const read1 = parseTelegramChatIntent("Telegram pe Anju ke last messages dikhao");
  assert.equal(read1.action, "read_messages");
  assert.equal(read1.recipientQuery, "Anju");

  const list1 = parseTelegramChatIntent("mere telegram friends dikhao");
  assert.equal(list1.action, "list_contacts");

  const sync1 = parseTelegramChatIntent("sync my telegram contacts");
  assert.equal(sync1.action, "sync_contacts");

  const search1 = parseTelegramChatIntent("find Anju on telegram");
  assert.equal(search1.action, "search_contacts");
  assert.equal(search1.query, "Anju");

  // Implicit send (no "telegram") only parses when connected
  assert.equal(parseTelegramChatIntent("Anju ko message bhejo: hello", { telegramConnected: false }), null);
  assert.equal(parseTelegramChatIntent("Anju ko message bhejo: hello", { telegramConnected: true }).action, "send_message");
});

test("Telegram file-send intent uses an attached file only for explicit send requests", () => {
  const cases = [
    ["Send this photo to Rahul on Telegram", {}, "Rahul"],
    ["Send the attached file to Anuj", { connectorSelected: true }, "Anuj"],
    ["Send report.pdf to Rahul", { connectorSelected: true }, "Rahul"],
    ["Is file ko telegram pe Akhil Jaiswal ko bhej de", {}, "Akhil Jaiswal"],
    ["Ye PDF ko Telegram pe Rahul ko bhej do", {}, "Rahul"],
    ["Telegram pe Anuj ko ye photo bhej do", {}, "Anuj"],
    ["Telegram par Rahul ko file bhejo", {}, "Rahul"],
    ["Send the attached document to Anuj", { connectorSelected: true }, "Anuj"]
  ];
  for (const [message, options, recipient] of cases) {
    const intent = parseTelegramChatIntent(message, { ...options, hasAttachment: true, telegramConnected: true });
    assert.equal(intent?.action, "send_file", message);
    assert.equal(intent?.recipientQuery, recipient, message);
  }

  assert.equal(
    parseTelegramChatIntent("Analyze this photo for Rahul on Telegram", { hasAttachment: true, telegramConnected: true }),
    null
  );
  assert.equal(
    parseTelegramChatIntent("Don't send this file to Rahul on Telegram", { hasAttachment: true, telegramConnected: true }),
    null
  );
  assert.equal(
    parseTelegramChatIntent("Send this photo to Rahul on Telegram", { telegramConnected: true })?.action,
    "send_message",
    "without an actual file attachment, preserve text-message parsing"
  );
});

test("mergeTelegramContacts preserves aliases even when contact falls out of top dialogs", () => {
  const prev = [{ id: "999", title: "Bestie", aliases: ["bestie"], type: "user", interactionCount: 3 }];
  const merged = mergeTelegramContacts(prev, SAMPLE_FRIENDS);
  assert.ok(merged.contacts.some((c) => c.id === "999"));
});

test("bridge v4 /find schema (chatId, name, phoneLast4, group/channel), Saved Messages, and message search work", () => {
  const v4Find = [{ chatId: "777", name: "Rohit Kumar", username: "rohit_k", phoneLast4: "4321", type: "user" }];
  const v4Group = [{ chatId: "-10055", name: "Dev Team", type: "group/channel" }];
  const merged = mergeTelegramContacts([], [...v4Find, ...v4Group], "contacts+dialogs");
  const rohit = merged.contacts.find((c) => c.id === "777");
  assert.equal(rohit.title, "Rohit Kumar");
  assert.equal(rohit.phoneLast4, "4321");
  const grp = merged.contacts.find((c) => c.id === "-10055");
  assert.equal(grp.type, "group");

  const savedSend = parseTelegramChatIntent("Telegram saved messages me save karo: wifi pass 1234");
  assert.equal(savedSend.isSavedMessages, true);
  assert.equal(savedSend.action, "send_message");
  assert.equal(savedSend.recipientQuery, "me");

  const savedRead = parseTelegramChatIntent("show my telegram saved messages");
  assert.equal(savedRead.isSavedMessages, true);
  assert.equal(savedRead.action, "read_messages");

  const msgSearch = parseTelegramChatIntent("Telegram pe Anju ke messages me wifi search karo");
  assert.equal(msgSearch.action, "read_messages");
  assert.equal(msgSearch.recipientQuery, "Anju");
  assert.equal(msgSearch.search, "wifi");
});

test("parseTelegramChatIntent handles emoji and Unicode contact names like 'Nihal😈😈 Jaiswal'", () => {
  const readEmoji = parseTelegramChatIntent("Telegram pe Nihal😈😈 Jaiswal ke last messages dikhao");
  assert.ok(readEmoji, "must parse emoji contact name for read_messages");
  assert.equal(readEmoji.action, "read_messages");
  assert.equal(readEmoji.recipientQuery, "Nihal😈😈 Jaiswal");
  assert.equal(readEmoji.explicitTelegram, true);

  const sendEmoji = parseTelegramChatIntent("Telegram pe Nihal😈😈 Jaiswal ko hi bol do");
  assert.ok(sendEmoji, "must parse emoji contact name for send_message");
  assert.equal(sendEmoji.action, "send_message");
  assert.equal(sendEmoji.recipientQuery, "Nihal😈😈 Jaiswal");
  assert.equal(sendEmoji.text, "hi");

  const searchEmoji = parseTelegramChatIntent("Telegram pe Nihal😈😈 Jaiswal ke messages me link search karo");
  assert.ok(searchEmoji, "must parse emoji contact name for in-chat search");
  assert.equal(searchEmoji.action, "read_messages");
  assert.equal(searchEmoji.recipientQuery, "Nihal😈😈 Jaiswal");
  assert.equal(searchEmoji.search, "link");
});

test("telegram-contacts.js uses zero KV.list() and zero competitor brand names", () => {
  const src = fs.readFileSync(new URL("../features/telegram-contacts.js", import.meta.url), "utf8");
  const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.equal(/\.list\s*\(/.test(codeOnly), false, "Must never call KV.list()");
  assert.equal(/\b(chatgpt|openai|claude|anthropic|grok|xai|gemini|codex|antigravity)\b/i.test(src), false, "No competitor names allowed");
});
