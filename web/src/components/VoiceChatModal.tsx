import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, Pause, Play, Radio, Square, Volume2, X } from "lucide-react";
import { loadCredentials } from "../lib/api";
import type { NexusPrefs } from "../lib/prefs";

type VoiceState = "idle" | "listening" | "thinking" | "speaking";

interface VoiceTurn {
  role: "user" | "ai";
  text: string;
  voiceMeta?: string;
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
  const [handsFree, setHandsFree] = useState(true);
  const [paused, setPaused] = useState(false);
  const [liveCaption, setLiveCaption] = useState("");
  const [voiceEngineBadge, setVoiceEngineBadge] = useState("Groq Whisper · Neural Voice");
  const [turns, setTurns] = useState<VoiceTurn[]>([]);
  const [lang, setLang] = useState(
    prefs.dictationLang && prefs.dictationLang !== "auto"
      ? prefs.dictationLang.split("-")[0]
      : "en"
  );
  const [showLog, setShowLog] = useState(true);
  const [errorNote, setErrorNote] = useState("");
  const [micLevel, setMicLevel] = useState(0);

  const openRef = useRef(open);
  const mutedRef = useRef(muted);
  const handsFreeRef = useRef(handsFree);
  openRef.current = open;
  mutedRef.current = muted;
  handsFreeRef.current = handsFree;

  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number>(0);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string>("");
  const abortRef = useRef<AbortController | null>(null);
  const sendingRef = useRef(false);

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
    if (audioElRef.current) {
      try {
        audioElRef.current.pause();
        audioElRef.current.currentTime = 0;
      } catch {}
      audioElRef.current = null;
    }
    if (audioUrlRef.current) {
      try { URL.revokeObjectURL(audioUrlRef.current); } catch {}
      audioUrlRef.current = "";
    }
    try { window.speechSynthesis?.cancel(); } catch {}
    setPaused(false);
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

  const startListeningRef = useRef<() => void>(() => {});

  const playAudioBlob = useCallback((blob: Blob, onDone: () => void) => {
    stopPlayback();
    const url = URL.createObjectURL(blob);
    audioUrlRef.current = url;
    const el = new Audio(url);
    audioElRef.current = el;
    setState("speaking");
    el.onended = () => {
      stopPlayback();
      onDone();
    };
    el.onerror = () => {
      stopPlayback();
      onDone();
    };
    void el.play().catch(() => {
      stopPlayback();
      onDone();
    });
  }, [stopPlayback]);

  const sendAudioToVoiceEndpoint = useCallback(async (audioBlob: Blob) => {
    if (!openRef.current || sendingRef.current) return;
    if (audioBlob.size < 1200) {
      // Too short / silent clip
      if (openRef.current && !mutedRef.current && handsFreeRef.current) {
        startListeningRef.current();
      } else {
        setState("idle");
      }
      return;
    }

    sendingRef.current = true;
    setState("thinking");
    setLiveCaption("Transcribing with Groq Whisper & thinking…");
    setErrorNote("");

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      const creds = loadCredentials();
      const fd = new FormData();
      const ext = audioBlob.type.includes("mp4") ? "m4a" : audioBlob.type.includes("ogg") ? "ogg" : "webm";
      fd.append("audio", audioBlob, `voice.${ext}`);
      fd.append("language", lang);

      const res = await fetch("/voice-chat", {
        method: "POST",
        headers: {
          "X-User-ID": creds.userId,
          "X-API-Key": creds.apiKey,
          "X-Session-ID": sessionId || "voice-session"
        },
        body: fd,
        signal: ctrl.signal
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({ error: `Voice error (${res.status})` }));
        throw new Error(errJson?.error || `Voice request failed (${res.status})`);
      }

      const ct = res.headers.get("content-type") || "";
      if (ct.startsWith("audio/")) {
        const transcript = decodeURIComponent(res.headers.get("X-Transcript") || "").trim();
        const aiReply = decodeURIComponent(res.headers.get("X-Response") || "").trim();
        const provider = res.headers.get("X-Provider") || "NEXUS Neural Voice";
        const voiceName = res.headers.get("X-Voice") || "";
        setVoiceEngineBadge(`Groq Whisper · ${provider}${voiceName ? ` (${voiceName})` : ""}`);

        if (transcript) {
          setTurns((t) => [...t.slice(-14), { role: "user", text: transcript }]);
        }
        if (aiReply) {
          setTurns((t) => [...t.slice(-14), { role: "ai", text: aiReply, voiceMeta: provider }]);
          setLiveCaption(aiReply.slice(0, 180));
        }
        if (transcript && aiReply) onTurnComplete?.(transcript, aiReply);

        const replyAudio = await res.blob();
        playAudioBlob(replyAudio, () => {
          if (openRef.current && !mutedRef.current && handsFreeRef.current) {
            startListeningRef.current();
          } else if (openRef.current) {
            setState("idle");
          }
        });
      } else {
        // JSON fallback when backend TTS provider was unavailable
        const data = await res.json().catch(() => ({}));
        const transcript = String(data?.transcript || "").trim();
        const aiReply = String(data?.response || data?.error || "").trim();
        if (transcript) setTurns((t) => [...t.slice(-14), { role: "user", text: transcript }]);
        if (aiReply) {
          setTurns((t) => [...t.slice(-14), { role: "ai", text: aiReply }]);
          setLiveCaption(aiReply.slice(0, 180));
        }
        if (transcript && aiReply) onTurnComplete?.(transcript, aiReply);
        if (aiReply && "speechSynthesis" in window) {
          setState("speaking");
          const u = new SpeechSynthesisUtterance(aiReply.replace(/[*_#`>]/g, "").slice(0, 800));
          u.lang = lang === "hi" ? "hi-IN" : "en-IN";
          u.onend = () => {
            if (openRef.current && !mutedRef.current && handsFreeRef.current) startListeningRef.current();
            else setState("idle");
          };
          window.speechSynthesis.speak(u);
        } else {
          setState("idle");
        }
      }
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        setErrorNote(err?.message || "Voice chat failed");
        setState("idle");
      }
    } finally {
      abortRef.current = null;
      sendingRef.current = false;
    }
  }, [lang, onTurnComplete, playAudioBlob, sessionId]);

  const startListening = useCallback(async () => {
    if (!openRef.current || mutedRef.current || sendingRef.current) return;
    stopPlayback();
    stopRecordingRaw(true);
    setErrorNote("");

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
      if (!openRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;

      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
      const rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" });
        chunksRef.current = [];
        void sendAudioToVoiceEndpoint(blob);
      };
      recRef.current = rec;
      rec.start(250);
      setState("listening");
      setLiveCaption("Listening… speak naturally (zero-beep Groq Whisper)");

      // Real-time AudioContext RMS meter + Hands-Free Silence VAD
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        let heardSpeech = false;
        let speechStartedAt = 0;
        let lastVoiceAt = Date.now();
        const startedAt = Date.now();

        const tick = () => {
          if (!openRef.current || !recRef.current || recRef.current.state !== "recording") return;
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / data.length);
          const norm = Math.min(1, rms * 5.5);
          setMicLevel(norm);

          const now = Date.now();
          if (rms > 0.028) {
            if (!heardSpeech) {
              heardSpeech = true;
              speechStartedAt = now;
              setLiveCaption("Hearing you…");
            }
            lastVoiceAt = now;
          }

          // Auto-send after 1.45s of silence once speech was detected (hands-free mode)
          if (handsFreeRef.current && heardSpeech && now - speechStartedAt > 450 && now - lastVoiceAt > 1450) {
            stopRecordingRaw(false);
            return;
          }
          // Safety cap at 25 seconds per turn
          if (now - startedAt > 25000) {
            stopRecordingRaw(false);
            return;
          }
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      }
    } catch (err: any) {
      setErrorNote(err?.name === "NotAllowedError"
        ? "Microphone permission denied. Please allow mic access."
        : (err?.message || "Could not access microphone"));
      setState("idle");
    }
  }, [sendAudioToVoiceEndpoint, stopPlayback, stopRecordingRaw]);

  startListeningRef.current = () => { void startListening(); };

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      stopRecordingRaw(true);
      stopPlayback();
      setState("idle");
      setLiveCaption("");
      return;
    }
    const timer = window.setTimeout(() => { void startListening(); }, 180);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
      stopRecordingRaw(true);
      stopPlayback();
    };
  }, [open, startListening, stopPlayback, stopRecordingRaw]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleOrbTap = () => {
    if (state === "speaking") {
      // Interrupt AI & start listening immediately
      stopPlayback();
      void startListening();
    } else if (state === "listening") {
      // Finish speaking & send to /voice-chat right now
      stopRecordingRaw(false);
    } else if (state === "thinking") {
      abortRef.current?.abort();
      setState("idle");
    } else {
      setMuted(false);
      mutedRef.current = false;
      void startListening();
    }
  };

  const togglePause = () => {
    if (state !== "speaking" || !audioElRef.current) return;
    if (audioElRef.current.paused) {
      void audioElRef.current.play();
      setPaused(false);
    } else {
      audioElRef.current.pause();
      setPaused(true);
    }
  };

  const orbScale = state === "listening" ? 1 + micLevel * 0.24 : 1;

  return (
    <div className="nx-voice-bg" role="dialog" aria-modal="true" aria-label="NEXUS Live Speech-to-Speech">
      <div className="nx-voice-card nx-voice-card-pro">
        <div className="nx-voice-top">
          <div className="nx-row-nowrap" style={{ gap: 8 }}>
            <span className={`nx-voice-dot ${state}`} />
            <div>
              <strong style={{ fontSize: 14, display: "block", lineHeight: 1.2 }}>NEXUS Live Voice</strong>
              <span className="nx-muted" style={{ fontSize: 11 }}>{voiceEngineBadge}</span>
            </div>
          </div>
          <div className="nx-row-nowrap" style={{ gap: 6 }}>
            <select
              className="nx-select"
              style={{ height: 30, fontSize: 11.5 }}
              value={lang}
              onChange={(e) => setLang(e.target.value)}
            >
              <option value="en">English / Hinglish</option>
              <option value="hi">Hindi (हिन्दी)</option>
            </select>
            <button
              type="button"
              className={`nx-chip${handsFree ? " active" : ""}`}
              onClick={() => setHandsFree((v) => !v)}
              title="Auto-send after silence & continuous conversation"
            >
              <Radio size={11} /> {handsFree ? "Auto" : "Manual"}
            </button>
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
            style={{ transform: `scale(${orbScale.toFixed(3)})` }}
            onClick={handleOrbTap}
            aria-label={state === "speaking" ? "Interrupt and speak" : state === "listening" ? "Send voice now" : "Start speaking"}
          >
            <span className="nx-voice-orb-ring r1" />
            <span className="nx-voice-orb-ring r2" />
            <span className="nx-voice-orb-core">
              {state === "listening" ? <Mic size={30} /> : state === "speaking" ? <Volume2 size={30} /> : <Mic size={28} />}
            </span>
          </button>

          <div className="nx-voice-status">
            <strong>
              {state === "listening"
                ? "Listening… (tap orb to send)"
                : state === "thinking"
                  ? "Thinking & generating voice…"
                  : state === "speaking"
                    ? "NEXUS is speaking (tap to interrupt)"
                    : "Tap the orb to start talking"}
            </strong>
            {liveCaption && <p className="nx-voice-caption">{liveCaption}</p>}
            {errorNote && <p className="nx-voice-err">{errorNote}</p>}
          </div>
        </div>

        {showLog && turns.length > 0 && (
          <div className="nx-voice-log">
            {turns.map((t, i) => (
              <div key={i} className={`nx-voice-turn ${t.role}`}>
                <span className="nx-voice-turn-role">{t.role === "user" ? "You" : "NEXUS"}</span>
                <span>{t.text}</span>
              </div>
            ))}
          </div>
        )}

        <div className="nx-voice-controls">
          <button
            type="button"
            className={`nx-btn${muted ? " danger" : ""}`}
            onClick={() => {
              const next = !muted;
              setMuted(next);
              mutedRef.current = next;
              if (next) {
                stopRecordingRaw(true);
                setState("idle");
              } else {
                void startListening();
              }
            }}
          >
            {muted ? <><MicOff size={15} /> Unmute</> : <><Mic size={15} /> Mute</>}
          </button>

          {state === "speaking" && (
            <button type="button" className="nx-btn" onClick={togglePause}>
              {paused ? <><Play size={15} /> Resume</> : <><Pause size={15} /> Pause</>}
            </button>
          )}

          {state === "listening" && (
            <button type="button" className="nx-btn primary" onClick={() => stopRecordingRaw(false)}>
              <Square size={13} /> Send now
            </button>
          )}

          <button type="button" className="nx-btn danger" onClick={onClose}>
            End voice
          </button>
        </div>
      </div>
    </div>
  );
}
