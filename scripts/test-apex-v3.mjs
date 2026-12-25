import test from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";

import {
  calcEmi,
  calcSip,
  calcGst,
  calcIndiaTax,
  calcGoalSip,
  explainCronNextRuns,
  handleDevTools,
  handleAnswerFeedback,
  handleRouterInsights,
  handlePromptTemplates,
  handleFocusSession,
  buildSmartNextActions
} from "../features/apex-upgrades.js";
import { handleDocExport } from "../features/media-doc-pro.js";
import { NEXUS_CAPABILITY_REGISTRY, detectStrongCapabilityHint } from "../features/tool-discovery.js";
import { buildFeaturesManifest, renderWebConsoleHtml } from "../features/council-cards-app.js";

function makeMockKV() {
  const store = new Map();
  return {
    async get(key, opts) {
      if (!store.has(key)) return null;
      const val = store.get(key);
      if (opts?.type === "json") return JSON.parse(val);
      if (opts?.type === "arrayBuffer") return Buffer.from(val);
      return val;
    },
    async put(key, val) {
      if (val instanceof Uint8Array || Buffer.isBuffer(val)) {
        store.set(key, Buffer.from(val));
      } else {
        store.set(key, typeof val === "string" ? val : JSON.stringify(val));
      }
    },
    async delete(key) { store.delete(key); },
    _store: store
  };
}

function readZipEntryText(buf, targetName) {
  const data = Buffer.from(buf);
  let off = 0;
  while (off + 30 <= data.length && data.readUInt32LE(off) === 0x04034b50) {
    const method = data.readUInt16LE(off + 8);
    const compSize = data.readUInt32LE(off + 18);
    const nameLen = data.readUInt16LE(off + 26);
    const extraLen = data.readUInt16LE(off + 28);
    const name = data.subarray(off + 30, off + 30 + nameLen).toString("utf8");
    const bodyStart = off + 30 + nameLen + extraLen;
    const body = data.subarray(bodyStart, bodyStart + compSize);
    if (name === targetName) {
      return method === 8 ? inflateRawSync(body).toString("utf8") : body.toString("utf8");
    }
    off = bodyStart + compSize;
  }
  return null;
}

test("India finance calculators return exact deterministic math", () => {
  const emi = calcEmi({ principal: 1000000, annualRate: 8.5, tenureMonths: 120 });
  assert.equal(emi.type, "emi");
  assert.ok(emi.monthlyEmiInr >= 12395 && emi.monthlyEmiInr <= 12405, `unexpected EMI ${emi.monthlyEmiInr}`);
  assert.equal(emi.totalPaymentInr > emi.principalInr, true);

  const sip = calcSip({ monthlyInvestment: 10000, annualReturn: 12, years: 10, inflationPercent: 6 });
  assert.equal(sip.totalInvestedInr, 1200000);
  assert.ok(sip.futureValueInr > 2250000 && sip.futureValueInr < 2400000);
  assert.ok(sip.inflationAdjustedValueInr < sip.futureValueInr);

  const gstEx = calcGst({ amount: 1000, rate: 18, inclusive: false });
  assert.equal(gstEx.totalAmountInr, 1180);
  assert.equal(gstEx.cgstInr, 90);
  assert.equal(gstEx.sgstInr, 90);

  const gstIn = calcGst({ amount: 1180, rate: 18, inclusive: true });
  assert.equal(gstIn.baseAmountInr, 1000);
  assert.equal(gstIn.gstAmountInr, 180);

  // Salaried ₹12.75L -> ₹12L taxable -> zero tax under New Regime Sec 87A
  const taxZero = calcIndiaTax({ annualIncome: 1275000 });
  assert.equal(taxZero.newRegime.totalTaxWithCessInr, 0);
  assert.equal(taxZero.recommendedRegime, "new");

  // Marginal relief just above ₹12L taxable (₹12.85L gross -> ₹12.10L taxable -> base tax capped at ₹10k)
  const taxRelief = calcIndiaTax({ annualIncome: 1285000 });
  assert.equal(taxRelief.newRegime.totalTaxWithCessInr, Math.round(10000 * 1.04));

  const goal = calcGoalSip({ targetCorpus: 1000000, annualReturn: 12, years: 5 });
  assert.ok(goal.requiredMonthlySipInr > 11000 && goal.requiredMonthlySipInr < 13000);
});

test("dev_tools handles JSON, Base64, JWT (unverified flag), Regex, Cron+IST, SHA-256, Timestamp, URL", async () => {
  const env = { KV: makeMockKV() };
  const auth = { userId: "apex-test-user" };

  const jf = await (await handleDevTools(env, auth, { tool: "json_format", input: '{"b":1,"a":[2,3]}' })).json();
  assert.equal(jf.result.valid, true);
  assert.equal(jf.result.keys, 2);

  const enc = await (await handleDevTools(env, auth, { tool: "base64_encode", input: "Namaste NEXUS!" })).json();
  const dec = await (await handleDevTools(env, auth, { tool: "base64_decode", input: enc.result.base64 })).json();
  assert.equal(dec.result.text, "Namaste NEXUS!");

  const hdr = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const pld = Buffer.from(JSON.stringify({ sub: "u1", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
  const jwt = await (await handleDevTools(env, auth, { tool: "jwt_decode", input: `${hdr}.${pld}.sig` })).json();
  assert.equal(jwt.result.payload.sub, "u1");
  assert.equal(jwt.result.signatureVerified, false);
  assert.equal(jwt.result.expired, false);

  const rx = await (await handleDevTools(env, auth, { tool: "regex_test", pattern: "\\d+", input: "a1 b22 c333" })).json();
  assert.equal(rx.result.count, 3);

  const cron = explainCronNextRuns("0 9 * * 1-5", 5, new Date("2026-12-24T00:00:00Z"));
  assert.equal(cron.nextRuns.length, 5);
  assert.match(cron.nextRuns[0].ist, /IST$/);

  const sha = await (await handleDevTools(env, auth, { tool: "sha256", input: "abc" })).json();
  assert.equal(sha.result.sha256, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");

  const ts = await (await handleDevTools(env, auth, { tool: "timestamp", input: "1700000000" })).json();
  assert.equal(ts.result.unixSeconds, 1700000000);
  assert.match(ts.result.ist, /IST$/);

  const up = await (await handleDevTools(env, auth, { tool: "url_parse", input: "https://example.com/a?x=1&y=2#top" })).json();
  assert.deepEqual(up.result.params, { x: "1", y: "2" });
});

test("answer_feedback + router_insights aggregate telemetry with zero KV.list()", async () => {
  const KV = makeMockKV();
  const env = { KV };
  const auth = { userId: "apex-fb-user" };

  await handleAnswerFeedback(env, auth, { rating: "up", model: "gemini-2.5-flash", taskType: "chat", latencyMs: 800 });
  await handleAnswerFeedback(env, auth, { rating: "up", model: "gemini-2.5-flash", taskType: "chat", latencyMs: 1200 });
  await handleAnswerFeedback(env, auth, { rating: "down", model: "groq/llama-3.3-70b", taskType: "coding", latencyMs: 400 });

  const ins = await (await handleRouterInsights(env, auth, { days: 7 })).json();
  assert.equal(ins.totalVotes, 3);
  assert.equal(ins.overallSatisfaction, 67);
  assert.equal(ins.recommendedProvider, "NEXUS Core");
  const core = ins.providers.find((p) => p.provider === "NEXUS Core");
  assert.equal(core.winRate, 100);
  assert.equal(core.avgLatencyMs, 1000);

  const adminIns = await (await handleRouterInsights(env, { ...auth, isVerifiedAdmin: true }, { days: 7 })).json();
  assert.equal(adminIns.recommendedProvider, "gemini");
  const gem = adminIns.providers.find((p) => p.provider === "gemini");
  assert.equal(gem.winRate, 100);
  assert.equal(gem.avgLatencyMs, 1000);
});

test("focus_session tracks start/complete/streak and prompt_templates filters cleanly", async () => {
  const KV = makeMockKV();
  const env = { KV };
  const auth = { userId: "apex-focus-user" };

  const st = await (await handleFocusSession(env, auth, { op: "start", minutes: 30, label: "Ship Apex" })).json();
  assert.equal(st.active.minutes, 30);

  const done = await (await handleFocusSession(env, auth, { op: "complete" })).json();
  assert.equal(done.stats.totalSessions, 1);
  assert.equal(done.stats.totalMinutes, 30);
  assert.equal(done.stats.streakDays, 1);

  const all = await handlePromptTemplates({}).json();
  assert.equal(all.total, 12);
  const coding = await handlePromptTemplates({ category: "coding" }).json();
  assert.ok(coding.total >= 2);
});

test("doc_export auto-parses KV/CSV into numeric .xlsx with =SUM formula", async () => {
  const KV = makeMockKV();
  const env = { KV };
  const auth = { userId: "apex-doc-user" };

  const kvRes = await (await handleDocExport(env, auth, {
    format: "xlsx",
    title: "Monthly Budget",
    content: "Rent: 18000\nFood: 7000\nTravel: 3000"
  })).json();
  assert.equal(kvRes.success, true);
  assert.match(kvRes.downloadUrl, /\/doc\//);
  assert.ok(kvRes.base64, "xlsx base64 must be returned");
  const sheetXml1 = readZipEntryText(Buffer.from(kvRes.base64, "base64"), "xl/worksheets/sheet1.xml");
  assert.ok(sheetXml1.includes("<v>18000</v>"), "expected numeric cell 18000");
  assert.ok(sheetXml1.includes("<f>SUM(B2:B4)</f>"), "expected live =SUM(B2:B4) formula");

  const csvRes = await (await handleDocExport(env, auth, {
    format: "xlsx",
    title: "CSV Sales",
    content: "Item,Cost\nPen,10\nBook,90"
  })).json();
  assert.equal(csvRes.success, true);
  assert.ok(csvRes.base64, "csv xlsx base64 must be returned");
  const sheetXml2 = readZipEntryText(Buffer.from(csvRes.base64, "base64"), "xl/worksheets/sheet1.xml");
  assert.ok(sheetXml2.includes("<v>90</v>"), "expected numeric CSV coercion");
  assert.ok(sheetXml2.includes("<f>SUM(B2:B3)</f>"), "expected CSV =SUM(B2:B3) formula");
});

test("capability registry >= 72, strong hints fire accurately, and /app Studio JS parses cleanly", () => {
  assert.ok(NEXUS_CAPABILITY_REGISTRY.length >= 72, `expected >= 72 capabilities, got ${NEXUS_CAPABILITY_REGISTRY.length}`);

  const excelHint = detectStrongCapabilityHint("Mere monthly budget ke liye ek downloadable excel file bana do: Rent 18000, Food 7000, Travel 3000");
  assert.ok(excelHint && excelHint.args.query.includes("excel"), "excel hint must fire");

  assert.ok(detectStrongCapabilityHint("Is topic pe 2-host hinglish podcast bana do"));
  assert.ok(detectStrongCapabilityHint("10 lakh loan ki EMI kitni hogi?"));
  assert.ok(detectStrongCapabilityHint("jwt decode karo eyJhbGci..."));
  assert.equal(detectStrongCapabilityHint("What is EMI and how do banks work?"), null);

  const actions = buildSmartNextActions("general_chat", "A".repeat(300));
  assert.equal(actions.length, 4);

  const manifest = buildFeaturesManifest("https://example.com");
  assert.equal(manifest.version, "v3.1-studio");
  assert.ok(manifest.actions.apexTools.includes("smart_calc"));

  const html = renderWebConsoleHtml();
  assert.match(html, /NEXUS AI Studio/);
  assert.match(html, /id="root"/);
  assert.ok(html.length > 50000, `expected compiled React bundle, got ${html.length} bytes`);
  assert.doesNotMatch(html, /cdn\.jsdelivr|unpkg\.com|fonts\.googleapis\.com/, "Studio bundle must stay zero-CDN");
});
