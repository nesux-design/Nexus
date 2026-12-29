/**
 * NEXUS Dynamic Capability Discovery & Meta-Execution Engine ("Tool Search Tool")
 *
 * Gives the LLM just 3 ultra-lean meta-tools so it never bloats prompt context,
 * while dynamically discovering, inspecting, and safely invoking ALL 55+ NEXUS
 * superpowers (plus live user-connected plugins & MCP connectors) on demand.
 */

import { jsonRes, errRes, safeParseJson, sanitizeText } from "./utils.js";
import { CREDIT_COSTS } from "./premium-admin-security.js";

const MAX_META_DEPTH = 1;

const BLOCKED_META_EXACT = new Set([
  "chat",
  "invoke_nexus_capability",
  "capabilities_search",
  "capability_schema",
  "integration_connect",
  "integration_disconnect",
  "approval_decide",
  "billing_create",
  "billing_confirm",
  "premium_verify",
  "memory_clear",
  "memory_forget",
  "dispatch_cancel",
  "execute_plugin",
  "execute_mcp"
]);

const BLOCKED_META_PREFIX = ["admin_"];
const BLOCKED_META_SUFFIX = ["_delete", "_remove", "_clear", "_revoke", "_reset"];

export function isBlockedMetaAction(action) {
  const a = String(action || "").trim().toLowerCase();
  if (!a) return true;
  if (BLOCKED_META_EXACT.has(a)) return true;
  if (BLOCKED_META_PREFIX.some((p) => a.startsWith(p))) return true;
  if (BLOCKED_META_SUFFIX.some((s) => a.endsWith(s))) return true;
  return false;
}

const cap = (id, category, title, description, keywords, params, example, opts = {}) => ({
  id,
  category,
  title,
  description,
  keywords,
  params,
  example,
  creditCost: opts.creditCost !== undefined ? opts.creditCost : (CREDIT_COSTS[id] ?? 0),
  risk: opts.risk || "low",
  autoExecutable: opts.autoExecutable !== undefined ? opts.autoExecutable : (!isBlockedMetaAction(id) && (opts.risk || "low") !== "high")
});

/**
 * Typed live catalog of NEXUS AI superpowers across 13 categories.
 * Keywords intentionally mix English + Hinglish triggers for high recall.
 */
export const NEXUS_CAPABILITY_REGISTRY = [
  // 1. Core Reasoning & Debate
  cap("council", "reasoning", "4-Agent Council / Debate",
    "Runs 3 independent specialist agents (Fact-Checker, Logic & Code Architect, Contrarian) in parallel, then synthesizes consensus, disagreements, and confidence score.",
    ["council", "debate", "multi agent", "compare opinions", "second opinion", "pros cons", "fact check", "bahas", "discuss", "verify decision", "4 agent", "consensus"],
    { question: "string (required)", useWebSearch: "boolean (optional, default true)" },
    { question: "Should I build my MVP on Cloudflare Workers or AWS?" },
    { risk: "low", autoExecutable: true }),
  cap("big_brain", "reasoning", "Big Brain (xhigh Verification)",
    "Multi-pass Draft -> Critique -> Refine reasoning loop with verificationTrace for hard math, architecture, strategy, and complex coding problems.",
    ["big brain", "think hard", "xhigh", "deep think", "hard problem", "step by step", "critique", "soch ke batao", "complex", "reasoning"],
    { message: "string (required)" },
    { message: "Design a distributed rate limiter for 1M req/s" },
    { risk: "low", autoExecutable: true }),
  cap("verify_citations", "reasoning", "Deterministic Citation Verifier",
    "Checks claims and numbers in an answer against source snippets and flags unverifiedNumbers or weak grounding.",
    ["verify", "citation", "grounding", "fact check", "hallucination", "numbers check", "check claims", "sach hai"],
    { answer: "string (required)", sources: "array of {title, snippet, url}" },
    { answer: "Claim text", sources: [{ title: "Doc", snippet: "Evidence" }] },
    { risk: "low", autoExecutable: true }),
  cap("clarify", "reasoning", "Clarify Questions Card",
    "Generates structured multiple-choice clarifying questions when a user's build or plan request is ambiguous.",
    ["clarify", "questions", "ambiguous", "plan options", "sawaal", "help me decide"],
    { message: "string (required)" },
    { message: "Plan my SaaS launch" },
    { risk: "low", autoExecutable: true }),

  // 2. Research & Live Search
  cap("deep_research", "research", "Deep Research Report",
    "Parallel multi-source web research producing an executive summary, sectioned findings, inline citations, and clickable sources.",
    ["deep research", "report", "comprehensive research", "investigate", "full analysis", "research karo"],
    { message: "string (required)" },
    { message: "State of serverless databases in 2026" },
    { risk: "low", autoExecutable: true }),
  cap("deeper_search", "research", "Deeper Search (+ HN/Reddit/SO Pulse)",
    "2-round gap-filling live web search combined with real-time Hacker News, StackOverflow, and community pulse.",
    ["deeper search", "hn", "reddit", "stackoverflow", "community pulse", "latest opinions", "real dev feedback", "search plus"],
    { query: "string (required)" },
    { query: "Cloudflare Workers vs Deno Deploy 2026" },
    { risk: "low", autoExecutable: true }),

  // 3. Rich Action Cards, Maps, Travel & Shopping
  cap("action_card", "cards", "Live Action Cards (Places, Shopping, Travel, Compare)",
    "Creates verified structured cards using OpenStreetMap + Photon (real cafes/restaurants/places with Maps links), Wikivoyage/Wikipedia travel guides, and Amazon/Flipkart/Croma multi-store shopping links.",
    ["card", "places", "cafe", "restaurant", "nearby", "maps", "hotel", "travel", "trip", "itinerary", "shopping", "buy", "compare", "price", "earbuds", "phone", "jagah", "kharidna", "ghoomne"],
    { type: "'places'|'shopping'|'travel'|'compare' (required)", query: "string (required)", location: "string (optional)", budget: "number INR (optional)" },
    { type: "places", query: "cafe", location: "Bengaluru" },
    { risk: "low", autoExecutable: true }),
  cap("card_saved_list", "cards", "Saved Action Cards",
    "Lists the user's saved/bookmarked shopping, place, or travel action cards.",
    ["saved cards", "bookmarked places", "saved shopping", "wishlist"],
    {},
    {},
    { risk: "low", autoExecutable: true }),

  // 4. Living Wiki & Knowledge Base
  cap("wiki_create", "wiki", "Living Wiki Builder",
    "Researches a topic and builds a structured, versioned, shareable Living Wiki page with auto-refresh support.",
    ["wiki", "living wiki", "knowledge base", "guide", "documentation", "encyclopedia", "notes page", "wiki banao"],
    { topic: "string (required)", title: "string (optional)" },
    { topic: "HTTP/3 and QUIC fundamentals" },
    { risk: "low", autoExecutable: true }),
  cap("wiki_list", "wiki", "List Living Wikis",
    "Lists all Living Wiki pages owned by the user.",
    ["my wikis", "list wiki", "saved guides"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("wiki_share", "wiki", "Share Public Wiki Link",
    "Publishes a Living Wiki page to a safe public zero-CDN URL (/wiki/<token>).",
    ["share wiki", "publish wiki", "public link", "wiki link"],
    { wikiId: "string (required)" },
    { wikiId: "wiki_123" },
    { risk: "medium", autoExecutable: false }),

  // 5. Documents & Office Export
  cap("doc_export", "docs", "Document Export (DOCX / XLSX / PDF / Hindi Print / CSV / MD)",
    "Generates real downloadable binary Word (.docx), Excel (.xlsx), multi-page PDF (.pdf), Unicode Hindi-safe printable HTML, CSV, or Markdown files.",
    ["docx", "word", "excel", "xlsx", "spreadsheet", "pdf", "export", "download", "report file", "csv", "markdown", "hindi print", "document banao", "file bana"],
    { format: "'docx'|'xlsx'|'pdf'|'html_print'|'csv'|'md' (required)", title: "string (required)", content: "string (prose, markdown, or CSV rows)" },
    { format: "xlsx", title: "Monthly Budget", content: "Category,Amount\nRent,18000\nFood,8000" },
    { risk: "low", autoExecutable: true }),

  // 6. Audio, Voice & Podcasts
  cap("audio_overview", "audio", "2-Host Audio Overview Podcast",
    "Generates a lively 2-host podcast (Aarav & Meera, Hinglish or English) with real embedded NEXUS Voice audio player at /audio/<token>.",
    ["podcast", "audio overview", "notebooklm", "listen", "two hosts", "aarav", "meera", "audio banao", "sunao", "hinglish podcast"],
    { topic: "string (required)", duration: "'short'|'standard' (optional)", language: "'hinglish'|'en' (optional)" },
    { topic: "Why edge computing reduces API latency", duration: "short", language: "hinglish" },
    { risk: "low", autoExecutable: true }),
  cap("tts_speak", "audio", "Text-to-Speech (NEXUS Voice)",
    "Converts text into playable speech audio URL (/audio/<token>) using NEXUS Voice synthesis.",
    ["tts", "speak", "read aloud", "voice audio", "mp3", "bolke sunao"],
    { text: "string (required)", speaker: "'asteria'|'orion' (optional)" },
    { text: "Welcome to NEXUS AI!", speaker: "asteria" },
    { risk: "low", autoExecutable: true }),
  cap("audio_sfx", "audio", "Ambient Soundscapes Studio",
    "Opens a zero-API procedural Web Audio soundscape player (rain, ocean, brown_noise, lofi_pad, focus_binaural, chime).",
    ["sfx", "rain", "ocean", "lofi", "focus sound", "binaural", "brown noise", "ambient", "relaxing sound"],
    { preset: "'rain'|'ocean'|'brown_noise'|'lofi_pad'|'focus_binaural'|'chime'" },
    { preset: "rain" },
    { risk: "low", autoExecutable: true }),
  cap("voice_notes", "audio", "Voice Notes Summarizer",
    "Turns a transcript or Whisper audio_base64 into summary, keyPoints, actionItems, and optional SM-2 flashcards.",
    ["voice note", "transcribe", "meeting notes", "action items", "summary from audio", "recording"],
    { transcript: "string (optional if audio_base64 provided)", audio_base64: "string (optional)", saveDeck: "boolean (optional)" },
    { transcript: "Ship v2.6 tomorrow and rotate secrets." },
    { risk: "low", autoExecutable: true }),

  // 7. Images & Media
  cap("image_generate", "images", "AI Image Generator",
    "Creates original AI artwork, illustrations, logos, or designs from text prompts.",
    ["image", "generate image", "draw", "illustration", "art", "logo", "poster", "photo banao", "tasveer"],
    { prompt: "string (required)" },
    { prompt: "Minimalist neon lotus emblem on dark background" },
    { risk: "low", autoExecutable: true }),
  cap("image_edit_v2", "images", "Multi-Ref Image Editor v2",
    "Edits images with up to 5 reference images, background removal, merging, or region-masked PNG inpainting.",
    ["edit image", "remove background", "merge images", "inpaint", "region edit", "multi ref", "background hatao"],
    { instruction: "string (required)", mode: "'edit'|'remove_bg'|'merge'|'region_edit'", image: "base64/dataUrl/imageId", referenceImages: "array (optional)" },
    { instruction: "Remove background onto studio white", mode: "remove_bg", image: "img_id" },
    { risk: "low", autoExecutable: false }),
  cap("real_photo", "images", "Real Photograph Search",
    "Fetches real photos via Unsplash/Pixabay/Openverse/Wikimedia/Wikipedia.",
    ["real photo", "actual photograph", "stock photo", "asli photo"],
    { query: "string (required)" },
    { query: "Himalayan mountain lake" },
    { risk: "low", autoExecutable: true }),
  cap("qr_generate", "images", "QR Code Generator",
    "Generates a clean QR code for URLs, UPI links, Wi-Fi strings, or text.",
    ["qr", "qr code", "barcode", "scan code"],
    { text: "string (required)" },
    { text: "https://nexus-a1.apikeyakhilka.workers.dev" },
    { risk: "low", autoExecutable: true }),
  cap("youtube", "images", "YouTube Video Summarizer",
    "Summarizes a specific YouTube video URL.",
    ["youtube", "video summary", "summarize video", "yt"],
    { url: "string YouTube URL (required)" },
    { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
    { risk: "low", autoExecutable: true }),

  // 8. Artifacts, Interactive Slides & Stateful Live Apps
  cap("artifact_studio", "artifacts", "Interactive Artifact Studio (Slides / Dashboard / Sheet / 3D)",
    "Generates zero-CDN CSP-safe HTML apps for pitch slides, interactive dashboards, spreadsheets, or 3D Three.js-free scenes.",
    ["slides", "presentation", "ppt", "deck", "dashboard", "chart", "sheet", "3d", "three3d", "interactive html", "canvas"],
    { template: "'slides'|'dashboard'|'sheet'|'three3d'", topic: "string (required)" },
    { template: "slides", topic: "AI Startup Pitch Deck" },
    { risk: "low", autoExecutable: true }),
  cap("artifact_live_create", "artifacts", "Live Stateful Web Apps",
    "Launches persistent backend-synced interactive apps (habit_tracker, budget_sheet, kanban, scoreboard, checklist) with live KV state and shareable URLs.",
    ["live app", "habit tracker", "budget sheet", "kanban", "scoreboard", "checklist", "todo app", "tracker banao", "stateful app"],
    { template: "'habit_tracker'|'budget_sheet'|'kanban'|'scoreboard'|'checklist'", title: "string (required)" },
    { template: "habit_tracker", title: "My 2027 Habits" },
    { risk: "low", autoExecutable: true }),
  cap("artifact_live_list", "artifacts", "List Live Stateful Apps",
    "Lists all persistent Live Apps created by the user.",
    ["my apps", "list live apps", "my trackers", "kanban list"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("canvas_templates", "artifacts", "Canvas Templates Catalog",
    "Returns available interactive Canvas app templates.",
    ["templates", "canvas templates"],
    {},
    {},
    { risk: "low", autoExecutable: true }),

  // 9. Study, Code & Learning
  cap("flashcards", "study", "Flashcards Generator (+ SM-2 Save)",
    "Builds study flashcards for any topic, optionally saving to an SM-2 spaced-repetition deck or interactive HTML card app.",
    ["flashcards", "cards", "memorize", "study cards", "revision", "yaad karna"],
    { topic: "string (required)", count: "number (optional, default 6)", saveDeck: "boolean (optional)", asCanvas: "boolean (optional)" },
    { topic: "HTTP status codes", count: 5, saveDeck: true },
    { risk: "low", autoExecutable: true }),
  cap("quiz", "study", "Interactive Quiz Generator",
    "Generates graded multiple-choice quizzes with explanations and optional interactive Canvas mode.",
    ["quiz", "test me", "mcq", "practice test", "exam", "test lo"],
    { topic: "string (required)", count: "number (optional, default 5)", asCanvas: "boolean (optional)" },
    { topic: "JavaScript async/await", count: 5 },
    { risk: "low", autoExecutable: true }),
  cap("deck_due", "study", "Spaced-Repetition Due Cards",
    "Shows SM-2 flashcards due for review right now.",
    ["due cards", "spaced repetition", "sm2", "review today", "deck due"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("deck_list", "study", "List SM-2 Decks",
    "Lists all saved flashcard decks.",
    ["my decks", "flashcard decks", "deck list"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("code_edit", "study", "Inline Code Diff Editor",
    "Edits provided source code per instruction and returns a clean unified diff with addition/deletion counts.",
    ["code edit", "diff", "refactor", "patch", "fix code", "unified diff"],
    { code: "string (required)", instruction: "string (required)" },
    { code: "function sum(a,b){return a+b}", instruction: "Add type checks" },
    { risk: "low", autoExecutable: true }),
  cap("styles_list", "study", "Response Styles List",
    "Shows available writing styles (normal, concise, explanatory, formal, developer, study).",
    ["styles", "tone", "concise", "explanatory", "formal", "developer style"],
    {},
    {},
    { risk: "low", autoExecutable: true }),

  // 10. Memory, Dreaming & History
  cap("memory_list", "memory", "List User Memories",
    "Shows explicit durable facts remembered about the user (pinned & paused status included).",
    ["memory", "what do you remember", "memories", "yaad hai", "my facts"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("memory_save", "memory", "Save Explicit Memory",
    "Saves a personal preference or fact (hard-blocks secrets/passwords/API keys/OTPs/cards/PAN automatically).",
    ["remember", "save memory", "yaad rakh", "store preference"],
    { fact: "string (required)" },
    { fact: "Prefer concise Hinglish replies" },
    { risk: "low", autoExecutable: true }),
  cap("memory_search", "memory", "Search Memories",
    "Searches stored user memories semantically and lexically.",
    ["search memory", "find memory", "memory lookup"],
    { query: "string (required)" },
    { query: "Hinglish" },
    { risk: "low", autoExecutable: true }),
  cap("memory_export", "memory", "Export All Memories",
    "Exports all user memories and settings as JSON.",
    ["export memory", "backup memory"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("dream_run", "memory", "Dreaming Background Memory Synthesis",
    "Consolidates recent chats into deduplicated long-term memory insights (review or auto mode).",
    ["dream", "dreaming", "consolidate memory", "memory cleanup", "synthesize chats"],
    { mode: "'review'|'auto' (optional)" },
    { mode: "review" },
    { risk: "low", autoExecutable: true }),
  cap("dream_reports", "memory", "Dreaming Reports",
    "Lists recent Dreaming memory synthesis reports.",
    ["dream reports", "dream status"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("history_search", "memory", "Cross-Chat History Search",
    "Searches across all past user conversations using index + Vectorize recall.",
    ["history", "past chat", "previous conversation", "purani chat", "earlier we discussed"],
    { query: "string (required)" },
    { query: "Cloudflare KV" },
    { risk: "low", autoExecutable: true }),

  // 11. Agents, Bots, Outcomes, Dispatch, Workflows & Briefings
  cap("bot_list", "agents", "Custom @Bots List",
    "Lists user's custom persona @Bots (with isolated memory & version history).",
    ["bots", "personas", "custom bot", "@bot", "my bots"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("bot_create", "agents", "Create Custom @Bot Persona",
    "Creates a specialized reusable @Bot with custom system instructions and isolated memory.",
    ["create bot", "new persona", "bot banao", "custom assistant"],
    { name: "string", handle: "string", instructions: "string" },
    { name: "Pitch Coach", handle: "pitch", instructions: "Critique startup pitches concisely." },
    { risk: "low", autoExecutable: true }),
  cap("agent_packs_list", "agents", "8 Domain Agent Packs",
    "Lists prebuilt multi-agent specialist packs (coding_architect, finance_analyst, study_coach, content_strategist, career_coach, research_analyst, product_manager, legal_contract_reviewer).",
    ["agent packs", "specialist agents", "legal review", "finance analyst", "study coach", "career coach", "product manager"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("agent_pack_run", "agents", "Run Domain Agent Pack",
    "Runs one of the 8 specialized multi-agent domain packs on a task.",
    ["run agent pack", "use specialist", "coding architect", "finance analyst", "contract review"],
    { packId: "string (required)", task: "string (required)" },
    { packId: "coding_architect", task: "Review my auth flow" },
    { risk: "low", autoExecutable: true }),
  cap("outcome_run", "agents", "Outcomes (Self-Verifying Rubric Loop)",
    "Executes a goal iteratively against explicit quality rubric checks until verified.",
    ["outcome", "self verify", "rubric", "goal loop", "quality check", "verified output"],
    { goal: "string (required)", rubric: "array of strings (optional)" },
    { goal: "Write a 5-step Android launch checklist", rubric: ["5 steps", "concrete checks"] },
    { risk: "low", autoExecutable: true }),
  cap("dispatch_create", "agents", "Multi-Day Dispatch Task",
    "Schedules a multi-step autonomous background mission with checkpoints, steering, pause/resume, and approval gates.",
    ["dispatch", "multi day", "background mission", "long task", "autonomous task", "schedule mission"],
    { goal: "string (required)", steps: "array of strings (optional)" },
    { goal: "Track launch readiness over 3 days", steps: ["Audit", "Verify", "Report"] },
    { risk: "medium", autoExecutable: false }),
  cap("dispatch_list", "agents", "List Dispatches",
    "Lists active and past multi-day Dispatch tasks.",
    ["my dispatches", "background tasks", "dispatch list"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("workflow_list", "agents", "Cowork Workflows List",
    "Lists user's saved multi-step Cowork automation workflows.",
    ["workflows", "automation", "cowork"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("approvals_list", "agents", "Pending Approvals Queue",
    "Shows human-in-the-loop approval items awaiting user confirmation.",
    ["approvals", "pending approvals", "approval queue"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("briefing_create", "agents", "Scheduled Briefing",
    "Creates a recurring cron-driven briefing (runs automatically via Cloudflare */1 cron).",
    ["briefing", "daily brief", "scheduled update", "morning news", "cron", "roz subah"],
    { title: "string (required)", prompt: "string (required)", hourIst: "number 0-23" },
    { title: "AI Daily Brief", prompt: "Summarize top 3 AI updates", hourIst: 9 },
    { risk: "low", autoExecutable: true }),
  cap("briefing_inbox", "agents", "Briefings Inbox",
    "Reads delivered scheduled briefing messages.",
    ["briefing inbox", "morning briefs", "notifications"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("pulse_feed", "agents", "Pulse Proactive Discovery Feed",
    "Shows personalized overnight discovery cards tailored from user memory and projects.",
    ["pulse", "discovery feed", "morning cards", "overnight updates"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("pulse_generate", "agents", "Generate Fresh Pulse Cards",
    "Generates fresh parallelized discovery cards right now.",
    ["generate pulse", "refresh pulse", "fresh recommendations"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("reminder", "agents", "Set / List Reminders",
    "Sets a timed reminder or lists active reminders (index-only, zero KV.list()).",
    ["reminder", "alarm", "remind me", "yaad dilana", "yaad dila dena"],
    { message: "string", minutes: "number (or timeText)", list: "boolean" },
    { message: "Call client", minutes: 30 },
    { risk: "low", autoExecutable: true }),

  // 12. Skills 2.0, Projects, Collab & Table-Aware RAG
  cap("skill_list", "skills_collab", "Skills 2.0 List",
    "Lists user's custom reusable slash-command Skills (/command) with versioning.",
    ["skills", "slash command", "custom skill", "workflows"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("project_list", "skills_collab", "List Workspaces / Projects",
    "Lists personal project workspaces with scoped instructions and docs.",
    ["projects", "workspace", "project list"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("project_shared_list", "skills_collab", "Shared Projects & Team Chats",
    "Lists shared multi-user projects and collaboration rooms.",
    ["shared projects", "team chat", "group chat", "collab"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("rag_list", "skills_collab", "Indexed RAG Documents",
    "Lists uploaded documents indexed for table-aware RAG (CSV, TSV, XLSX, DOCX, PDF, Markdown, JSON).",
    ["rag", "indexed docs", "my documents", "uploaded files", "rag list"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("rag_search", "skills_collab", "Search Indexed Documents (RAG v2)",
    "Searches user's indexed PDF/XLSX/DOCX/CSV documents with citation chunks.",
    ["search docs", "find in pdf", "rag search", "search spreadsheet", "document me dhundo"],
    { query: "string (required)" },
    { query: "Q4 revenue Mumbai" },
    { risk: "low", autoExecutable: true }),
  cap("rag_query_table", "skills_collab", "Query Tables in Uploaded Docs",
    "Runs structured row/column lookup over indexed CSV/XLSX/Markdown tables.",
    ["table query", "csv query", "excel query", "filter rows", "spreadsheet search"],
    { query: "string (required)", docId: "string (optional)" },
    { query: "Mumbai revenue" },
    { risk: "low", autoExecutable: true }),

  // 13. Connected Apps, MCP & Billing/Quotas
  cap("app_discover", "apps_account", "Inline @App Discovery & Risk Check",
    "Detects which external apps (GitHub, Slack, Notion, Linear, Cloudflare, etc.) match a request, checks connection status, and classifies action risk.",
    ["@app", "which app", "connector", "discover app", "connect app", "oauth", "risk check"],
    { message: "string (required)" },
    { message: "Create a GitHub issue and notify Slack" },
    { risk: "low", autoExecutable: true }),
  cap("mcp_connectors", "apps_account", "29+ MCP Gateway Connectors Catalog",
    "Lists all official remote/bridge/local MCP connectors (Cloudflare, Netlify, Atlassian, Notion, Linear, Zapier, Airtable, Stripe, Slack, Supabase, Sentry, Google Drive/Calendar/Gmail, GitHub, Asana, etc.).",
    ["mcp", "connectors", "integrations", "available apps", "connected tools", "plugins"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("integration_status", "apps_account", "User Connected Integrations Status",
    "Checks which OAuth apps/plugins are currently connected for this user.",
    ["connected", "integration status", "my connections", "kya connected hai"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("credits_balance", "apps_account", "Rolling 5h Quotas & Credit Wallet",
    "Shows live rolling 5-hour message window, weekly allowance, monthly credits used/remaining, bonus credits, and 4 INR plan tiers.",
    ["credits", "quota", "limit", "usage", "plan", "balance", "kitna bacha", "subscription"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("premium_plans", "apps_account", "Compare NEXUS Plans (INR)",
    "Returns Free (₹0), Go (₹319/mo), Pro (₹1,599/mo), and Ultra (₹4,999/mo) tiers with rolling limits and market savings.",
    ["plans", "pricing", "upgrade", "cost", "price", "inr", "subscription cost"],
    {},
    {},
    { risk: "low", autoExecutable: true }),
  cap("self_test", "apps_account", "System Health Self-Test (14 Probes)",
    "Runs 14 live diagnostic probes across providers, KV, D1, Vectorize, search, and media.",
    ["self test", "diagnostics", "health check", "status check"],
    {},
    {},
    { risk: "low", autoExecutable: true }),

  // 14. Apex v3.0 Superpowers (Telemetry, Prompt Studio, Finance Math, Dev Tools, Variants, Focus)
  cap("smart_calc", "apex_tools", "India Finance & FX Calculators (Exact Math)",
    "Zero-hallucination deterministic math for Loan EMI, SIP wealth + inflation, GST (CGST/SGST), India Income Tax (New vs Old FY 26-27 slabs), FD, Goal SIP, and live currency conversion.",
    ["emi", "sip", "gst", "tax", "income tax", "old vs new regime", "fd", "loan", "currency", "usd to inr", "calculator", "hisab", "interest"],
    { mode: "'emi'|'sip'|'gst'|'tax_india'|'goal'|'fd'|'currency'", principal: "number", annualRate: "number", tenureMonths: "number", monthlyInvestment: "number", years: "number", amount: "number", annualIncome: "number", from: "string", to: "string" },
    { mode: "emi", principal: 1000000, annualRate: 8.5, tenureMonths: 120 },
    { risk: "low", autoExecutable: true }),
  cap("dev_tools", "apex_tools", "Developer Utility Belt (Deterministic)",
    "Exact zero-LLM tools: JSON format/minify, Base64 encode/decode, JWT decode (unverified warning), Regex tester, Cron explainer + next 5 UTC/IST runs, SHA-256 hash, Timestamp/IST converter, and URL parser.",
    ["json format", "minify", "base64", "jwt", "decode jwt", "regex", "cron", "cron explain", "sha256", "hash", "timestamp", "url parse", "dev tool"],
    { tool: "'json_format'|'json_minify'|'base64_encode'|'base64_decode'|'jwt_decode'|'regex_test'|'cron_explain'|'sha256'|'timestamp'|'url_parse'", input: "string (required)", pattern: "string (for regex_test)" },
    { tool: "cron_explain", input: "0 9 * * 1-5" },
    { risk: "low", autoExecutable: true }),
  cap("prompt_enhance", "apex_tools", "Smart Prompt Enhancer",
    "Transforms a vague idea into a sharp, structured, high-signal mega-prompt with role, format, constraints, and edge cases.",
    ["enhance prompt", "improve prompt", "better prompt", "mega prompt", "prompt engineering", "prompt banao"],
    { prompt: "string (required)", target: "'chat'|'coding'|'image'|'research'|'writing'", language: "'auto'|'hinglish'|'en'" },
    { prompt: "build me a SaaS landing page", target: "coding" },
    { risk: "low", autoExecutable: true }),
  cap("prompt_templates", "apex_tools", "12 India-First Prompt Templates",
    "Ready-to-use expert templates: Startup Pitch, Resume ATS Audit, PR Review, Exam Plan, Freelance INR Proposal, Cold Email, SQL Optimizer, Contract Scan, Reels Script, Budget Diet, 50/30/20 Budget, Bug RCA.",
    ["templates", "prompt templates", "pitch template", "resume prompt", "reel script template"],
    { category: "string (optional)" },
    {},
    { risk: "low", autoExecutable: true }),
  cap("regenerate_variants", "apex_tools", "3-Tone Regenerate Variants",
    "Generates Concise, Detailed, and Friendly Hinglish versions of an answer in parallel so users can pick the best tone.",
    ["variants", "3 tones", "rewrite", "concise and detailed", "hinglish version", "different tones"],
    { prompt: "string (required)" },
    { prompt: "Explain Kubernetes pods simply" },
    { risk: "low", autoExecutable: true }),
  cap("answer_feedback", "apex_tools", "Answer Quality Feedback (Thumbs Up/Down)",
    "Logs thumbs up/down + model + latency to improve adaptive routing telemetry.",
    ["feedback", "thumbs up", "thumbs down", "rate answer", "helpful"],
    { rating: "'up'|'down'", model: "string", taskType: "string", latencyMs: "number" },
    { rating: "up", model: "gemini", taskType: "chat" },
    { risk: "low", autoExecutable: true }),
  cap("router_insights", "apex_tools", "Adaptive Model Router Insights",
    "Shows live win-rate %, vote totals, and average latency across LLM providers and task types.",
    ["router insights", "model stats", "win rate", "best model", "telemetry", "latency stats"],
    { days: "number 1-14 (default 7)" },
    { days: 7 },
    { risk: "low", autoExecutable: true }),
  cap("focus_session", "apex_tools", "Deep-Work Focus Timer & Streak",
    "Starts, completes, and tracks Pomodoro focus sessions with persistent daily streak counter.",
    ["pomodoro", "focus timer", "deep work", "streak", "study timer", "timer"],
    { op: "'start'|'complete'|'stats'", minutes: "number", label: "string" },
    { op: "start", minutes: 25, label: "Build feature" },
    { risk: "low", autoExecutable: true })
];

const SYNONYMS = {
  podcast: ["audio_overview", "audio", "listen", "aarav", "meera"],
  excel: ["xlsx", "spreadsheet", "doc_export", "sheet", "csv", "table"],
  word: ["docx", "doc_export", "document"],
  pdf: ["doc_export", "print", "report"],
  ppt: ["slides", "presentation", "artifact_studio"],
  cafe: ["places", "action_card", "maps", "nearby"],
  hotel: ["travel", "action_card", "places"],
  buy: ["shopping", "action_card", "price"],
  debate: ["council", "multi", "agent", "compare"],
  tracker: ["habit_tracker", "artifact_live_create", "kanban", "checklist"],
  memory: ["memory_list", "memory_save", "dream_run", "yaad"],
  yaad: ["memory", "reminder", "deck_due", "flashcards"],
  features: ["all", "capabilities", "overview"],
  kya: ["all", "capabilities", "overview"],
  apps: ["mcp_connectors", "app_discover", "integration_status"],
  quota: ["credits_balance", "premium_plans", "limit"]
};

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9@/_ -]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

/**
 * The 3 ultra-lean meta-tools exposed inside getToolDeclarations()
 * so LLMs dynamically discover and invoke ALL 55+ NEXUS features without prompt bloat.
 */
export function getMetaToolDeclarations() {
  return [
    {
      name: "discover_nexus_capabilities",
      description: "Search NEXUS's full live catalog of 55+ superpowers (4-agent Council debate, Big Brain xhigh reasoning, Deeper Search, Live OSM/Shopping/Travel Action Cards, Living Wiki, DOCX/XLSX/PDF/Hindi export, 2-host Hinglish Podcast Audio Overview, Live Stateful Apps like habit tracker/kanban, 8 Agent Packs, Outcomes, Dispatch, Dreaming memory, Pulse feed, Skills 2.0, Table-Aware RAG, Study Flashcards/Quiz, Code Diff, 29+ MCP connectors, Quotas). Call this whenever you are unsure what feature NEXUS has, when the user asks 'what can you do?', or before answering a specialized request.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "What you want to do or 'all' for full overview (e.g. 'podcast', 'excel export', 'best cafes', '4 agent debate', 'habit tracker', 'all')" },
          category: { type: "string", description: "Optional filter: reasoning, research, cards, wiki, docs, audio, images, artifacts, study, memory, agents, skills_collab, apps_account" },
          limit: { type: "integer", description: "Max capabilities to return (1-20, default 8)" }
        },
        required: ["query"]
      }
    },
    {
      name: "get_capability_schema",
      description: "Get the exact JSON parameters, example payload, risk level, and credit cost for a specific NEXUS capability/action discovered via discover_nexus_capabilities.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", description: "Exact capability action id, e.g. 'doc_export', 'audio_overview', 'council', 'action_card', 'artifact_live_create'" }
        },
        required: ["action"]
      }
    },
    {
      name: "invoke_nexus_capability",
      description: "Safely execute a discovered low/medium-risk NEXUS feature (never admin/billing/delete actions) with structured JSON arguments to actually fulfill the user's request right inside chat.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", description: "Exact NEXUS action id to run" },
          args_json: { type: "string", description: "JSON object string matching the capability's parameters schema" }
        },
        required: ["action", "args_json"]
      }
    }
  ];
}

export function discoverCapabilities(query = "", opts = {}) {
  const qRaw = String(query || "").trim().toLowerCase();
  const category = String(opts.category || "").trim().toLowerCase();
  const limit = Math.min(Math.max(Number(opts.limit) || 8, 1), 100);
  const connectedTools = Array.isArray(opts.connectedTools) ? opts.connectedTools : [];
  const mcpTools = Array.isArray(opts.mcpTools) ? opts.mcpTools : [];

  const isOverview = !qRaw || /^(all|everything|list|overview|help|features|capabilities|menu|kya kya|sab)$/.test(qRaw);
  const pool = category
    ? NEXUS_CAPABILITY_REGISTRY.filter((c) => c.category === category)
    : NEXUS_CAPABILITY_REGISTRY;

  let matches = [];
  if (isOverview) {
    matches = pool.slice(0, Math.min(limit, pool.length));
  } else {
    const rawTokens = tokenize(qRaw);
    const expanded = new Set(rawTokens);
    for (const t of rawTokens) {
      for (const s of (SYNONYMS[t] || [])) expanded.add(s);
    }
    const tokens = [...expanded];

    const scored = pool.map((c) => {
      let score = 0;
      const idL = c.id.toLowerCase();
      const titleL = c.title.toLowerCase();
      const descL = c.description.toLowerCase();
      const kws = c.keywords.map((k) => k.toLowerCase());

      if (qRaw === idL) score += 20;
      if (titleL.includes(qRaw)) score += 10;
      if (kws.some((k) => qRaw.includes(k) || k.includes(qRaw))) score += 8;

      for (const t of tokens) {
        if (idL === t) score += 12;
        else if (idL.includes(t)) score += 5;
        if (titleL.includes(t)) score += 4;
        if (kws.some((k) => k === t)) score += 6;
        else if (kws.some((k) => k.includes(t))) score += 3;
        if (c.category.includes(t)) score += 2;
        if (descL.includes(t)) score += 1;
      }
      return { cap: c, score };
    }).filter((x) => x.score > 0);

    scored.sort((a, b) => b.score - a.score);
    matches = scored.slice(0, limit).map((x) => ({ ...x.cap, matchScore: x.score }));
  }

  const categoriesSummary = {};
  for (const c of NEXUS_CAPABILITY_REGISTRY) {
    categoriesSummary[c.category] = (categoriesSummary[c.category] || 0) + 1;
  }

  return {
    query: qRaw || "all",
    mode: isOverview ? "overview" : "search",
    totalCatalogFeatures: NEXUS_CAPABILITY_REGISTRY.length,
    categories: categoriesSummary,
    matches,
    liveConnections: {
      connectedPlugins: connectedTools.slice(0, 15).map((t) => t.app || t.name || t),
      connectedMcpTools: mcpTools.slice(0, 15).map((t) => `${t.connector || "mcp"}:${t.tool || t.name || ""}`)
    }
  };
}

export function getCapabilitySchema(action) {
  const id = String(action || "").trim();
  const entry = NEXUS_CAPABILITY_REGISTRY.find((c) => c.id === id);
  if (!entry) {
    const similar = discoverCapabilities(id, { limit: 4 }).matches.map((m) => m.id);
    return { found: false, action: id, error: "Capability not found in catalog", suggestions: similar };
  }
  return {
    found: true,
    ...entry,
    blockedInMetaTool: isBlockedMetaAction(entry.id)
  };
}

export function isCapabilityDiscoveryQuestion(message) {
  const s = String(message || "").trim();
  if (!s || s.length > 220) return false;
  return /(?:what\s+(?:can\s+you\s+do|(?:features|tools|superpowers|capabilities)\s+(?:do\s+)?you\s+have)|list\s+your\s+features|show\s+(?:me\s+)?(?:all\s+)?(?:your\s+)?features|kya\s+kya\s+kar\s+sak\w*|apne\s+features\s+bata\w*|tumhare\s+paas\s+kya|kaun\s*sa\s+feature\w*|what\s+are\s+your\s+capabilities)/i.test(s);
}

/**
 * Deterministic nudge for explicit superpower artifact requests so the planner LLM
 * never accidentally falls back to plain text instead of generating real XLSX/DOCX/PDF/Podcast/Live App/Council/Calc.
 */
export function detectStrongCapabilityHint(message) {
  const s = String(message || "").trim();
  if (!s || s.length > 1500) return null;
  if (/\b(downloadable\s+excel|excel\s+(?:file|sheet)|\.xlsx|spreadsheet\s+(?:file|bana)|word\s+(?:file|doc)|\.docx|downloadable\s+pdf|pdf\s+(?:file|report)\s+bana|hindi\s+print)\b/i.test(s)) {
    return { action: "discover_capabilities", args: { query: /excel|xlsx|spreadsheet/i.test(s) ? "excel xlsx export" : /word|docx/i.test(s) ? "word docx export" : "pdf export" } };
  }
  if (/\b(2[- ]host\s+podcast|audio\s+overview|hinglish\s+podcast|podcast\s+(?:banao|bana\s+do|generate))\b/i.test(s)) {
    return { action: "discover_capabilities", args: { query: "2 host hinglish podcast" } };
  }
  if (/\b(habit\s+tracker|kanban\s+(?:board|app)|scoreboard\s+app|live\s+app\s+bana)\b/i.test(s)) {
    return { action: "discover_capabilities", args: { query: "habit tracker live app" } };
  }
  if (/\b(4\s+agents?\s+(?:se\s+)?debate|council\s+debate|run\s+council)\b/i.test(s)) {
    return { action: "discover_capabilities", args: { query: "4 agent debate council" } };
  }
  if (/\b(living\s+wiki|wiki\s+(?:banao|bana\s+do|create))\b/i.test(s)) {
    return { action: "discover_capabilities", args: { query: "living wiki create" } };
  }
  if (/\b(enhance\s+(?:this|my)\s+prompt|prompt\s+(?:better|improve|enhance)\s+karo)\b/i.test(s)) {
    return { action: "discover_capabilities", args: { query: "prompt enhance" } };
  }
  if (/\b(?:emi|sip|gst|income\s+tax)\s+(?:calc|calculator|kitni|kitna|nikalo|calculate|batao)|calculate\s+(?:my\s+)?(?:emi|sip|gst|income\s+tax)|old\s+vs\s+new\s+regime\b/i.test(s)) {
    return { action: "discover_capabilities", args: { query: "smart calc emi sip gst tax" } };
  }
  if (/\b(decode\s+jwt|jwt\s+decode|explain\s+cron|cron\s+explain|sha[- ]?256\s+hash)\b/i.test(s)) {
    return { action: "discover_capabilities", args: { query: "dev tools jwt cron sha256" } };
  }
  return null;
}

function withTimeoutCap(promise, ms = 1200) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).catch(() => []),
    new Promise((resolve) => { timer = setTimeout(() => resolve([]), ms); })
  ]).finally(() => clearTimeout(timer));
}

export async function handleCapabilitiesSearch(env, auth, body, deps = {}) {
  const [connRes, mcpRes] = await Promise.allSettled([
    deps.getConnectedTools ? withTimeoutCap(deps.getConnectedTools(env, auth.userId), 1200) : Promise.resolve([]),
    deps.getMcpTools ? withTimeoutCap(deps.getMcpTools(env, auth.userId), 1200) : Promise.resolve([])
  ]);
  const connectedTools = connRes.status === "fulfilled" && Array.isArray(connRes.value) ? connRes.value : [];
  const mcpTools = mcpRes.status === "fulfilled" && Array.isArray(mcpRes.value) ? mcpRes.value : [];
  const res = discoverCapabilities(body.query || body.q || body.message || "all", {
    category: body.category,
    limit: body.limit || (body.query ? 10 : 60),
    connectedTools,
    mcpTools
  });
  return jsonRes({ success: true, action: "capabilities_search", ...res, schemaVersion: 2 });
}

export async function handleCapabilitySchema(env, auth, body) {
  const act = body.capability || body.targetAction || body.id || body.name || "";
  const schema = getCapabilitySchema(act);
  if (!schema.found) return errRes("CAPABILITY_NOT_FOUND", `Unknown capability: ${act}`, 404, schema);
  return jsonRes({ success: true, action: "capability_schema", ...schema, schemaVersion: 2 });
}

function formatOverviewMarkdown(discovery, creditsNote = "") {
  const grouped = {};
  for (const c of NEXUS_CAPABILITY_REGISTRY) {
    (grouped[c.category] ||= []).push(c);
  }
  const labels = {
    reasoning: "🧠 Reasoning & Multi-Agent Debate",
    research: "🔎 Deep Research & Live Pulse",
    cards: "🗺️ Live Action Cards (Maps, Travel, Shopping)",
    wiki: "📚 Living Wiki & Knowledge Base",
    docs: "📄 Binary Office Docs (DOCX / XLSX / PDF / Hindi)",
    audio: "🎙️ Voice, TTS & 2-Host Podcasts",
    images: "🎨 Images, Editing, Photos & QR",
    artifacts: "🛠️ Interactive Slides, Dashboards & Live Apps",
    study: "🎓 Flashcards, Quiz, SM-2 & Code Diff",
    memory: "💾 Memory Control, Dreaming & History Search",
    agents: "🤖 @Bots, 8 Agent Packs, Outcomes, Dispatch & Briefings",
    skills_collab: "👥 Skills 2.0, Shared Projects & Table-Aware RAG",
    apps_account: "🔌 29+ MCP Connectors, @Apps & Rolling Quotas"
  };
  const lines = [`## NEXUS Live Capabilities (${NEXUS_CAPABILITY_REGISTRY.length} Superpowers)`];
  if (creditsNote) lines.push(`> ${creditsNote}`);
  for (const [cat, items] of Object.entries(grouped)) {
    lines.push(`\n### ${labels[cat] || cat}`);
    for (const it of items) {
      const cr = it.creditCost > 0 ? ` · ${it.creditCost} cr` : " · free";
      lines.push(`- **${it.title}** (\`${it.id}\`${cr}) — ${it.description.split(".")[0]}.`);
    }
  }
  const conns = discovery.liveConnections?.connectedPlugins || [];
  const mcps = discovery.liveConnections?.connectedMcpTools || [];
  if (conns.length || mcps.length) {
    lines.push(`\n### Active Connections`);
    if (conns.length) lines.push(`- Plugins: ${conns.join(", ")}`);
    if (mcps.length) lines.push(`- MCP Tools: ${mcps.slice(0, 8).join(", ")}`);
  }
  return lines.join("\n");
}

/**
 * Full 2-step Discover -> Plan -> Safely Invoke -> Return loop for chat & streaming.
 */
export async function runMetaCapabilityFlow({
  env, request, auth, message, thinking, params, ctx, deps, handleAction, body
}) {
  const depth = Number(body?._metaDepth || 0);
  if (depth >= MAX_META_DEPTH || body?._fromMetaTool) {
    return null;
  }

  const steps = [{ title: "Self-discovery", detail: "Searching NEXUS live capability registry", status: "done" }];
  const tAction = thinking?.action;
  const rawArgs = thinking?.args || {};

  // Case 1: Explicit schema lookup requested by planner LLM
  if (tAction === "capability_schema" && rawArgs.action) {
    const schema = getCapabilitySchema(rawArgs.action);
    const md = schema.found
      ? `### ${schema.title} (\`${schema.id}\`)\n${schema.description}\n- **Credit Cost:** ${schema.creditCost}\n- **Risk:** ${schema.risk}\n- **Parameters:** \`${JSON.stringify(schema.params)}\`\n- **Example:** \`${JSON.stringify(schema.example)}\``
      : `Capability \`${rawArgs.action}\` nahi mila. Similar options: ${(schema.suggestions || []).join(", ")}`;
    return {
      handled: true,
      payload: {
        response: md,
        intent: "capability_schema",
        model: "nexus-meta-discovery",
        capability: schema,
        thinking_steps: [...steps, { title: "Schema", detail: String(rawArgs.action), status: "done" }],
        schemaVersion: 2
      }
    };
  }

  // Case 2: Direct invoke requested by planner LLM
  let directTarget = null;
  if (tAction === "invoke_capability" && rawArgs.action) {
    const parsedArgs = typeof rawArgs.args_json === "string"
      ? (safeParseJson(rawArgs.args_json, {}) || {})
      : (rawArgs.args && typeof rawArgs.args === "object" ? rawArgs.args : {});
    directTarget = { action: String(rawArgs.action).trim(), args: parsedArgs };
  }

  const searchQuery = rawArgs.query || (isCapabilityDiscoveryQuestion(message) ? "all" : message);
  const discovery = discoverCapabilities(searchQuery, {
    category: rawArgs.category,
    limit: isCapabilityDiscoveryQuestion(message) || /^all$/i.test(String(searchQuery)) ? 60 : 8,
    connectedTools: thinking?.connected_tools || [],
    mcpTools: thinking?.mcp_tools || []
  });
  steps.push({
    title: "Matched capabilities",
    detail: `${discovery.matches.length}/${discovery.totalCatalogFeatures} features`,
    status: "done"
  });

  // Overview shortcut: instant grounded response (zero hallucination, ~10ms!)
  if (!directTarget && (isCapabilityDiscoveryQuestion(message) || discovery.mode === "overview")) {
    let creditsNote = "";
    try {
      if (deps?.getCreditsSummary) {
        const cr = await deps.getCreditsSummary(env, auth);
        if (cr) creditsNote = `Plan: **${String(cr.plan || "free").toUpperCase()}** · Rolling 5h remaining: **${cr.rolling5hRemaining ?? "—"}** · Monthly credits remaining: **${cr.creditsRemaining ?? "—"}**`;
      }
    } catch {}
    const md = formatOverviewMarkdown(discovery, creditsNote);
    return {
      handled: true,
      payload: {
        response: md,
        intent: "discover_capabilities",
        model: "nexus-meta-discovery",
        metaDiscovery: {
          mode: "overview",
          totalCatalogFeatures: discovery.totalCatalogFeatures,
          categories: discovery.categories,
          liveConnections: discovery.liveConnections
        },
        thinking_steps: steps,
        schemaVersion: 2
      }
    };
  }

  // Decide which feature to invoke (either already picked by LLM or via fast structured planner)
  let target = directTarget;
  if (!target && discovery.matches.length && deps?.runLLM) {
    const compact = discovery.matches.slice(0, 6).map((m) => ({
      id: m.id,
      title: m.title,
      desc: m.description,
      params: m.params,
      creditCost: m.creditCost,
      risk: m.risk,
      autoExecutable: m.autoExecutable
    }));
    const planPrompt = `You are NEXUS's meta-tool router. The user asked: "${sanitizeText(message, 600)}"
Discovered matching NEXUS capabilities:
${JSON.stringify(compact, null, 2)}

Choose the BEST single action right now. Return ONLY valid JSON:
{"decision":"invoke"|"confirm"|"explain"|"chat","action":"exact_id_or_empty","args":{...matching params...},"reason":"1 concise sentence"}
Rules:
- Use "invoke" ONLY if the user clearly wants that feature executed right now AND autoExecutable is true.
- Use "confirm" if risk is "high" or autoExecutable is false.
- Use "explain" if the user is just asking how/whether NEXUS can do it.
- Use "chat" if none of these genuinely fit.`;
    const planOut = await deps.runLLM(planPrompt, [{ role: "user", content: planPrompt }], { webSearch: false, priority: "speed" }).catch(() => null);
    const plan = safeParseJson(planOut?.response, null);
    if (plan?.decision === "invoke" && plan.action) {
      target = { action: String(plan.action).trim(), args: (plan.args && typeof plan.args === "object") ? plan.args : {} };
    } else if (plan?.decision === "confirm" && plan.action) {
      const schema = getCapabilitySchema(plan.action);
      steps.push({ title: "Confirmation required", detail: plan.action, status: "blocked" });
      return {
        handled: true,
        payload: {
          response: `Yeh kaam karne ke liye **${schema.title || plan.action}** (\`${plan.action}\`) use hoga${schema.creditCost ? ` (${schema.creditCost} credits)` : ""}. ${plan.reason || "Safety ke liye pehle confirm kar dein — kya main proceed karoon?"}`,
          intent: "capability_confirm",
          model: "nexus-meta-discovery",
          metaDiscovery: { decision: "confirm", capability: schema, proposedArgs: plan.args || {} },
          thinking_steps: steps,
          schemaVersion: 2
        }
      };
    } else if (plan?.decision === "explain") {
      const lines = discovery.matches.slice(0, 5).map((m) => `- **${m.title}** (\`${m.id}\`${m.creditCost ? `, ${m.creditCost} cr` : ""}): ${m.description}`);
      return {
        handled: true,
        payload: {
          response: `Haan! NEXUS yeh kar sakta hai:\n\n${lines.join("\n")}\n\nBatao kaunsa feature run karoon?`,
          intent: "discover_capabilities",
          model: "nexus-meta-discovery",
          metaDiscovery: { mode: "explain", matches: discovery.matches.slice(0, 5) },
          thinking_steps: steps,
          schemaVersion: 2
        }
      };
    } else {
      return null; // Fall back gracefully to standard chat
    }
  }

  if (!target?.action) return null;

  // Hard security gate — block admin/billing/destructive actions from autonomous meta invocation
  const schema = getCapabilitySchema(target.action);
  if (isBlockedMetaAction(target.action) || (schema.found && schema.risk === "high")) {
    steps.push({ title: "Blocked by safety guard", detail: target.action, status: "blocked" });
    return {
      handled: true,
      payload: {
        response: `Safety guard ne **\`${target.action}\`** ko auto-run karne se rok diya hai (high-risk/admin/destructive action). Isko directly UI ya explicit API call se run karo.`,
        intent: "capability_blocked",
        model: "nexus-meta-discovery",
        metaDiscovery: { decision: "blocked", action: target.action, reason: "BLOCKED_IN_META_TOOL" },
        thinking_steps: steps,
        schemaVersion: 2
      }
    };
  }
  if (!schema.found) {
    return null;
  }

  // Safely execute the discovered real NEXUS feature internally!
  steps.push({ title: "Executing feature", detail: `${schema.title} (${schema.id})`, status: "done" });
  const innerBody = {
    ...(target.args || {}),
    action: schema.id,
    _fromMetaTool: true,
    _metaDepth: depth + 1
  };
  // Force JSON envelope on binary-capable actions so innerRes.text() never corrupts PNG/JPEG bytes
  if (schema.id === "qr_generate" || schema.id === "image_generate" || schema.id === "image_edit") {
    innerBody.format = "json";
  }
  if (schema.id === "memory_save" && !innerBody.fact) {
    innerBody.fact = String(innerBody.content || innerBody.memory || innerBody.text || innerBody.message || message || "").trim();
  }
  // Never swallow compound prompts like "Change my favorite movie to Inception. Now write a 1-line bio..."
  if (schema.id === "memory_save") {
    const _rawMsg = String(message || "").trim();
    const _hasTrailingTask = /(?:\?|[.!;\n]\s*(?:now|ab|then|also|please|aur|write|create|make|give|tell|explain|generate|draft|list|summarize|show|build|code|likho|banao|batao|do|de\s*do)\b|\b(?:and|aur)\s+(?:now\s+)?(?:write|create|make|give|tell|explain|generate|draft|list|summarize|show|build|code|likho|banao|batao)\b)/i.test(_rawMsg);
    if (_hasTrailingTask) {
      await handleAction(env, request, auth, schema.id, innerBody, params, ctx).catch(() => null);
      return null;
    }
  }
  if (!innerBody.message && !innerBody.question && !innerBody.query && !innerBody.topic && !innerBody.goal && !innerBody.prompt && !innerBody.content && !innerBody.text && !innerBody.url && !innerBody.fact) {
    if (schema.id === "qr_generate" || schema.id === "translate" || schema.id === "tts_speak") innerBody.text = message;
    else if (schema.id === "image_generate") innerBody.prompt = message;
    else if (schema.id === "wiki_create" || schema.id === "audio_overview" || schema.id === "flashcards" || schema.id === "quiz" || schema.id === "artifact_studio") innerBody.topic = message;
    else if (schema.id === "real_photo" || schema.id === "deeper_search" || schema.id === "action_card") innerBody.query = message;
    else innerBody.message = message;
  }
  const innerRes = await handleAction(env, request, auth, schema.id, innerBody, params, ctx);
  const status = innerRes?.status || 200;
  let data = null;
  try {
    const rawTxt = await innerRes.text();
    data = safeParseJson(rawTxt, { response: rawTxt.slice(0, 4000) });
  } catch {
    data = { success: status < 400, response: "Feature executed." };
  }

  const isHinglish = /\b(bana|banao|banado|bna|ki|ka|ke|bhai|yaar|ek|mera|meri|mere|karo|tasveer|dikhao|nikalo|batao|sunao|lagao|yaad|rakh|rakho|rakhna|mera|naam)\b/i.test(String(message || ""));
  const imgUrl = data?.imageUrl || data?.dataUrl || ((data?.base64 && (schema.id === "image_generate" || schema.id === "qr_generate" || schema.id === "image_edit" || String(data?.mimeType || "").startsWith("image/")))
    ? (String(data.base64).startsWith("data:") ? data.base64 : `data:${data.mimeType || data.contentType || "image/png"};base64,${data.base64}`)
    : null);
  const artifactOut = data?.artifact?.content
    ? data.artifact
    : (data?.html ? { type: "html", title: data.title || innerBody.topic || "Interactive Artifact", content: data.html, url: data.url } : null);

  let outResponse = data?.response || data?.consensus || data?.translation || data?.summary || data?.wiki?.content || "";
  if (!outResponse) {
    if (schema.id === "qr_generate" && imgUrl) {
      outResponse = isHinglish
        ? `Yeh raha tumhara QR code for **${data?.data || innerBody.text || "link"}**.`
        : `Here is your QR code for **${data?.data || innerBody.text || "link"}**.`;
    } else if (schema.id === "image_generate" && imgUrl) {
      outResponse = isHinglish
        ? `Yeh rahi tumhari AI-generated image.`
        : `Here is your AI-generated image.`;
    } else if (schema.id === "memory_save" && status < 400 && data?.success !== false) {
      const savedFact = data?.memory?.fact || innerBody.fact || "";
      outResponse = isHinglish
        ? `Yaad rakh liya! Maine save kar liya: **${savedFact}**`
        : `Got it! I'll remember: **${savedFact}**`;
    } else if (schema.id === "artifact_studio" && artifactOut) {
      outResponse = isHinglish
        ? `Tumhara interactive **${data?.template || "artifact"}** ready hai — Artifact pane mein khol diya hai.`
        : `Your interactive **${data?.template || "artifact"}** is ready — opened in the Artifact pane.`;
    } else if (schema.id === "doc_export" && (data?.downloadUrl || (data?.base64 && data?.fileName))) {
      outResponse = data?.downloadUrl
        ? `File ready: [${data.fileName || "Download File"}](${data.downloadUrl})${data.sizeBytes ? ` (${data.sizeBytes} bytes)` : ""}`
        : `File ready: **${data.fileName}**${data.sizeBytes ? ` (${data.sizeBytes} bytes)` : ""} — click **Download** below.`;
    } else if (schema.id === "action_card" && data?.card) {
      outResponse = isHinglish
        ? `Yeh raha verified **${data.card.type || "action"}** card: **${data.card.title || innerBody.query || ""}**.`
        : `Here is your verified **${data.card.type || "action"}** card: **${data.card.title || innerBody.query || ""}**.`;
    } else if (data?.downloadUrl) {
      outResponse = `File ready: [${data.fileName || "Download File"}](${data.downloadUrl})${data.sizeBytes ? ` (${data.sizeBytes} bytes)` : ""}`;
    } else if (schema.id === "mcp_connectors" && Array.isArray(data?.connectors)) {
      const connected = data.connectors.filter((c) => c && c.connected);
      const ready = data.connectors.filter((c) => c && !c.connected && c.authReady !== false && !c.providerApprovedOnly && !c.usePlugin);
      if (connected.length) {
        outResponse = `**Connected Apps (${connected.length}):** ${connected.map((c) => `\`${c.shortName || c.name || c.id}\``).join(", ")}.\n\nOpen **Connect** in the sidebar to manage tools or connect more apps (${ready.length} more ready).`;
      } else {
        outResponse = `Abhi koi MCP app connected nahi hai. Open **Connect** in the sidebar to authorize apps like **Cloudflare**, **Netlify**, **GitHub**, **Notion**, **Slack**, or **Linear**.`;
      }
    } else if (data?.url || data?.audioUrl) {
      const aUrl = data.url || data.audioUrl;
      outResponse = `Ready: [Open Link](${aUrl})`;
    } else {
      outResponse = data?.error || (status >= 400 ? `${schema.title} failed (HTTP ${status}).` : `${schema.title} completed.`);
    }
  }

  const _isAdmin = !!auth?.isVerifiedAdmin;
  const _maskedProvider = _isAdmin ? data?.provider : (schema.id === "image_generate" || schema.id === "image_edit" ? "NEXUS Studio" : (schema.id === "tts_speak" || schema.id === "audio_overview" ? "NEXUS Voice" : "NEXUS"));
  return {
    handled: true,
    status,
    payload: {
      ...(data && typeof data === "object" ? data : {}),
      ...(data?.provider ? { provider: _maskedProvider } : {}),
      ...(imgUrl ? { imageUrl: imgUrl, mimeType: data?.mimeType || data?.contentType || "image/png" } : {}),
      ...(artifactOut ? { artifact: artifactOut } : {}),
      response: outResponse,
      intent: data?.intent || schema.id,
      metaDiscovery: {
        mode: "invoked",
        invokedAction: schema.id,
        invokedTitle: schema.title,
        creditCost: schema.creditCost,
        discoveredCount: discovery.matches.length,
        totalCatalogFeatures: discovery.totalCatalogFeatures
      },
      thinking_steps: [...steps, ...(Array.isArray(data?.thinking_steps) ? data.thinking_steps : [])],
      schemaVersion: 2
    }
  };
}

let __compactCatalogCache = null;
export function getCompactAutoExecutableCatalog() {
  if (__compactCatalogCache) return __compactCatalogCache;
  const lines = [];
  for (const c of NEXUS_CAPABILITY_REGISTRY) {
    if (!c.autoExecutable || isBlockedMetaAction(c.id)) continue;
    const pStr = c.params && typeof c.params === "object"
      ? Object.entries(c.params).map(([k, v]) => `${k}:${String(v).replace(/\s*\(.*?\)/g, "").slice(0, 28)}`).join(", ")
      : "";
    lines.push(`- ${c.id}: ${c.title}${pStr ? ` (${pStr})` : ""}`);
  }
  __compactCatalogCache = lines.join("\n");
  return __compactCatalogCache;
}

export function shouldSkipUnifiedRouter(message) {
  const s = String(message || "").trim();
  if (!s || s.length < 4 || s.length > 3000) return true;
  if (/^(hi|hii+|hello|hey|yo|sup|namaste|ok|okay|k|thanks|thank you|thx|bye|good (morning|afternoon|evening|night)|hmm+|nice|cool|great|wow)[.!?\s]*$/i.test(s)) {
    return true;
  }
  // Pure simple arithmetic like "2+2" or "what is 2+2?"
  if (/^(?:what is |calculate )?\d+\s*[+\-*/]\s*\d+\s*\??$/i.test(s)) return true;
  return false;
}

/**
 * Pure AI Unified Action Router — decides with ZERO brittle keyword tables whether
 * a plain chat message (English, Hindi, Hinglish, etc.) should execute ANY of NEXUS's
 * safe auto-executable tools right inside chat, or stay in normal conversational chat.
 */
export async function decideUnifiedChatAction(message, deps = {}) {
  if (shouldSkipUnifiedRouter(message) || !deps?.runLLM) {
    return { decision: "chat", skipped: true };
  }
  // Safety check: if message is asking how something works / factual question, let LLM decide carefully.
  const catalog = getCompactAutoExecutableCatalog();
  const routerPrompt = `You are NEXUS's unified AI action router. Read the user's message (English, Hindi, or Hinglish) and decide whether it should IMMEDIATELY execute one of NEXUS's real backend capabilities OR stay a normal text chat answer.

AVAILABLE AUTO-EXECUTABLE CAPABILITIES (exact id: title (params)):
${catalog}

USER MESSAGE:
"${sanitizeText(message, 1200)}"

Return ONLY valid JSON (no markdown fences):
{"decision":"invoke"|"chat","action":"exact_id_or_empty","args":{...exact params...},"reason":"short"}

STRICT RULES:
1. Return "invoke" whenever the user wants a concrete tool/artifact generated, fetched, computed, converted, scheduled, or executed RIGHT NOW — including images (image_generate), QR codes (qr_generate), Excel/Word/PDF/CSV exports (doc_export), real photos (real_photo), podcasts (audio_overview), TTS (tts_speak), soundscapes (audio_sfx), EMI/SIP/GST/tax/FX math (smart_calc), JWT/cron/regex/hash/JSON tools (dev_tools), translations (translate), YouTube summaries (youtube), flashcards (flashcards), quiz (quiz), clarifying options (clarify), interactive slides/dashboard/sheet/3D (artifact_studio), live stateful apps (artifact_live_create), living wikis (wiki_create), verified places/shopping/travel/compare cards (action_card), 4-agent council debate (council), deep research (deep_research), deeper search (deeper_search), reminders (reminder), prompt enhancement (prompt_enhance), code diff edit (code_edit), memory save (memory_save), briefings (briefing_create), etc.
2. Return "chat" for:
   - Normal questions, explanations, definitions, facts, opinions, coding help, essays, summaries of pasted prose, casual chat.
   - Questions about what something looks like (e.g. "What does a tiger look like?", "Tell me about the Taj Mahal") — NEVER invoke image_generate or real_photo for factual visual questions unless the user explicitly asks to show/find/fetch a photo!
   - Requests asking you to WRITE a prompt for another AI (e.g. "write a Midjourney prompt for a car") — that is "chat".
   - Requests asking for HTML/CSS/SVG/JS code directly in a code block (unless they explicitly want an interactive app/slides/dashboard built via artifact_studio or artifact_live_create).
   - Questions asking to RECALL a memory (e.g. "mere father ka naam kya hai?", "what is my name?") — return "chat" so injected memory & vector recall answer naturally!
   - Requests that mention connecting/authorizing external apps or admin/billing/deleting.
3. Parameter precision when decision is "invoke":
   - qr_generate: put the exact URL/UPI/Wi-Fi/text in "text" (NEVER include conversational filler like "ka qr bana do").
   - image_generate: write a vivid, detailed English visual prompt in "prompt".
   - memory_save: ONLY when the user's ENTIRE message is telling you a personal fact/preference to remember (e.g. "mere father ka naam Rajesh hai", "yaad rakhna I live in Jaipur", "remember my birthday is May 4"). Put the concise standalone fact in "fact". NEVER invoke memory_save for questions OR compound messages that also ask to write, explain, create, or answer something — return "chat" instead!
   - doc_export: set exact "format" ("xlsx"|"docx"|"pdf"|"html_print"|"csv"|"md"), "title", and full "content" containing all rows/numbers from the message.
   - translate: put the text to translate in "text" and ISO code in "targetLanguage" (e.g. "hi","ta","te","bn","mr","gu","es","fr","ja","en").
   - smart_calc: pass exact numeric fields ("mode":"emi"|"sip"|"gst"|"tax_india"|"fd"|"goal"|"currency", etc.).
   - artifact_studio: pass "template" ("slides"|"dashboard"|"sheet"|"three3d") and "topic".
   - Never fabricate URLs or IDs not in the user's message.`;

  try {
    const out = await deps.runLLM(routerPrompt, [{ role: "user", content: routerPrompt }], {
      webSearch: false,
      priority: "speed",
      taskType: "general",
      maxTokens: 260,
      temperature: 0
    });
    const parsed = safeParseJson(out?.response, null);
    if (!parsed || parsed.decision !== "invoke" || !parsed.action) {
      return { decision: "chat", reason: parsed?.reason || "" };
    }
    const actionId = String(parsed.action).trim();
    if (isBlockedMetaAction(actionId)) {
      return { decision: "chat", reason: "blocked" };
    }
    const schema = getCapabilitySchema(actionId);
    if (!schema.found || schema.risk === "high" || schema.autoExecutable === false) {
      return { decision: "chat", reason: "not_auto_executable" };
    }
    return {
      decision: "invoke",
      action: schema.id,
      title: schema.title,
      args: (parsed.args && typeof parsed.args === "object") ? parsed.args : {},
      reason: String(parsed.reason || "")
    };
  } catch (err) {
    return { decision: "chat", error: String(err?.message || "router_failed") };
  }
}
