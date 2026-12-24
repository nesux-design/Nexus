import { useEffect, useRef, useState } from "react";
import {
  ArrowUp, BookOpen, ExternalLink, FileSpreadsheet, FileText,
  Mic, Paperclip, PanelRightOpen, Plus, RefreshCw, Scale, ShieldCheck,
  SlidersHorizontal, Sparkles, Square, ThumbsDown, ThumbsUp, Volume2,
  Copy, Check, EyeOff, Database, Globe, Brain, Search, Layers, Headphones
} from "lucide-react";
import { api, copyText, fileToBase64, streamChatSSE, uid } from "../lib/api";
import type {
  ArtifactPayload, ChatMessage, ChatMode, EffortLevel,
  ResponseStyle, ToastFn
} from "../lib/types";
import { Markdown } from "../components/Markdown";
import {
  ActionCardWidget, ClarifyWidget, CouncilGrid, DiffBlock,
  FileDownloadCard, FlashcardsWidget, QuizWidget, SourcesStrip, ThinkingTimeline
} from "../components/ChatWidgets";

interface Props {
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  conversationId: string | null;
  setConversationId: (id: string | null) => void;
  temporary: boolean;
  setTemporary: (v: boolean) => void;
  projectId: string | null;
  serifProse: boolean;
  onOpenArtifact: (a: ArtifactPayload) => void;
  onChatSaved: (title: string, convId: string | null, msgs: ChatMessage[]) => void;
  onRefreshQuota: () => void;
  pendingPrompt: string | null;
  clearPendingPrompt: () => void;
  toast: ToastFn;
}

const SLASH_CMDS = [
  { cmd: "/council ", label: "4-Agent Council", desc: "Debate with 3 specialists + consensus" },
  { cmd: "/brain ", label: "Big Brain (xhigh)", desc: "Draft → Critique → Refine deep reasoning" },
  { cmd: "/deeper ", label: "Deeper Search", desc: "Web + Hacker News + StackOverflow pulse" },
  { cmd: "/research ", label: "Deep Research", desc: "Executive multi-source cited report" },
  { cmd: "Mere monthly budget ke liye downloadable excel file bana do: Rent 18000, Food 7000, Travel 3000", label: "Excel Budget (.xlsx)", desc: "Auto-builds numeric spreadsheet with =SUM" },
  { cmd: "Is topic pe 2-host hinglish podcast bana do: ", label: "2-Host Podcast", desc: "Aarav & Meera Aura-2 audio overview" },
  { cmd: "Create flashcards for ", label: "Interactive Flashcards", desc: "Flip cards + optional SM-2 save" },
  { cmd: "Create a 5 question quiz on ", label: "Interactive Quiz", desc: "Graded MCQ with explanations" },
  { cmd: "Plan my SaaS launch (ask clarifying questions first)", label: "Clarify Card", desc: "Interactive options before planning" },
  { cmd: "Build a living wiki on ", label: "Living Wiki", desc: "Versioned, shareable knowledge page" },
  { cmd: "Create an image of ", label: "Generate Image", desc: "Original AI illustration or logo" },
  { cmd: "10 lakh loan 8.5% 10 years EMI kitni hogi?", label: "EMI Calculator", desc: "Exact deterministic India finance math" }
];

const SUGGESTIONS = [
  { label: "Excel budget w/ =SUM", prompt: "Mere monthly budget ke liye downloadable excel file bana do: Rent 18000, Food 7000, Travel 3000" },
  { label: "4-Agent Council debate", prompt: "Cloudflare Workers vs AWS Lambda for an Indian AI startup?", mode: "council" as ChatMode },
  { label: "Interactive quiz", prompt: "Create a 5 question quiz on JavaScript async/await" },
  { label: "Explore 72 superpowers", prompt: "Bhai tum kya kya kar sakte ho?" }
];

function extractAuthUrl(d: any): string | undefined {
  if (typeof d?.authorize_url === "string" && d.authorize_url.startsWith("http")) return d.authorize_url;
  if (typeof d?.mcp?.authorize_url === "string") return d.mcp.authorize_url;
  if (typeof d?.mcp?.result?.authorize_url === "string") return d.mcp.result.authorize_url;
  return undefined;
}

function extractImage(d: any): string | undefined {
  if (typeof d?.imageUrl === "string") return d.imageUrl;
  if (typeof d?.image === "string" && d.image.startsWith("data:image")) return d.image;
  const photos = d?.photos;
  if (Array.isArray(photos) && photos[0]?.url) return photos[0].url;
  return undefined;
}

export function ChatView({
  messages, setMessages, conversationId, setConversationId,
  temporary, setTemporary, projectId, serifProse,
  onOpenArtifact, onChatSaved, onRefreshQuota,
  pendingPrompt, clearPendingPrompt, toast
}: Props) {
  const [input, setInput] = useState("");
  const [mode, setMode] = useState<ChatMode>("chat");
  const [style, setStyle] = useState<ResponseStyle>("normal");
  const [effort, setEffort] = useState<EffortLevel>("medium");
  const [rag, setRag] = useState(false);
  const [optsOpen, setOptsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const taRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, messages[messages.length - 1]?.content]);

  useEffect(() => {
    if (taRef.current) {
      taRef.current.style.height = "auto";
      taRef.current.style.height = `${Math.min(taRef.current.scrollHeight, 180)}px`;
    }
  }, [input]);

  useEffect(() => {
    if (pendingPrompt) {
      const p = pendingPrompt;
      clearPendingPrompt();
      void sendMessage(p);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPrompt]);

  const stopStream = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false } : m)));
  };

  const sendMessage = async (rawText?: string, forceMode?: ChatMode) => {
    let text = (rawText ?? input).trim();
    if (!text || loading) return;

    let activeMode = forceMode || mode;
    if (text.startsWith("/council ")) { activeMode = "council"; text = text.slice(9).trim(); }
    else if (text.startsWith("/brain ")) { activeMode = "big_brain"; text = text.slice(7).trim(); }
    else if (text.startsWith("/deeper ")) { activeMode = "deeper_search"; text = text.slice(8).trim(); }
    else if (text.startsWith("/research ")) { activeMode = "deep_research"; text = text.slice(10).trim(); }

    if (!rawText) setInput("");
    setOptsOpen(false);

    const userMsg: ChatMessage = { id: uid("u"), role: "user", content: text, createdAt: new Date().toISOString() };
    const aiId = uid("a");
    const aiPlaceholder: ChatMessage = {
      id: aiId,
      role: "assistant",
      content: "",
      createdAt: new Date().toISOString(),
      streaming: true,
      thinkingSteps: [],
      userPrompt: text
    };
    const nextList = [...messages, userMsg, aiPlaceholder];
    setMessages(nextList);
    setLoading(true);

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const t0 = Date.now();

    try {
      await streamChatSSE(
        {
          message: text,
          conversationId,
          mode: activeMode,
          style,
          effort,
          temporary,
          rag,
          projectId
        },
        {
          onThinking: (stepText) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === aiId
                  ? { ...m, thinkingSteps: [...(m.thinkingSteps || []), { title: "Thinking", detail: stepText }] }
                  : m
              )
            );
          },
          onDelta: (partial) => {
            setMessages((prev) => prev.map((m) => (m.id === aiId ? { ...m, content: partial, streaming: true } : m)));
          },
          onCard: (cardType, evt) => {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== aiId) return m;
                if (cardType === "clarify" && Array.isArray(evt.questions)) return { ...m, clarify: evt.questions };
                if (cardType === "flashcards" && Array.isArray(evt.cards)) return { ...m, flashcards: evt.cards };
                if (cardType === "quiz" && Array.isArray(evt.questions)) return { ...m, quiz: evt.questions };
                return m;
              })
            );
          },
          onFinal: (data) => {
            const elapsed = Date.now() - t0;
            const art: ArtifactPayload | undefined =
              data?.artifact?.content
                ? {
                    id: data.artifact.id,
                    title: data.artifact.title || "Artifact",
                    kind: data.artifact.type === "html" || /<html|<body|<script/i.test(data.artifact.content) ? "html" : "code",
                    language: data.artifact.language,
                    content: data.artifact.content,
                    url: data.artifact.url
                  }
                : undefined;

            const updatedMsg: ChatMessage = {
              id: aiId,
              role: "assistant",
              content: data?.consensus || data?.response || data?.error || "",
              createdAt: new Date().toISOString(),
              streaming: false,
              model: data?.model,
              intent: data?.intent || activeMode,
              latencyMs: data?.latency || elapsed,
              searchPerformed: !!data?.searchPerformed,
              sources: Array.isArray(data?.sources) ? data.sources : [],
              relatedQuestions: Array.isArray(data?.relatedQuestions) ? data.relatedQuestions : [],
              nextActions: Array.isArray(data?.nextActions) ? data.nextActions : [],
              thinkingSteps: Array.isArray(data?.thinking_steps) ? data.thinking_steps : [],
              agents: Array.isArray(data?.agents) ? data.agents : [],
              disagreements: Array.isArray(data?.disagreements) ? data.disagreements : [],
              keyTakeaways: Array.isArray(data?.keyTakeaways) ? data.keyTakeaways : [],
              confidence: typeof data?.confidence === "number" ? data.confidence : undefined,
              card: data?.card,
              clarify: Array.isArray(data?.questions) && data?.intent === "clarify" ? data.questions : undefined,
              flashcards: Array.isArray(data?.cards) && data?.intent === "flashcards" ? data.cards : undefined,
              quiz: Array.isArray(data?.questions) && data?.intent === "quiz" ? data.questions : undefined,
              artifact: art,
              downloadUrl: data?.downloadUrl || (data?.base64 && data?.action === "doc_export" ? (() => {
                try {
                  const bin = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0));
                  return URL.createObjectURL(new Blob([bin], { type: data.mimeType || "application/octet-stream" }));
                } catch { return undefined; }
              })() : undefined),
              fileName: data?.fileName,
              sizeBytes: data?.sizeBytes,
              mediaUrl: data?.url || data?.audioUrl,
              authorizeUrl: extractAuthUrl(data),
              imageUrl: extractImage(data),
              invokedTitle: data?.metaDiscovery?.invokedTitle,
              diff: data?.diff,
              diffStats: data?.stats,
              userPrompt: text
            };

            if (data?.conversationId && !temporary) setConversationId(data.conversationId);

            setMessages((prev) => {
              const merged = prev.map((m) => (m.id === aiId ? { ...m, ...updatedMsg, clarify: updatedMsg.clarify || m.clarify, flashcards: updatedMsg.flashcards || m.flashcards, quiz: updatedMsg.quiz || m.quiz, thinkingSteps: updatedMsg.thinkingSteps?.length ? updatedMsg.thinkingSteps : m.thinkingSteps } : m));
              if (!temporary) onChatSaved(text.slice(0, 60), data?.conversationId || conversationId, merged);
              return merged;
            });

            if (art && art.kind === "html") onOpenArtifact(art);
            onRefreshQuota();
          }
        },
        ctrl.signal
      );
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === aiId ? { ...m, content: `Error: ${err?.message || "Request failed"}`, streaming: false } : m
          )
        );
        toast(err?.message || "Request failed", "err");
      }
    } finally {
      setLoading(false);
      abortRef.current = null;
    }
  };

  const runQuickAction = async (msg: ChatMessage, action: string, format?: string) => {
    const prompt = msg.userPrompt || msg.content.slice(0, 140);
    if (action === "variants") {
      toast("Generating 3 tone variants…");
      const d = await api({ action: "regenerate_variants", prompt });
      if (Array.isArray(d.variants) && d.variants.length) {
        setMessages((prev) =>
          prev.map((m) => (m.id === msg.id ? { ...m, variants: d.variants, activeVariant: 0, content: d.variants[0].text } : m))
        );
        toast("3 tones ready — switch tabs below answer", "ok");
      } else {
        toast(d.error || "Could not generate variants", "err");
      }
      return;
    }
    if (action === "verify_citations") {
      toast("Checking claim grounding…");
      const d = await api({ action: "verify_citations", answer: msg.content, sources: msg.sources || [] });
      toast(d.grounded !== undefined ? `Grounding score checked (${d.supportedCount ?? 0} supported)` : d.error || "Done", "ok");
      if (d.summary || d.unverifiedNumbers?.length) {
        setMessages((prev) => [
          ...prev,
          { id: uid("a"), role: "assistant", createdAt: new Date().toISOString(), intent: "verify_citations", content: `### Citation Audit\n${d.summary || JSON.stringify(d, null, 2)}` }
        ]);
      }
      return;
    }
    if (action === "tts_speak") {
      toast("Synthesizing Aura-2 speech…");
      const d = await api({ action: "tts_speak", text: msg.content.slice(0, 1800) });
      if (d.url || d.audioUrl) {
        setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, mediaUrl: d.url || d.audioUrl } : m)));
        toast("Voice ready — click Open Audio", "ok");
      } else toast(d.error || "TTS failed", "err");
      return;
    }
    if (action === "doc_export") {
      toast(`Exporting ${(format || "pdf").toUpperCase()}…`);
      const d = await api({ action: "chat_export", format: format || "pdf", title: prompt.slice(0, 48), content: msg.content });
      let dlUrl = d.downloadUrl;
      if (!dlUrl && d.base64) {
        try {
          const bin = Uint8Array.from(atob(d.base64), (c) => c.charCodeAt(0));
          dlUrl = URL.createObjectURL(new Blob([bin], { type: d.mimeType || "application/octet-stream" }));
        } catch {}
      }
      if (dlUrl) {
        setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, downloadUrl: dlUrl, fileName: d.fileName, sizeBytes: d.sizeBytes } : m)));
        toast(`Ready: ${d.fileName || "file"}`, "ok");
      } else toast(d.error || "Export failed", "err");
      return;
    }
    if (action === "audio_overview") {
      toast("Creating 2-host podcast…");
      const d = await api({ action: "audio_overview", topic: prompt.slice(0, 120), duration: "short" });
      if (d.url || d.audioUrl) {
        setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, mediaUrl: d.url || d.audioUrl } : m)));
        toast("2-host podcast ready!", "ok");
      } else toast(d.error || "Podcast failed", "err");
      return;
    }
    if (action === "council") {
      await sendMessage(prompt, "council");
      return;
    }
    if (action === "flashcards") {
      toast("Building flashcards…");
      const d = await api({ action: "flashcards", topic: prompt.slice(0, 120), count: 6, saveDeck: true });
      if (Array.isArray(d.cards) && d.cards.length) {
        setMessages((prev) => [...prev, { id: uid("a"), role: "assistant", createdAt: new Date().toISOString(), intent: "flashcards", content: `Flashcards saved to your SM-2 deck for **${prompt.slice(0, 60)}**:`, flashcards: d.cards }]);
      } else toast(d.error || "Flashcards failed", "err");
    }
  };

  const sendFeedback = async (msg: ChatMessage, rating: "up" | "down") => {
    setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, feedback: rating } : m)));
    const d = await api({ action: "answer_feedback", rating, model: msg.model || "auto", taskType: msg.intent || "chat", latencyMs: msg.latencyMs, messagePreview: (msg.userPrompt || "").slice(0, 80) });
    if (d && d.success === false) {
      toast(d.error || "Feedback could not be saved", "err");
    } else if (d?.persisted === false) {
      toast("Feedback noted locally (KV quota full today)", "info");
    } else {
      toast(rating === "up" ? "Feedback saved (+1)" : "Noted for router tuning", "ok");
    }
  };

  const handleAttach = async (file?: File) => {
    if (!file) return;
    toast(`Indexing ${file.name}…`);
    try {
      const textLike = /\.(txt|md|csv|json|js|ts|py|html|css|sql|xml)$/i.test(file.name);
      if (textLike) {
        const text = await file.text();
        const d = await api({ action: "rag_index", title: file.name, filename: file.name, content: text.slice(0, 100000) });
        if (d.success !== false) {
          setRag(true);
          toast(`Indexed ${file.name} into RAG (enabled!)`, "ok");
        } else toast(d.error || "Index failed", "err");
      } else {
        const b64 = await fileToBase64(file);
        const d = await api({ action: "file_upload", filename: file.name, mime: file.type || "application/octet-stream", base64: b64 });
        if (d.success !== false) toast(`Uploaded ${file.name}`, "ok");
        else toast(d.error || "Upload failed", "err");
      }
    } catch (e: any) {
      toast(e?.message || "Upload failed", "err");
    }
  };

  const toggleDictate = async () => {
    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        const file = new File([blob], "dictation.webm", { type: blob.type });
        toast("Transcribing voice…");
        const b64 = await fileToBase64(file);
        const d = await api({ action: "transcribe", audio_base64: b64, mime: blob.type || "audio/webm" });
        if (d.response || d.text) setInput((p) => `${p ? p + " " : ""}${String(d.response || d.text).trim()}`);
        else toast(d.error || "Transcribe failed", "err");
      };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
      toast("Listening… click mic again to stop");
    } catch {
      toast("Microphone permission denied", "err");
    }
  };

  const showSlash = input.startsWith("/") && !input.includes(" ");
  const slashMatches = showSlash
    ? SLASH_CMDS.filter((c) => c.cmd.toLowerCase().includes(input.toLowerCase()) || c.label.toLowerCase().includes(input.slice(1).toLowerCase()))
    : [];

  const composerEl = (
    <div className="nx-composer-wrap">
      {showSlash && slashMatches.length > 0 && (
        <div className="nx-slash-menu">
          {slashMatches.map((c, i) => (
            <button key={i} className="nx-slash-item" onClick={() => setInput(c.cmd)}>
              <div>
                <div style={{ fontWeight: 550, fontSize: 13 }}>{c.label}</div>
                <div className="nx-muted" style={{ fontSize: 12 }}>{c.desc}</div>
              </div>
              <span className="nx-badge">use</span>
            </button>
          ))}
        </div>
      )}

      {optsOpen && (
        <div className="nx-slash-menu" style={{ padding: 14, maxHeight: 280 }}>
          <div className="nx-grid-2" style={{ gap: 12 }}>
            <div className="nx-col" style={{ gap: 6 }}>
              <span className="nx-nav-label" style={{ padding: 0 }}>Response Style</span>
              <div className="nx-row" style={{ gap: 5 }}>
                {(["normal", "concise", "explanatory", "formal", "developer", "study"] as ResponseStyle[]).map((s) => (
                  <button key={s} className={`nx-chip${style === s ? " active" : ""}`} onClick={() => setStyle(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
            <div className="nx-col" style={{ gap: 6 }}>
              <span className="nx-nav-label" style={{ padding: 0 }}>Thinking Effort</span>
              <div className="nx-row" style={{ gap: 5 }}>
                {(["low", "medium", "high", "xhigh"] as EffortLevel[]).map((e) => (
                  <button key={e} className={`nx-chip${effort === e ? " active" : ""}`} onClick={() => setEffort(e)}>
                    {e}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="nx-row" style={{ marginTop: 10 }}>
            <button className={`nx-chip${rag ? " active" : ""}`} onClick={() => setRag((r) => !r)}>
              <Database size={12} /> RAG Docs {rag ? "ON" : "OFF"}
            </button>
            <button className={`nx-chip${temporary ? " warn" : ""}`} onClick={() => setTemporary(!temporary)}>
              <EyeOff size={12} /> Temporary {temporary ? "ON" : "OFF"}
            </button>
          </div>
        </div>
      )}

      <div className="nx-composer">
        <textarea
          ref={taRef}
          rows={1}
          value={input}
          placeholder={temporary ? "Incognito message (not saved to history or memory)…" : "Ask anything, type / for superpowers, or @ for apps…"}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void sendMessage();
            }
          }}
        />
        <div className="nx-composer-bar">
          <div className="nx-composer-tools">
            <input ref={fileRef} type="file" hidden onChange={(e) => { void handleAttach(e.target.files?.[0]); e.target.value = ""; }} />
            <button className="nx-icon-btn" title="Attach file (auto-indexes text/CSV into RAG)" onClick={() => fileRef.current?.click()}>
              <Paperclip size={16} />
            </button>
            <button className={`nx-icon-btn${optsOpen || style !== "normal" || effort !== "medium" || rag ? " active" : ""}`} title="Style, Effort, RAG & Incognito" onClick={() => setOptsOpen((o) => !o)}>
              <SlidersHorizontal size={15} />
            </button>
            <div className="nx-mode-pills">
              <button className={`nx-mode-pill${mode === "chat" ? " active" : ""}`} onClick={() => setMode("chat")}>Auto</button>
              <button className={`nx-mode-pill${mode === "big_brain" ? " active" : ""}`} onClick={() => setMode("big_brain")}><Brain size={12} /> Think</button>
              <button className={`nx-mode-pill${mode === "deeper_search" ? " active" : ""}`} onClick={() => setMode("deeper_search")}><Search size={12} /> Deep</button>
              <button className={`nx-mode-pill${mode === "deep_research" ? " active" : ""}`} onClick={() => setMode("deep_research")}><Globe size={12} /> Research</button>
              <button className={`nx-mode-pill${mode === "council" ? " active" : ""}`} onClick={() => setMode("council")}><Scale size={12} /> Council</button>
            </div>
          </div>
          <div className="nx-row-nowrap" style={{ gap: 6 }}>
            {temporary && <span className="nx-chip warn" style={{ padding: "2px 8px", fontSize: 11 }}>Temp</span>}
            {rag && <span className="nx-chip active" style={{ padding: "2px 8px", fontSize: 11 }}>RAG</span>}
            <button className={`nx-icon-btn${recording ? " active" : ""}`} title="Voice dictate" onClick={toggleDictate}>
              <Mic size={16} />
            </button>
            {loading ? (
              <button className="nx-send-btn" title="Stop generating" onClick={stopStream}>
                <Square size={12} fill="currentColor" />
              </button>
            ) : (
              <button className="nx-send-btn" title="Send" disabled={!input.trim()} onClick={() => void sendMessage()}>
                <ArrowUp size={17} strokeWidth={2.4} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  if (messages.length === 0) {
    return (
      <div className="nx-hero">
        <h1 className="nx-hero-title">What should we build today?</h1>
        <p className="nx-hero-sub">72+ superpowers wired · streaming, artifacts, research, 4-agent council, docs &amp; audio.</p>
        {composerEl}
        <div className="nx-suggestions">
          {SUGGESTIONS.map((s, i) => (
            <button key={i} className="nx-chip" onClick={() => void sendMessage(s.prompt, s.mode)}>
              <Sparkles size={12} color="var(--accent)" />
              {s.label}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="nx-chat-scroll" ref={scrollRef}>
        <div className="nx-chat-col">
          {messages.map((m) =>
            m.role === "user" ? (
              <div className="nx-msg-user" key={m.id}>
                <div className="nx-msg-user-bubble">{m.content}</div>
              </div>
            ) : (
              <div className="nx-msg-ai" key={m.id}>
                <div className="nx-msg-ai-head">
                  {m.invokedTitle && (
                    <span className="nx-badge accent"><Sparkles size={11} /> Auto-used: {m.invokedTitle}</span>
                  )}
                  {m.searchPerformed && (
                    <span className="nx-badge"><Globe size={11} /> Web verified</span>
                  )}
                  {m.intent && m.intent !== "general_chat" && m.intent !== "chat" && (
                    <span className="nx-badge">{m.intent.replace(/_/g, " ")}</span>
                  )}
                  {m.model && <span className="nx-muted" style={{ fontSize: 11.5 }}>{m.model}</span>}
                  {m.latencyMs ? <span className="nx-muted" style={{ fontSize: 11 }}>{(m.latencyMs / 1000).toFixed(1)}s</span> : null}
                </div>

                {m.thinkingSteps && m.thinkingSteps.length > 0 && <ThinkingTimeline steps={m.thinkingSteps} />}

                {m.variants && m.variants.length > 0 && (
                  <div className="nx-row" style={{ gap: 6 }}>
                    {m.variants.map((v, vi) => (
                      <button
                        key={v.style}
                        className={`nx-chip${(m.activeVariant ?? 0) === vi ? " active" : ""}`}
                        onClick={() =>
                          setMessages((prev) =>
                            prev.map((x) => (x.id === m.id ? { ...x, activeVariant: vi, content: v.text } : x))
                          )
                        }
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                )}

                {m.streaming && !m.content ? (
                  <div className="nx-row-nowrap nx-muted"><span className="nx-stream-dot" /> Thinking…</div>
                ) : (
                  <Markdown text={m.content} serif={serifProse} onOpenArtifact={onOpenArtifact} toast={toast} />
                )}
                {m.streaming && m.content && <span className="nx-stream-dot" />}

                {m.agents && m.agents.length > 0 && (
                  <CouncilGrid agents={m.agents} disagreements={m.disagreements} confidence={m.confidence} />
                )}

                {m.card && <ActionCardWidget card={m.card} />}
                {m.clarify && <ClarifyWidget questions={m.clarify} onSubmit={(ans) => void sendMessage(ans)} />}
                {m.flashcards && <FlashcardsWidget cards={m.flashcards} />}
                {m.quiz && <QuizWidget questions={m.quiz} />}
                {m.diff && <DiffBlock diff={m.diff} stats={m.diffStats} />}

                {m.imageUrl && (
                  <img
                    src={m.imageUrl}
                    alt="Generated visual"
                    style={{ maxWidth: 420, width: "100%", borderRadius: 14, border: "1px solid var(--border)" }}
                  />
                )}

                {m.artifact && (
                  <button className="nx-btn sm" style={{ alignSelf: "flex-start" }} onClick={() => onOpenArtifact(m.artifact!)}>
                    <PanelRightOpen size={14} /> Open Artifact: {m.artifact.title}
                  </button>
                )}

                {m.downloadUrl && <FileDownloadCard url={m.downloadUrl} fileName={m.fileName} sizeBytes={m.sizeBytes} />}

                {m.mediaUrl && (
                  <a href={m.mediaUrl} target="_blank" rel="noopener noreferrer" className="nx-btn sm accent" style={{ alignSelf: "flex-start", textDecoration: "none" }}>
                    <Headphones size={14} /> Open Audio / Media Player <ExternalLink size={12} />
                  </a>
                )}

                {m.authorizeUrl && (
                  <a href={m.authorizeUrl} target="_blank" rel="noopener noreferrer" className="nx-btn sm primary" style={{ alignSelf: "flex-start", textDecoration: "none" }}>
                    Authorize Connector <ExternalLink size={12} />
                  </a>
                )}

                {m.sources && m.sources.length > 0 && <SourcesStrip sources={m.sources} />}

                {!m.streaming && m.content && (
                  <>
                    <div className="nx-msg-actions">
                      <button
                        className="nx-icon-btn"
                        title="Copy answer"
                        onClick={async () => {
                          await copyText(m.content);
                          setCopiedId(m.id);
                          toast("Copied response", "ok");
                          setTimeout(() => setCopiedId(null), 1400);
                        }}
                      >
                        {copiedId === m.id ? <Check size={14} /> : <Copy size={14} />}
                      </button>
                      <button className={`nx-icon-btn${m.feedback === "up" ? " active" : ""}`} title="Helpful" onClick={() => void sendFeedback(m, "up")}>
                        <ThumbsUp size={14} />
                      </button>
                      <button className={`nx-icon-btn${m.feedback === "down" ? " active" : ""}`} title="Needs improvement" onClick={() => void sendFeedback(m, "down")}>
                        <ThumbsDown size={14} />
                      </button>
                      <button className="nx-icon-btn" title="Speak aloud (Aura-2)" onClick={() => void runQuickAction(m, "tts_speak")}>
                        <Volume2 size={14} />
                      </button>
                      <button className="nx-icon-btn" title="Generate 3 tone variants" onClick={() => void runQuickAction(m, "variants")}>
                        <Layers size={14} />
                      </button>
                      {m.userPrompt && (
                        <button className="nx-icon-btn" title="Regenerate" onClick={() => void sendMessage(m.userPrompt)}>
                          <RefreshCw size={14} />
                        </button>
                      )}
                      {m.content.length > 140 && (
                        <>
                          <button className="nx-chip" style={{ marginLeft: 4 }} onClick={() => void runQuickAction(m, "doc_export", "pdf")}><FileText size={11} /> PDF</button>
                          <button className="nx-chip" onClick={() => void runQuickAction(m, "doc_export", "xlsx")}><FileSpreadsheet size={11} /> Excel</button>
                          <button className="nx-chip" onClick={() => void runQuickAction(m, "audio_overview")}><Headphones size={11} /> Podcast</button>
                          <button className="nx-chip" onClick={() => void runQuickAction(m, "council")}><Scale size={11} /> Council</button>
                          <button className="nx-chip" onClick={() => void runQuickAction(m, "flashcards")}><BookOpen size={11} /> Cards</button>
                          {m.sources?.length ? (
                            <button className="nx-chip" onClick={() => void runQuickAction(m, "verify_citations")}><ShieldCheck size={11} /> Verify</button>
                          ) : null}
                        </>
                      )}
                    </div>

                    {m.relatedQuestions && m.relatedQuestions.length > 0 && (
                      <div className="nx-next-chips">
                        {m.relatedQuestions.slice(0, 4).map((rq, ri) => (
                          <button key={ri} className="nx-chip" onClick={() => void sendMessage(rq)}>
                            {rq}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )
          )}
        </div>
      </div>

      <div className="nx-composer-dock">{composerEl}</div>
    </>
  );
}
