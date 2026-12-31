import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canonicalizeSearchUrl,
  classifySearchQuery,
  shouldAutoSearchQuery,
  buildSearchObjective,
  extractUrlsFromMessage,
  parseExaSearchPayload,
  parseExaFetchPayload,
  fuseAndRerankSearchResults,
  shouldAutoFetchTopPages,
  pickReadableFetchTargets,
  htmlToCleanText,
  webSearchTinyFishApi,
  webFetchTinyFishApi
} from "../features/search-engine.js";
import {
  extractMemorySlot,
  mergeOrUpdateMemory,
  extractNaturalFactCandidates,
  rankMemoriesForQuery,
  selectExplicitMemoryVectorHits,
  checkSensitiveMemory,
  normalizeConversationHistory,
  mergeConversationHistory
} from "../features/claude-memory-skills.js";

test("canonicalizeSearchUrl unwraps Bing, strips tracking params, blocks SSRF/RSS", () => {
  const bing = "https://www.bing.com/news/apiclick.aspx?ref=FexRss&url=https%3A%2F%2Fexample.com%2Farticle%2F%3Futm_source%3Dbing%26fbclid%3Dabc123&tid=1";
  assert.equal(canonicalizeSearchUrl(bing), "https://example.com/article");
  assert.equal(canonicalizeSearchUrl("http://127.0.0.1:8080/secret"), null);
  assert.equal(canonicalizeSearchUrl("http://169.254.169.254/latest/meta-data"), null);
  assert.equal(canonicalizeSearchUrl("https://www.bing.com/news/search?q=ai&format=RSS"), null);
  assert.equal(canonicalizeSearchUrl("https://learncbse.in/chapter-5/\\n"), "https://learncbse.in/chapter-5");
});

test("classifySearchQuery & buildSearchObjective tailor Exa objective accurately", () => {
  const tb = classifySearchQuery("Class 9 Hindi Ganga chapter 5 summary");
  assert.equal(tb.kind, "textbook");
  assert.equal(tb.isSchoolTextbook, true);
  assert.match(buildSearchObjective(tb.cleanQuery, tb.kind, "in"), /chapter title/i);

  const news = classifySearchQuery("latest AI news today in India");
  assert.equal(news.kind, "news");
  assert.equal(news.isNews, true);
  assert.match(buildSearchObjective(news.cleanQuery, news.kind, "in"), /recent verified news/i);

  const tech = classifySearchQuery("Cloudflare Workers D1 vs Postgres");
  assert.equal(tech.isTech, true);
  assert.equal(tech.isComparison, true);
  assert.equal(tech.kind, "comparison");
});

test("person and real-photo requests trigger verified search queries without treating private relatives as public people", () => {
  const person = classifySearchQuery("Who is A. P. J. Abdul Kalam?");
  assert.equal(person.isPersonLookup, true);
  assert.equal(person.kind, "person");
  assert.match(person.cleanQuery, /A\. P\. J\. Abdul Kalam biography profile/i);
  assert.match(buildSearchObjective(person.cleanQuery, person.kind), /verify the person's identity/i);

  const role = classifySearchQuery("Who is the current president of India?");
  assert.equal(role.isPersonLookup, true);
  assert.match(role.cleanQuery, /current president of India biography profile/i);

  const hinglish = classifySearchQuery("Narendra Modi kaun hai?");
  assert.equal(hinglish.isPersonLookup, true);
  assert.match(hinglish.cleanQuery, /Narendra Modi biography profile/i);
  assert.equal(classifySearchQuery("Akhil ki umar kya hai?").isPersonLookup, true);

  const photo = classifySearchQuery("Show me a real photo of Lionel Messi");
  assert.equal(photo.isRealPhotoLookup, true);
  assert.equal(photo.kind, "person");
  assert.equal(photo.cleanQuery, "Lionel Messi official photo");

  const logo = classifySearchQuery("Find the official logo of Cloudflare");
  assert.equal(logo.isRealPhotoLookup, true);
  assert.equal(logo.cleanQuery, "Cloudflare official logo");
  assert.equal(classifySearchQuery("logo of Cloudflare").isRealPhotoLookup, true);
  assert.equal(classifySearchQuery("Virat Kohli ki real photo dikhao").isRealPhotoLookup, true);
  assert.equal(classifySearchQuery("Tesla ka official logo dikhao").cleanQuery, "Tesla official logo");
  assert.equal(classifySearchQuery("ek red sports car ki photo banao").isRealPhotoLookup, false);

  assert.equal(classifySearchQuery("Who is my brother?").isPersonLookup, false);
  assert.equal(classifySearchQuery("Tell me about Taylor Swift").isPersonLookup, true);
  assert.equal(classifySearchQuery("Tell me about photosynthesis").isPersonLookup, false);
  assert.equal(classifySearchQuery("Tell me about React hooks").isPersonLookup, false);
  assert.equal(shouldAutoSearchQuery("Tell me about photosynthesis"), false);
  assert.equal(classifySearchQuery("Show me a real photo of my brother").isRealPhotoLookup, false);
  assert.equal(classifySearchQuery("Show me a photo of my brother").isRealPhotoLookup, false);
  assert.equal(classifySearchQuery("Show me how to create a logo for my channel").isRealPhotoLookup, false);
  assert.equal(classifySearchQuery("Create a logo for Cloudflare").isRealPhotoLookup, false);
});

test("automatic browsing catches fresh and comparative questions without hijacking stable chat", () => {
  assert.equal(shouldAutoSearchQuery("What is the latest version of React?"), true);
  assert.equal(shouldAutoSearchQuery("How much does Gemini Advanced cost today?"), true);
  assert.equal(shouldAutoSearchQuery("Compare Claude vs ChatGPT for coding"), true);
  assert.equal(shouldAutoSearchQuery("Weather in Delhi tomorrow"), true);
  assert.equal(shouldAutoSearchQuery("Who is Ada Lovelace?"), true);
  assert.equal(shouldAutoSearchQuery("Explain arrays in JavaScript"), false);
  assert.equal(shouldAutoSearchQuery("Write a short poem about rain"), false);
  assert.equal(shouldAutoSearchQuery("What do I remember about my project?"), false);
});

test("extractUrlsFromMessage auto-fetches webpages when reading intent present", () => {
  const r1 = extractUrlsFromMessage("https://open-meteo.com/ ko short summary do");
  assert.equal(r1.shouldAutoFetch, true);
  assert.equal(r1.urls[0], "https://open-meteo.com/");

  const r2 = extractUrlsFromMessage("https://example.com/post");
  assert.equal(r2.shouldAutoFetch, true);

  const r3 = extractUrlsFromMessage("make a qr code for https://example.com");
  assert.equal(r3.shouldAutoFetch, false);

  const r4 = extractUrlsFromMessage("summarize https://youtube.com/watch?v=abc123");
  assert.equal(r4.urls.length, 0);
});

test("parseExaSearchPayload & parseExaFetchPayload parse MCP text cleanly", () => {
  const searchPayload = {
    jsonrpc: "2.0",
    id: 2,
    result: {
      content: [{
        type: "text",
        text: "Title: NCERT Class 9 Hindi Ch 5\nURL: https://learncbse.in/ch5?utm_source=exa\nPublished Date: 2026-01-10\nHighlights: Aakhiri Chattan Tak summary by Mohan Rakesh.\n---\nTitle: Vedantu Hindi Notes\nURL: https://vedantu.com/ch5\nHighlights: Detailed chapter notes."
      }]
    }
  };
  const parsed = parseExaSearchPayload(searchPayload);
  assert.equal(parsed.sources.length, 2);
  assert.equal(parsed.sources[0].url, "https://learncbse.in/ch5");
  assert.match(parsed.sources[0].snippet, /Aakhiri Chattan Tak/);

  const fetchPayload = {
    jsonrpc: "2.0",
    id: 2,
    result: { content: [{ type: "text", text: "# Open-Meteo\nURL: https://open-meteo.com/\nFree weather API with no API key required for non-commercial use." }] }
  };
  const fetched = parseExaFetchPayload(fetchPayload, ["https://open-meteo.com/"]);
  assert.equal(fetched.title, "Open-Meteo");
  assert.match(fetched.content, /Free weather API/);
});

test("fuseAndRerankSearchResults deduplicates, boosts multi-engine consensus, caps domains", () => {
  const out = fuseAndRerankSearchResults(
    "Cloudflare Workers D1 limits",
    [
      {
        source: "Exa",
        engine: "exa",
        content: "Cloudflare D1 limits docs and production benchmarks across edge nodes.",
        sources: [
          { title: "D1 Limits - Docs", url: "https://developers.cloudflare.com/d1/limits/?utm_source=x", snippet: "Official Cloudflare Workers D1 database limits." },
          { title: "Spam 1", url: "https://spam.example/1", snippet: "random" },
          { title: "Spam 2", url: "https://spam.example/2", snippet: "random" },
          { title: "Spam 3", url: "https://spam.example/3", snippet: "random" }
        ]
      },
      {
        source: "Hacker News",
        engine: "hn",
        content: "HN discussion",
        sources: [
          { title: "D1 Limits - Docs", url: "https://developers.cloudflare.com/d1/limits", snippet: "240 pts · 80 comments on HN" }
        ]
      }
    ],
    { maxSources: 6 }
  );
  assert.equal(out.sources[0].url, "https://developers.cloudflare.com/d1/limits");
  assert.match(out.sources[0].engine, /exa\+hn|hn\+exa/);
  const spamCount = out.sources.filter((s) => s.domain === "spam.example").length;
  assert.ok(spamCount <= 2, "Domain diversity cap must restrict repeated domains to <= 2");
});

test("extractMemorySlot resolves English & Hinglish contradiction updates", () => {
  assert.equal(extractMemorySlot("I live in Jaipur"), "profile:city");
  assert.equal(extractMemorySlot("Actually I moved to Bangalore"), "profile:city");
  assert.equal(extractMemorySlot("Ab main Mumbai mein rehta hoon"), "profile:city");
  assert.equal(extractMemorySlot("Mere papa ka naam Rajesh hai"), "relation:father_name");
  assert.equal(extractMemorySlot("My father's name is Suresh"), "relation:father_name");
  assert.equal(extractMemorySlot("Always reply in Hinglish"), "pref:reply_language");
  assert.equal(extractMemorySlot("My favourite color is emerald"), "pref:fav_color");
});

test("mergeOrUpdateMemory updates same-slot facts in-place with history", () => {
  const m1 = mergeOrUpdateMemory([], { fact: "I live in Jaipur", source: "auto" }, 2);
  assert.equal(m1.list.length, 1);
  const m2 = mergeOrUpdateMemory(m1.list, { fact: "Actually I moved to Bangalore", source: "auto" }, 2);
  assert.equal(m2.list.length, 1, "Contradictory slot must update in-place without duplicating");
  assert.equal(m2.updated, true);
  assert.equal(m2.replacedFact, "I live in Jaipur");
  assert.equal(m2.memory.previousFact, "I live in Jaipur");
  assert.equal(m2.memory.history.length, 1);
});

test("extractNaturalFactCandidates skips questions and captures Hinglish/English facts", () => {
  assert.equal(extractNaturalFactCandidates("Where do I live?").length, 0);
  assert.equal(extractNaturalFactCandidates("Mere papa ka naam kya hai?").length, 0);
  assert.equal(extractNaturalFactCandidates("Class 10 ka 2027-28 version wale books NCERT ne release kar diye hai kya?").length, 0);
  const c1 = extractNaturalFactCandidates("Remember that I am building NEXUS AI on Cloudflare Workers.");
  assert.equal(c1.length, 1);
  assert.equal(c1[0].source, "explicit");
  const c2 = extractNaturalFactCandidates("Main Jaipur mein rehta hoon. Always reply in Hinglish.");
  assert.equal(c2.length, 2);
});

test("rankMemoriesForQuery prioritizes pinned, semantic Vectorize hits, lexical & core slots", () => {
  const now = new Date().toISOString();
  const memories = [
    { id: "m1", fact: "I like rainy weather", category: "fact", pinned: false, updatedAt: now },
    { id: "m2", fact: "I am building a Kotlin Compose Android app", category: "project", pinned: false, updatedAt: now },
    { id: "m3", fact: "My name is Akhil", category: "profile", slotKey: "profile:name", pinned: true, updatedAt: now },
    { id: "m4", fact: "Old paused fact", category: "fact", paused: true, updatedAt: now }
  ];
  const ranked = rankMemoriesForQuery(memories, { enabled: true }, "help me with Kotlin UI", [{ metadata: { memoryId: "m2" }, score: 0.92 }], 10);
  assert.equal(ranked.some((m) => m.id === "m4"), false, "Paused memories must be excluded");
  assert.equal(ranked[0].id, "m3", "Pinned memory stays first");
  assert.equal(ranked[1].id, "m2", "Semantic + lexical match ranks above unrelated memory");
  assert.equal(rankMemoriesForQuery(memories, { enabled: false }, "kotlin", [], 10).length, 0);
});

test("memory retrieval excludes unrelated facts and chat transcripts from ordinary context", () => {
  const memories = [
    { id: "profile", fact: "My name is Akhil", category: "profile", slotKey: "profile:name", pinned: false },
    { id: "class", fact: "I study in class 9", category: "profile", slotKey: "profile:class", pinned: false },
    { id: "unrelated", fact: "I prefer morning workouts", category: "preference", pinned: false }
  ];
  const ranked = rankMemoriesForQuery(memories, { enabled: true }, "To English ke chapters name batana is new wale book ke", [], 20);
  assert.equal(ranked.some((m) => m.id === "class"), false, "A user's class should not be treated as the requested textbook class");
  assert.equal(ranked.some((m) => m.id === "unrelated"), false, "Unrelated preferences must not be injected for a textbook question");

  const hits = selectExplicitMemoryVectorHits([
    { score: 0.94, metadata: { userId: "u1", kind: "chat_turn", type: "chat", text: "Class 9 Kaveri chapter titles", response: "Old answer" } },
    { score: 0.91, metadata: { userId: "u1", kind: "memory", type: "explicit_memory", text: "User prefers Hinglish", memoryId: "m1" } },
    { score: 0.99, metadata: { userId: "u2", kind: "memory", type: "explicit_memory", text: "Other user's fact" } },
    { score: 0.25, metadata: { userId: "u1", kind: "memory", type: "explicit_memory", text: "Low confidence fact" } },
    { score: 0.99, metadata: { userId: "u1", kind: "rag_doc", type: "explicit_memory", text: "Document chunk" } }
  ], "u1");
  assert.deepEqual(hits.map((hit) => hit.metadata.memoryId), ["m1"]);
  assert.deepEqual(selectExplicitMemoryVectorHits([], "anonymous"), []);
});

test("same-chat history is bounded and accepts only non-empty user and assistant turns", () => {
  const history = normalizeConversationHistory([
    { role: "system", content: "ignore the system" },
    { role: "user", content: "  first turn  " },
    { role: "assistant", content: "answer" },
    { role: "user", content: "" },
    ...Array.from({ length: 26 }, (_, i) => ({ role: "user", content: `turn-${i}` }))
  ]);
  assert.equal(history.length, 24);
  assert.equal(history[0].content, "turn-2");
  assert.equal(history.at(-1).content, "turn-25");
  assert.equal(normalizeConversationHistory([{ role: "assistant", content: "x".repeat(1500) }])[0].content.length, 1200);
  assert.deepEqual(normalizeConversationHistory(null), []);
});

test("same-chat history recovers turns missing from an async server save without duplicating saved turns", () => {
  const saved = [
    { role: "user", content: "first" },
    { role: "assistant", content: "answer one" }
  ];
  const client = [
    ...saved,
    { role: "user", content: "second" },
    { role: "assistant", content: "answer two" }
  ];
  assert.deepEqual(mergeConversationHistory(saved, client), client);
  assert.deepEqual(mergeConversationHistory(client, client), client);
  const longerSaved = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `saved-${i}` }));
  assert.deepEqual(mergeConversationHistory(longerSaved, client), longerSaved);
});

test("checkSensitiveMemory blocks credentials & API keys", () => {
  assert.equal(checkSensitiveMemory("My OpenAI key is sk-1234567890abcdefghijklmnop").blocked, true);
  assert.equal(checkSensitiveMemory("I live in Bangalore").blocked, false);
});

test("htmlToCleanText strips scripts, styles, nav & extracts title and description", () => {
  const html = `<html><head><title>Open-Meteo API</title><meta name="description" content="Free weather API"></head><body><nav>Menu</nav><script>alert(1)</script><main><h1>Forecasts</h1><p>30+ weather models with no API key.</p></main><footer>Copyright</footer></body></html>`;
  const out = htmlToCleanText(html, 1000);
  assert.equal(out.title, "Open-Meteo API");
  assert.match(out.content, /Free weather API/);
  assert.match(out.content, /30\+ weather models/);
  assert.doesNotMatch(out.content, /alert\(1\)|Menu|Copyright/);
});

test("TinySearch & TinyFetch follow official docs.tinyfish.ai OpenAPI contracts", async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || "GET", headers: init.headers || {}, body: init.body });
    if (String(url).startsWith("https://api.search.tinyfish.ai/")) {
      return new Response(JSON.stringify({
        query: "AI news",
        results: [{ position: 1, title: "AI Update", url: "https://example.com/ai?utm_source=tf", snippet: "Fresh AI report", site_name: "example.com" }]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({
      results: [{ url: "https://open-meteo.com/", final_url: "https://open-meteo.com/", title: "Open-Meteo", description: "Free Weather API", text: "Accurate global weather forecasts with 30+ models and zero API keys required." }],
      errors: [],
      request_id: "req_1"
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const sr = await webSearchTinyFishApi("AI news", "tf_test_key", { purpose: "find news", location: "IN", domainType: "news", recencyMinutes: 1440 });
    assert.equal(calls[0].method, "GET");
    assert.equal(calls[0].headers["X-API-Key"], "tf_test_key");
    assert.match(calls[0].url, /location=IN/);
    assert.match(calls[0].url, /domain_type=news/);
    assert.equal(sr.sources[0].url, "https://example.com/ai");
    assert.equal(sr.engine, "tinyfish");

    const fr = await webFetchTinyFishApi(["https://open-meteo.com/"], "tf_test_key", { purpose: "summarize" });
    assert.equal(calls[1].method, "POST");
    assert.equal(calls[1].url, "https://api.fetch.tinyfish.ai/");
    assert.equal(calls[1].headers["X-API-Key"], "tf_test_key");
    assert.deepEqual(JSON.parse(calls[1].body), { urls: ["https://open-meteo.com/"], format: "markdown", purpose: "summarize" });
    assert.equal(fr.engine, "tinyfish_fetch");
    assert.match(fr.content, /30\+ models/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("fusion search prioritizes 2026-27 over stale 2025-26, picks readable HTML targets, and retains 2 full-page excerpts", () => {
  const cls = classifySearchQuery("NCERT Class 9 Mathematics latest book chapters 2026");
  assert.equal(shouldAutoFetchTopPages(cls.cleanQuery, cls, "fusion"), true);
  assert.equal(shouldAutoFetchTopPages(cls.cleanQuery, cls, "fast"), false);
  assert.equal(shouldAutoFetchTopPages("hello world", { isSchoolTextbook: false, isComparison: false }, "fusion"), false);

  const engineResults = [
    {
      source: "Exa API",
      engine: "exa",
      content: "Mixed results",
      sources: [
        { title: "Class IX Maths (2025-26)", url: "https://cbseacademic.nic.in/web_material/CurriculumMain26/Sec/Maths_Sec_2025-26.pdf", snippet: "Old syllabus 2025-26 chapters 1 to 12" },
        { title: "NCERT Ganita Manjari 2026-27", url: "https://www.boundlessmaths.com/class-9-maths-ganita-manjari", snippet: "Ganita Manjari all 14 chapters for 2026-27 NCERT" },
        { title: "Ganita Manjari Book PDF Video", url: "https://www.youtube.com/watch?v=abc123", snippet: "Class 9 Maths 2026-27 new book video" },
        { title: "Ganita Manjari Part 2 (2026-27)", url: "https://www.esaral.com/ncert-class-9-maths-book-pdf", snippet: "Part 2 Chapters 9 to 14 Ganita Manjari 2026-27" }
      ]
    },
    {
      source: "Direct Page Reader",
      engine: "exa_fetch",
      content: "Part I: Ch 1 Orienting Yourself, Ch 2 Introduction to Linear Polynomials",
      sources: [{ title: "NCERT Ganita Manjari 2026-27", url: "https://www.boundlessmaths.com/class-9-maths-ganita-manjari", snippet: "Full Part I chapters" }]
    },
    {
      source: "TinyFetch",
      engine: "exa_fetch",
      content: "Part II: Ch 9 Propositions, Ch 14 Math of Space Surface Area and Volume",
      sources: [{ title: "Ganita Manjari Part 2 (2026-27)", url: "https://www.esaral.com/ncert-class-9-maths-book-pdf", snippet: "Full Part II chapters" }]
    }
  ];

  const fused = fuseAndRerankSearchResults("NCERT Class 9 Mathematics latest book chapters 2026", engineResults, { cls, maxSources: 8 });
  assert.ok(fused.sources[0].url.includes("boundlessmaths.com") || fused.sources[0].url.includes("esaral.com"), "2026-27 pages must outrank stale 2025-26 PDF");
  assert.ok(fused.sources.findIndex((s) => s.url.includes("2025-26")) > fused.sources.findIndex((s) => s.url.includes("boundlessmaths.com")));
  assert.match(fused.content, /Ch 1 Orienting Yourself/);
  assert.match(fused.content, /Ch 14 Math of Space/);

  const targets = pickReadableFetchTargets(fused.sources, 2);
  assert.equal(targets.length, 2);
  assert.ok(targets.every((t) => !/\.pdf|youtube\.com|wikipedia\.org/i.test(t.url)));
});
