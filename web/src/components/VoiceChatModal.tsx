import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, Pause, Play, Square, Volume2, X } from "lucide-react";
import { api } from "../lib/api";
import type { NexusPrefs } from "../lib/prefs";

type VoiceState = "idle" | "listening" | "thinking" | "speaking";

interface VoiceTurn {
  role: "user" | "ai";
  text: string;
}

export function VoiceChatModal({
  open,
  sessionId,
  prefs,
  onClose,
  onTurnComplete
}: {
  open: boolean;
  sessionId: string;
  prefs: NexusPrefs;
  onClose: () => void;
  onTurnComplete?: (userText: string, aiText: string) => void;
}) {
  const [state, setState] = useState<VoiceState>("idle");
  const [muted, setMuted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [liveCaption, setLiveCaption] = useState("");
  const [turns, setTurns] = useState<VoiceTurn[]>([]);
  const [lang, setLang] = useState(prefs.dictationLang && prefs.dictationLang !== "auto" ? prefs.dictationLang : "en-IN");
  const [showLog, setShowLog] = useState(true);
  const [errorNote, setErrorNote] = useState("");

  const recRef = useRef<any>(null);
  const abortRef = useRef<AbortController | null>(null);
  const openRef = useRef(open);
  const mutedRef = useRef(muted);
  openRef.current = open;
  mutedRef.current = muted;

  const stopSpeech = useCallback(() => {
    try { window.speechSynthesis?.cancel(); } catch {}
    setPaused(false);
  }, []);

  const stopListening = useCallback(() => {
    try { recRef.current?.stop(); } catch {}
    recRef.current = null;
  }, []);

  const speakAndThenListen = useCallback((replyText: string, restartFn: () => void) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setState("idle");
      return;
    }
    stopSpeech();
    const clean = String(replyText || "")
      .replace(/```[\s\S]*?```/g, " Code block omitted. ")
      .replace(/[#*_`>|~]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 1100);
    if (!clean) {
      restartFn();
      return;
    }
    setState("speaking");
    setLiveCaption(clean.slice(0, 160));
    const u = new SpeechSynthesisUtterance(clean);
    u.rate = Math.min(1.5, Math.max(0.75, Number(prefs.voiceRate) || 1.02));
    u.pitch = Math.min(1.25, Math.max(0.75, Number(prefs.voicePitch) || 1.0));
    u.lang = /[\u0900-\u097F]/.test(clean) ? "hi-IN" : lang;
    if (prefs.voiceUri) {
      const found = window.speechSynthesis.getVoices().find((v) => v.voiceURI === prefs.voiceUri);
      if (found) u.voice = found;
    }
    u.onend = () => {
      if (openRef.current && !mutedRef.current) restartFn();
      else setState("idle");
    };
    u.onerror = () => {
      if (openRef.current) setState("idle");
    };
    window.speechSynthesis.speak(u);
  }, [lang, prefs.voicePitch, prefs.voiceRate, prefs.voiceUri, stopSpeech]);

  const startListening = useCallback(() => {
    if (!openRef.current || mutedRef.current) return;
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setErrorNote("Live mic recognition is not supported in this browser. Try Chrome on Android or Desktop.");
      setState("idle");
      return;
    }
    stopListening();
    setErrorNote("");
    try {
      const rec = new SR();
      rec.lang = lang;
      rec.interimResults = true;
      rec.continuous = false;
      let finalText = "";
      rec.onstart = () => setState("listening");
      rec.onresult = (ev: any) => {
        let interim = "";
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const piece = ev.results[i][0]?.transcript || "";
          if (ev.results[i].isFinal) finalText += piece;
          else interim += piece;
        }
        setLiveCaption((finalText + interim).trim());
      };
      rec.onerror = (ev: any) => {
        if (ev?.error === "no-speech") {
          setState("idle");
          return;
        }
        setErrorNote(ev?.error === "not-allowed" ? "Microphone permission denied. Allow mic access in browser settings." : `Mic error: ${ev?.error || "unknown"}`);
        setState("idle");
      };
      rec.onend = async () => {
        recRef.current = null;
        const spoken = finalText.trim();
        if (!spoken || !openRef.current) {
          if (openRef.current) setState("idle");
          return;
        }
        setTurns((t) => [...t.slice(-14), { role: "user", text: spoken }]);
        setState("thinking");
        setLiveCaption("Thinking…");
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        try {
          const d = await api({
            action: "chat",
            sessionId,
            message: `${spoken}\n\n(Voice mode: reply naturally in 1–3 crisp spoken sentences in the same language, no Markdown tables or code blocks.)`,
            style: "concise",
            targetLanguage: prefs.defaultLanguage
          }, ctrl.signal);
          const aiText = String(d?.response || d?.consensus || d?.error || "I didn't catch that.").trim();
          setTurns((t) => [...t.slice(-14), { role: "ai", text: aiText }]);
          onTurnComplete?.(spoken, aiText);
          speakAndThenListen(aiText, () => {
            if (openRef.current && !mutedRef.current) startListening();
          });
        } catch (err: any) {
          if (err?.name !== "AbortError") {
            setErrorNote(err?.message || "Voice reply failed");
            setState("idle");
          }
        } finally {
          abortRef.current = null;
        }
      };
      recRef.current = rec;
      rec.start();
    } catch (e: any) {
      setErrorNote(e?.message || "Could not start microphone");
      setState("idle");
    }
  }, [lang, onTurnComplete, prefs.defaultLanguage, sessionId, speakAndThenListen, stopListening]);

  useEffect(() => {
    if (!open) {
      stopListening();
      stopSpeech();
      abortRef.current?.abort();
      setState("idle");
      setLiveCaption("");
      return;
    }
    const timer = window.setTimeout(() => startListening(), 220);
    return () => {
      window.clearTimeout(timer);
      stopListening();
      stopSpeech();
      abortRef.current?.abort();
    };
  }, [open, startListening, stopListening, stopSpeech]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleOrbTap = () => {
    if (state === "speaking") {
      stopSpeech();
      startListening();
    } else if (state === "listening") {
      stopListening();
    } else if (state === "thinking") {
      abortRef.current?.abort();
      setState("idle");
    } else {
      setMuted(false);
      mutedRef.current = false;
      startListening();
    }
  };

  const togglePause = () => {
    if (state !== "speaking" || !("speechSynthesis" in window)) return;
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
      setPaused(false);
    } else {
      window.speechSynthesis.pause();
      setPaused(true);
    }
  };

  return (
    <div className="nx-voice-bg" role="dialog" aria-modal="true" aria-label="NEXUS Live Voice Chat">
      <div className="nx-voice-card">
        <div className="nx-voice-top">
          <div className="nx-row-nowrap" style={{ gap: 8 }}>
            <span className={`nx-voice-dot ${state}`} />
            <strong style={{ fontSize: 14 }}>NEXUS Live Voice</strong>
          </div>
          <div className="nx-row-nowrap" style={{ gap: 8 }}>
            <select
              className="nx-select"
              style={{ height: 30, fontSize: 11.5 }}
              value={lang}
              onChange={(e) => setLang(e.target.value)}
            >
              <option value="en-IN">English / Hinglish</option>
              <option value="hi-IN">Hindi (हिन्दी)</option>
              <option value="en-US">English (US)</option>
            </select>
            <button type="button" className="nx-icon-btn" onClick={() => setShowLog((v) => !v)} title="Toggle transcript">
              <Volume2 size={15} />
            </button>
            <button type="button" className="nx-icon-btn" onClick={onClose} aria-label="Close voice chat">
              <X size={17} />
            </button>
          </div>
        </div>

        <div className="nx-voice-stage">
          <button
            type="button"
            className={`nx-voice-orb state-${state}`}
            onClick={handleOrbTap}
            aria-label={state === "speaking" ? "Interrupt and speak" : state === "listening" ? "Stop listening" : "Start speaking"}
          >
            <span className="nx-voice-orb-ring r1" />
            <span className="nx-voice-orb-ring r2" />
            <span className="nx-voice-orb-core">
              {state === "listening" ? <Mic size={30} /> : state === "speaking" ? <Volume2 size={30} /> : <Mic size={28} />}
            </span>
          </button>
          <div className="nx-voice-status">
            {state === "listening" ? "Listening — speak naturally…" :
              state === "thinking" ? "Thinking…" :
              state === "speaking" ? (paused ? "Paused — tap orb to interrupt" : "Speaking — tap orb to interrupt") :
              "Tap orb to talk"}
          </div>
          {liveCaption && <div className="nx-voice-caption">{liveCaption}</div>}
          {errorNote && <div className="nx-voice-err">{errorNote}</div>}
        </div>

        {showLog && turns.length > 0 && (
          <div className="nx-voice-log">
            {turns.slice(-4).map((t, i) => (
              <div key={i} className={`nx-voice-turn ${t.role}`}>
                <strong>{t.role === "user" ? "You" : "NEXUS"}:</strong> {t.text}
              </div>
            ))}
          </div>
        )}

        <div className="nx-voice-controls">
          <button
            type="button"
            className={`nx-voice-ctrl${muted ? " danger" : ""}`}
            onClick={() => {
              const next = !muted;
              setMuted(next);
              mutedRef.current = next;
              if (next) { stopListening(); stopSpeech(); setState("idle"); }
              else startListening();
            }}
            title={muted ? "Unmute mic" : "Mute mic"}
          >
            {muted ? <MicOff size={18} /> : <Mic size={18} />}
            <span>{muted ? "Muted" : "Mic"}</span>
          </button>
          {state === "speaking" && (
            <button type="button" className="nx-voice-ctrl" onClick={togglePause}>
              {paused ? <Play size={18} /> : <Pause size={18} />}
              <span>{paused ? "Resume" : "Pause"}</span>
            </button>
          )}
          <button type="button" className="nx-voice-ctrl" onClick={() => { stopSpeech(); abortRef.current?.abort(); setState("idle"); }}>
            <Square size={15} fill="currentColor" />
            <span>Stop</span>
          </button>
          <button type="button" className="nx-voice-ctrl end" onClick={onClose}>
            <X size={18} />
            <span>End</span>
          </button>
        </div>
      </div>
    </div>
  );
}
