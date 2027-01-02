import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  buildRollingConversationSummary,
  mergeConversationHistory,
  normalizeConversationHistory
} from "../features/claude-memory-skills.js";

const workerSrc = fs.readFileSync(new URL("../worker.ts", import.meta.url), "utf8");
const wranglerSrc = fs.readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");

function extractFn(name, nextMarker, deps = {}) {
  const start = workerSrc.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `Missing function ${name}`);
  const end = workerSrc.indexOf(nextMarker, start);
  assert.ok(end > start, `Missing end marker for ${name}`);
  const depNames = Object.keys(deps);
  const depVals = Object.values(deps);
  return new Function(...depNames, `${workerSrc.slice(start, end)}; return ${name};`)(...depVals);
}

const stripTextForTts = extractFn("stripTextForTts", "__name(stripTextForTts");
const splitIntoSentences = extractFn("splitIntoSentences", "__name(splitIntoSentences", { stripTextForTts });
const summarizeForSpeech = extractFn("summarizeForSpeech", "__name(summarizeForSpeech", { stripTextForTts });
const detectVoiceControlIntent = extractFn("detectVoiceControlIntent", "__name(detectVoiceControlIntent");
const smartContextWindow = extractFn("smartContextWindow", "__name(smartContextWindow");

test("Memory 3-turn retention, 2000-char limit, unmatched append & rolling summary", () => {
  const longText = "a".repeat(1800);
  const norm = normalizeConversationHistory([{ role: "user", content: longText }], { maxChars: 2000 });
  assert.equal(norm[0].content.length, 1800);

  const saved = Array.from({ length: 26 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `turn-${i}` }));
  const turn3 = [{ role: "user", content: "What did I say in turn-0?" }];
  const merged = mergeConversationHistory(saved, turn3, { maxChars: 2000, appendUnmatched: true });
  assert.equal(merged.length, 27);
  assert.equal(merged[0].content, "turn-0");
  assert.equal(merged.at(-1).content, "What did I say in turn-0?");

  const summary = buildRollingConversationSummary([...saved, ...turn3]);
  assert.match(summary, /turn-0/);
  assert.match(summary, /Earlier conversation summary/);
});

test("smartContextWindow always keeps first 2 and last 12 messages regardless of score", () => {
  const msgs = Array.from({ length: 30 }, (_, i) => ({ user: `q${i}`, assistant: `a${i}`, importance: i < 2 ? 0.1 : i >= 18 ? 0.1 : 0.9 }));
  const picked = smartContextWindow(msgs, 18);
  assert.equal(picked[0].user, "q0");
  assert.equal(picked[1].user, "q1");
  assert.equal(picked.at(-1).user, "q29");
  assert.equal(picked.at(-12).user, "q18");
});

test("Voice TTS sanitizer keeps Hindi Devanagari and strips markdown/emojis/code", () => {
  const out = stripTextForTts("**नमस्ते!** ```js\nconsole.log(1)\n``` ✅ https://example.com");
  assert.match(out, /नमस्ते/);
  assert.doesNotMatch(out, /console\.log|https:\/\/|✅|\*\*/);
});

test("splitIntoSentences handles Hindi danda and merges short fragments", () => {
  const parts = splitIntoSentences("नमस्ते। आज मौसम बहुत सुहावना है और धूप निकली है! क्या आप बाहर जा रहे हैं?");
  assert.ok(parts.length >= 2);
  assert.ok(parts.every((p) => p.length >= 10));
});

test("summarizeForSpeech never reads code blocks or >150-word walls aloud", () => {
  const codeReply = "Here is the script:\n```python\nfor i in range(100):\n  print(i)\n```";
  assert.doesNotMatch(summarizeForSpeech(codeReply, "en"), /range\(100\)|print/);
  const longReply = Array.from({ length: 200 }, (_, i) => `word${i}`).join(" ");
  const spoken = summarizeForSpeech(longReply, "en");
  assert.ok(spoken.length < 300);
  assert.match(spoken, /screen/i);
});

test("detectVoiceControlIntent prioritizes emergency, handles switch/quiet/output, ignores bare thanks for hangup", () => {
  assert.equal(detectVoiceControlIntent("Someone is having a heart attack").type, "emergency");
  assert.match(detectVoiceControlIntent("bachao bahut khoon beh raha hai").reply, /112/);
  assert.equal(detectVoiceControlIntent("be quiet for 3 minutes").type, "quiet");
  assert.equal(detectVoiceControlIntent("be quiet for 3 minutes").minutes, 3);
  assert.equal(detectVoiceControlIntent("just show me the text").textOnly, true);
  assert.equal(detectVoiceControlIntent("switch to Hindi").lang, "hi");
  assert.equal(detectVoiceControlIntent("thanks a lot!").type, "normal");
  assert.equal(detectVoiceControlIntent("goodbye").type, "hangup");
});

test("Worker observability and streaming voice route are wired", () => {
  assert.match(wranglerSrc, /\[observability\][\s\S]*enabled\s*=\s*true/);
  assert.match(workerSrc, /eleven_flash_v2_5/);
  assert.match(workerSrc, /path === "\/voice\/stream"/);
  assert.match(workerSrc, /resolveStableSessionId\(/);
  assert.match(workerSrc, /\[memory_turn\]/);
  assert.match(workerSrc, /\[voice_timing\]/);
});
