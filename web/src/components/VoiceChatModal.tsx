import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown, AudioLines, Check, ChevronDown, Equal, Mic, MicOff, Settings, Volume2, VolumeX, X
} from "lucide-react";
import { loadCredentials } from "../lib/api";
import type { NexusPrefs } from "../lib/prefs";

type VoiceState = "idle" | "listening" | "thinking" | "speaking";

interface VoiceTurn {
  role: "user" | "ai";
  text: string;
  toolsUsed?: string[];
  isEmergency?: boolean;
}

export function VoiceChatModal({
  open,
  sessionId,
  conversationId,
  prefs,
  onClose,
  onTurnComplete
}: {
  open: boolean;
  sessionId: string;
  conversationId?: string | null;
  prefs: NexusPrefs;
  onClose: () => void;
  onTurnComplete?: (userText: string, aiText: string, nextConvId?: string | null) => void;
}) {
  const [state, setState] = useState<VoiceState>("idle");
  const [muted, setMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [handsFree, setHandsFree] = useState(true);
  const [voiceGender, setVoiceGender] = useState<"female" | "male">(() => {
    try { return (localStorage.getItem("nx_voice_gender") as "female" | "male") || "female"; } catch { return "female"; }
  });
  const [speed, setSpeed] = useState<number>(() => {
    try { return Number(localStorage.getItem("nx_voice_speed")) || prefs.voiceRate || 1.0; } catch { return 1.0; }
  });
  const [lang, setLang] = useState<"auto" | "hi" | "en">("auto");
  const [modelTier, setModelTier] = useState<"Fast" | "Balanced" | "Deep">("Balanced");
  const [textOnly, setTextOnly] = useState(false);
  const [quietUntil, setQuietUntil] = useState<number>(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [showTranscript, setShowTranscript] = useState(true);
  const [turns, setTurns] = useState<VoiceTurn[]>([]);
  const [liveStatus, setLiveStatus] = useState("Tap mic to talk");
  const [notice, setNotice] = useState("");
  const [micLevel, setMicLevel] = useState(0);
  const [activeConvId, setActiveConvId] = useState<string | null>(conversationId || null);

  const openRef = useRef(open);
  const mutedRef = useRef(muted);
  const speakerMutedRef = useRef(speakerMuted);
  const handsFreeRef = useRef(handsFree);
  const textOnlyRef = useRef(textOnly);
  const quietRef = useRef(quietUntil);
  const speedRef = useRef(speed);
  const modelTierRef = useRef(modelTier);
  const onTurnCompleteRef = useRef(onTurnComplete);
  openRef.current = open;
  mutedRef.current = muted;
  speakerMutedRef.current = speakerMuted;
  handsFreeRef.current = handsFree;
  textOnlyRef.current = textOnly;
  quietRef.current = quietUntil;
  speedRef.current = speed;
  modelTierRef.current = modelTier;
  onTurnCompleteRef.current = onTurnComplete;

  useEffect(() => {
    setActiveConvId(conversationId || null);
  }, [conversationId, open]);

  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.playbackRate = speed;
    }
  }, [speed]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number>(0);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioQueueRef = useRef<Array<{ blob: Blob }>>([]);
  const playingQueueRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const sendingRef = useRef(false);
  const startListeningRef = useRef<() => void>(() => {});
  const cancelledTurnRef = useRef(0);

  const scrollToBottom = useCallback(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
    }
  }, []);

  useEffect(() => { scrollToBottom(); }, [turns, liveStatus, scrollToBottom]);

  const cleanupAudioMeter = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    setMicLevel(0);
    if (audioCtxRef.current) {
      try { void audioCtxRef.current.close(); } catch {}
      audioCtxRef.current = null;
    }
  }, []);

  const stopPlayback = useCallback(() => {
    cancelledTurnRef.current += 1;
    audioQueueRef.current = [];
    playingQueueRef.current = false;
    if (audioElRef.current) {
      try {
        audioElRef.current.pause();
        audioElRef.current.src = "";
      } catch {}
    }
    try { window.speechSynthesis?.cancel(); } catch {}
  }, []);

  const stopRecordingRaw = useCallback((discard = false) => {
    cleanupAudioMeter();
    const rec = recRef.current;
    recRef.current = null;
    if (rec && rec.state !== "inactive") {
      if (discard) {
        rec.onstop = null;
        chunksRef.current = [];
      }
      try { rec.stop(); } catch {}
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, [cleanupAudioMeter]);

  const drainAudioQueue = useCallback((turnToken: number, onAllDone: () => void) => {
    if (playingQueueRef.current) return;
    const next = audioQueueRef.current.shift();
    if (!next || turnToken !== cancelledTurnRef.current || speakerMutedRef.current) {
      playingQueueRef.current = false;
      onAllDone();
      return;
    }
    playingQueueRef.current = true;
    const url = URL.createObjectURL(next.blob);
    const el = audioElRef.current || new Audio();
    audioElRef.current = el;
    el.src = url;
    el.playbackRate = speedRef.current || 1.0;
    setState("speaking");
    const finishChunk = () => {
      try { URL.revokeObjectURL(url); } catch {}
      playingQueueRef.current = false;
      if (turnToken !== cancelledTurnRef.current) return;
      if (audioQueueRef.current.length > 0) {
        drainAudioQueue(turnToken, onAllDone);
      } else {
        onAllDone();
      }
    };
    el.onended = finishChunk;
    el.onerror = finishChunk;
    void el.play().catch(finishChunk);
  }, []);

  const base64ToBlob = (b64: string, mime: string) => {
    const bin = atob(b64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime || "audio/mpeg" });
  };

  const speakBrowserFallback = useCallback((text: string, activeLang: string, onDone: () => void) => {
    if (speakerMutedRef.current || textOnlyRef.current || typeof window === "undefined" || !("speechSynthesis" in window)) {
      onDone();
      return;
    }
    setNotice("Using device voice fallback (server audio unavailable).");
    setState("speaking");
    try {
      const u = new SpeechSynthesisUtterance(text.replace(/[*_#`>]/g, "").slice(0, 700));
      u.lang = activeLang === "hi" ? "hi-IN" : "en-IN";
      u.rate = speed;
      u.onend = onDone;
      u.onerror = onDone;
      window.speechSynthesis.speak(u);
    } catch {
      onDone();
    }
  }, [speed]);

  const sendAudioTurn = useCallback(async (audioBlob: Blob) => {
    if (!openRef.current || sendingRef.current) return;
    if (audioBlob.size < 600) {
      if (openRef.current && !mutedRef.current && handsFreeRef.current) startListeningRef.current();
      else setState("idle");
      return;
    }
    sendingRef.current = true;
    const myTurn = ++cancelledTurnRef.current;
    setState("thinking");
    setLiveStatus("Listening done · thinking…");
    setNotice("");

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    const resumeOrIdle = (shouldHangup = false) => {
      if (shouldHangup) {
        onClose();
        return;
      }
      if (openRef.current && !mutedRef.current && handsFreeRef.current && Date.now() >= quietRef.current) {
        setLiveStatus("Listening…");
        startListeningRef.current();
      } else if (openRef.current) {
        setState("idle");
        setLiveStatus("Tap mic to speak");
      }
    };

    try {
      const creds = loadCredentials();
      const fd = new FormData();
      const ext = audioBlob.type.includes("mp4") ? "m4a" : audioBlob.type.includes("ogg") ? "ogg" : "webm";
      fd.append("audio", audioBlob, `voice.${ext}`);
      fd.append("language", lang);
      fd.append("voiceGender", voiceGender);
      fd.append("speed", String(speedRef.current || 1.0));
      fd.append("modelTier", modelTierRef.current.toLowerCase());
      fd.append("textOnly", textOnlyRef.current ? "1" : "0");
      if (activeConvId) fd.append("conversationId", activeConvId);
      fd.append("history", JSON.stringify(turns.slice(-10).map((t) => ({ role: t.role === "ai" ? "assistant" : "user", content: t.text }))));

      const headers: Record<string, string> = {
        "X-Session-ID": sessionId || "voice-session"
      };
      if (creds.userId) headers["X-User-ID"] = creds.userId;
      if (creds.apiKey) headers["X-API-Key"] = creds.apiKey;

      const res = await fetch("/voice/stream", { method: "POST", headers, body: fd, signal: ctrl.signal });
      if (!res.ok || !res.body) {
        throw new Error(`Voice request failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let streamDone = false;
      let shouldHangup = false;
      let lastTranscript = "";
      let lastFullReply = "";
      let lastSpokenReply = "";
      let receivedAudio = false;
      let activeLangOut = lang === "auto" ? "en" : lang;
      let serverFallbackTts = false;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (myTurn !== cancelledTurnRef.current) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() || "";
        for (const line of lines) {
          if (!line.trim()) continue;
          let evt: any;
          try { evt = JSON.parse(line); } catch (parseErr) { console.warn("[voice_stream] malformed NDJSON line:", parseErr); continue; }
          if (evt.type === "error") {
            throw new Error(evt.error || "Voice error");
          }
          if (evt.type === "transcript") {
            lastTranscript = String(evt.text || "").trim();
            if (evt.language === "hi" || evt.language === "en") activeLangOut = evt.language;
            if (lastTranscript) {
              setTurns((prev) => [...prev.slice(-24), { role: "user", text: lastTranscript }]);
              setLiveStatus("Thinking…");
            }
          } else if (evt.type === "meta") {
            if (evt.conversationId) setActiveConvId(evt.conversationId);
            lastFullReply = String(evt.fullReply || "").trim();
            lastSpokenReply = String(evt.spokenReply || lastFullReply).trim();
            const isEm = evt.control?.type === "emergency";
            if (evt.control?.type === "language" && (evt.control.lang === "hi" || evt.control.lang === "en")) {
              setLang(evt.control.lang);
            } else if (evt.control?.type === "quiet") {
              const mins = Number(evt.control.minutes) || 5;
              setQuietUntil(Date.now() + mins * 60000);
              setNotice(`Quiet mode for ${mins} minutes.`);
            } else if (evt.control?.type === "output_mode") {
              setTextOnly(Boolean(evt.control.textOnly));
            } else if (evt.control?.type === "hangup") {
              shouldHangup = true;
            }
            if (lastFullReply) {
              setTurns((prev) => [...prev.slice(-24), {
                role: "ai",
                text: lastFullReply,
                toolsUsed: Array.isArray(evt.toolsUsed) ? evt.toolsUsed : [],
                isEmergency: isEm
              }]);
              if (lastTranscript) onTurnCompleteRef.current?.(lastTranscript, lastFullReply, evt.conversationId || activeConvId);
            }
          } else if (evt.type === "audio" && evt.data && !textOnlyRef.current && !speakerMutedRef.current) {
            receivedAudio = true;
            const blob = base64ToBlob(evt.data, evt.mime || "audio/mpeg");
            audioQueueRef.current.push({ blob });
            drainAudioQueue(myTurn, () => {
              if (streamDone) resumeOrIdle(shouldHangup);
            });
          } else if (evt.type === "done") {
            streamDone = true;
            serverFallbackTts = Boolean(evt.fallbackTts);
          }
        }
      }

      if (myTurn !== cancelledTurnRef.current) return;
      if (receivedAudio) {
        if (!playingQueueRef.current && audioQueueRef.current.length === 0) {
          resumeOrIdle(shouldHangup);
        }
      } else if (serverFallbackTts && lastSpokenReply && !textOnlyRef.current && !speakerMutedRef.current) {
        speakBrowserFallback(lastSpokenReply, activeLangOut, () => resumeOrIdle(shouldHangup));
      } else {
        resumeOrIdle(shouldHangup);
      }
    } catch (err: any) {
      if (err?.name !== "AbortError" && myTurn === cancelledTurnRef.current) {
        setNotice(err?.message || "Voice connection interrupted. Tap mic to retry.");
        setState("idle");
        setLiveStatus("Tap mic to retry");
      }
    } finally {
      abortRef.current = null;
      sendingRef.current = false;
    }
  }, [activeConvId, drainAudioQueue, lang, onClose, sessionId, speakBrowserFallback, turns, voiceGender]);

  const startListening = useCallback(async () => {
    if (!openRef.current || mutedRef.current || sendingRef.current) return;
    stopPlayback();
    stopRecordingRaw(true);
    // Unlock audio element on user gesture for mobile autoplay reliability
    if (!audioElRef.current) {
      audioElRef.current = new Audio();
      audioElRef.current.preload = "auto";
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      if (!openRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
      const rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = () => {
        const type = rec.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type });
        chunksRef.current = [];
        void sendAudioTurn(blob);
      };
      recRef.current = rec;
      rec.start(120);
      setState("listening");
      setLiveStatus("Listening…");

      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        let speechSeen = false;
        let silenceStart = 0;
        const startedAt = Date.now();
        const tick = () => {
          if (!openRef.current || recRef.current !== rec) return;
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / data.length);
          setMicLevel(Math.min(1, rms * 5.2));
          const now = Date.now();
          if (rms > 0.045) {
            speechSeen = true;
            silenceStart = 0;
          } else if (speechSeen && handsFreeRef.current) {
            if (!silenceStart) silenceStart = now;
            else if (now - silenceStart > 1050) {
              stopRecordingRaw(false);
              return;
            }
          } else if (!speechSeen && handsFreeRef.current && now - startedAt > 14000) {
            stopRecordingRaw(true);
            setState("idle");
            setLiveStatus("Tap mic to talk");
            return;
          }
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      }
    } catch (micErr: any) {
      console.error("[voice_mic] getUserMedia failed:", micErr);
      const isDenied = micErr?.name === "NotAllowedError" || micErr?.name === "PermissionDeniedError";
      setNotice(isDenied ? "Microphone access denied. Allow mic permission in browser settings." : `Microphone unavailable: ${micErr?.message || "check device mic"}.`);
      setState("idle");
      setLiveStatus("Mic unavailable");
    }
  }, [sendAudioTurn, stopPlayback, stopRecordingRaw]);

  useEffect(() => { startListeningRef.current = () => { void startListening(); }; }, [startListening]);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      stopPlayback();
      stopRecordingRaw(true);
      setSettingsOpen(false);
      setModelOpen(false);
      setState("idle");
      return;
    }
    setTurns([]);
    setNotice("");
    setLiveStatus("Listening…");
    const t = setTimeout(() => { if (!mutedRef.current) startListeningRef.current(); }, 180);
    return () => {
      clearTimeout(t);
      abortRef.current?.abort();
      stopPlayback();
      stopRecordingRaw(true);
    };
  }, [open, stopPlayback, stopRecordingRaw]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (settingsOpen) setSettingsOpen(false);
      else if (modelOpen) setModelOpen(false);
      else {
        abortRef.current?.abort();
        stopPlayback();
        stopRecordingRaw(true);
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, settingsOpen, modelOpen, onClose, stopPlayback, stopRecordingRaw]);

  if (!open) return null;

  const isQuiet = Date.now() < quietUntil;

  const modalNode = (
    <div
      className={`nx-vchat-screen state-${state}`}
      role="dialog"
      aria-modal="true"
      aria-label="Live Voice Chat"
      onClick={() => { setSettingsOpen(false); setModelOpen(false); }}
    >
      <div className="nx-vchat-aura" aria-hidden="true" style={{ transform: `scale(${1 + micLevel * 0.14})` }} />

      <header className="nx-vchat-top" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="nx-vchat-top-btn"
          title="Toggle live transcript"
          onClick={() => setShowTranscript((v) => !v)}
        >
          <Equal size={18} />
        </button>
        <div className="nx-vchat-status-pill">
          <span className={`nx-vchat-dot ${state}`} />
          <span>{isQuiet ? "Quiet mode" : textOnly ? "Text only" : state === "speaking" ? "Speaking" : state === "thinking" ? "Thinking" : state === "listening" ? "Listening" : "Ready"}</span>
        </div>
        <button
          type="button"
          className="nx-vchat-top-btn"
          title="Voice settings"
          onClick={() => setSettingsOpen((v) => !v)}
        >
          <Settings size={18} />
        </button>
      </header>

      {settingsOpen && (
        <div className="nx-vchat-pop" onClick={(e) => e.stopPropagation()}>
          <div className="nx-vchat-pop-row">
            <span>Voice</span>
            <div className="nx-plugins-seg">
              <button type="button" className={voiceGender === "female" ? "active" : ""} onClick={() => { setVoiceGender("female"); try { localStorage.setItem("nx_voice_gender", "female"); } catch {} }}>Sarah / Riya</button>
              <button type="button" className={voiceGender === "male" ? "active" : ""} onClick={() => { setVoiceGender("male"); try { localStorage.setItem("nx_voice_gender", "male"); } catch {} }}>Adam / Orion</button>
            </div>
          </div>
          <div className="nx-vchat-pop-row">
            <span>Language</span>
            <div className="nx-plugins-seg">
              {(["auto", "hi", "en"] as const).map((l) => (
                <button key={l} type="button" className={lang === l ? "active" : ""} onClick={() => setLang(l)}>
                  {l === "auto" ? "Auto" : l === "hi" ? "हिंदी" : "EN"}
                </button>
              ))}
            </div>
          </div>
          <div className="nx-vchat-pop-row">
            <span>Speed ({speed.toFixed(2)}×)</span>
            <input type="range" min="0.8" max="1.35" step="0.05" value={speed} onChange={(e) => {
              const v = Number(e.target.value);
              setSpeed(v);
              try { localStorage.setItem("nx_voice_speed", String(v)); } catch {}
            }} />
          </div>
          <div className="nx-vchat-pop-row">
            <span>Continuous Live Call</span>
            <button type="button" className={`nx-mini-switch${handsFree ? " on" : ""}`} onClick={() => setHandsFree((v) => !v)}><span /></button>
          </div>
          <div className="nx-vchat-pop-row">
            <span>Text-only replies</span>
            <button type="button" className={`nx-mini-switch${textOnly ? " on" : ""}`} onClick={() => setTextOnly((v) => !v)}><span /></button>
          </div>
        </div>
      )}

      <main className="nx-vchat-stage" ref={scrollRef}>
        {showTranscript && turns.length > 0 ? (
          <div className="nx-vchat-feed">
            {turns.map((t, i) => (
              <div key={i} className={`nx-vchat-turn ${t.role}${t.isEmergency ? " emergency" : ""}`}>
                {t.role === "ai" && <AudioLines size={15} className="nx-vchat-wave-ico" />}
                <div>
                  <p>{t.text}</p>
                  {t.toolsUsed && t.toolsUsed.length > 0 && (
                    <div className="nx-vchat-tools">{t.toolsUsed.join(" · ")}</div>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="nx-vchat-center-idle">
            <div className={`nx-vchat-orb${state === "speaking" ? " speaking" : state === "listening" ? " listening" : state === "thinking" ? " thinking" : ""}`} style={{ transform: `scale(${1 + micLevel * 0.25})` }}>
              <AudioLines size={32} />
            </div>
            <p className="nx-vchat-status-line">{liveStatus}</p>
          </div>
        )}
        {notice && <div className="nx-vchat-notice">{notice}</div>}
      </main>

      <div className="nx-vchat-controls" onClick={(e) => e.stopPropagation()}>
        {showTranscript && turns.length > 1 && (
          <button type="button" className="nx-vchat-scroll-btn" onClick={scrollToBottom} aria-label="Scroll to latest">
            <ArrowDown size={16} />
          </button>
        )}

        <button
          type="button"
          className={`nx-vchat-mic-big${state === "listening" ? " active" : state === "speaking" ? " speaking" : ""}`}
          onClick={() => {
            if (state === "speaking" || state === "thinking") {
              abortRef.current?.abort();
              sendingRef.current = false;
              mutedRef.current = false;
              setMuted(false);
              stopPlayback();
              void startListening();
            } else if (state === "listening") {
              stopRecordingRaw(false);
            } else {
              mutedRef.current = false;
              quietRef.current = 0;
              sendingRef.current = false;
              setMuted(false);
              setQuietUntil(0);
              void startListening();
            }
          }}
          title={state === "speaking" ? "Interrupt & speak" : state === "listening" ? "Send now" : "Tap to speak"}
        >
          {muted ? <MicOff size={24} /> : <Mic size={24} />}
        </button>

        <div className="nx-vchat-bottom-bar">
          <div className="nx-row-nowrap" style={{ gap: 8 }}>
            <button
              type="button"
              className="nx-vchat-pill-ico"
              title={muted ? "Unmute mic" : "Mute mic"}
              onClick={() => {
                const next = !muted;
                mutedRef.current = next;
                setMuted(next);
                if (next) {
                  stopRecordingRaw(true);
                  setState("idle");
                  setLiveStatus("Mic muted");
                } else {
                  quietRef.current = 0;
                  sendingRef.current = false;
                  setQuietUntil(0);
                  void startListening();
                }
              }}
            >
              {muted ? <MicOff size={17} /> : <Mic size={17} />}
            </button>

            <div className="nx-model-dd-wrap">
              <button type="button" className="nx-vchat-model-pill" onClick={() => setModelOpen((v) => !v)}>
                <span>{modelTier}</span>
                <ChevronDown size={13} />
              </button>
              {modelOpen && (
                <div className="nx-vchat-model-pop">
                  {(["Fast", "Balanced", "Deep"] as const).map((tier) => (
                    <button key={tier} type="button" onClick={() => { setModelTier(tier); setModelOpen(false); }}>
                      <span>{tier}</span>
                      {modelTier === tier && <Check size={13} color="var(--accent)" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="nx-row-nowrap" style={{ gap: 10 }}>
            <button
              type="button"
              className={`nx-vchat-pill-ico${speakerMuted ? " muted" : ""}`}
              title={speakerMuted ? "Unmute speaker" : "Mute speaker"}
              onClick={() => {
                const next = !speakerMuted;
                setSpeakerMuted(next);
                if (next) stopPlayback();
              }}
            >
              {speakerMuted ? <VolumeX size={17} /> : <Volume2 size={17} />}
            </button>
            <button
              type="button"
              className="nx-vchat-close-btn"
              title="End voice chat"
              aria-label="End voice chat"
              onClick={() => {
                abortRef.current?.abort();
                stopPlayback();
                stopRecordingRaw(true);
                onClose();
              }}
            >
              <X size={20} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
