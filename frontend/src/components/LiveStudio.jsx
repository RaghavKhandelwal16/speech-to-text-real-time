import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Globe2,
  Loader2,
  Mic,
  MicOff,
  Save,
  Sparkles,
  Trash2,
  Volume2,
} from "lucide-react";
import { api, getWebSocketUrl } from "../api/client";
import { MicrophoneStreamer } from "../utils/audioStreamer";

const LANGUAGE_OPTIONS = [
  { value: "auto", label: "Multilingual (Auto • Hindi + English)" },
  { value: "hi-en", label: "Hinglish / Code-Switch (Hindi + English)" },
  { value: "hi", label: "Hindi (हिन्दी)" },
  { value: "en", label: "English" },
];

export default function LiveStudio({ modelsInfo, onSaved, onSpeakText }) {
  const [recording, setRecording] = useState(false);
  const [statusText, setStatusText] = useState("Ready to transcribe");
  const [loadingModel, setLoadingModel] = useState(false);
  const [languageMode, setLanguageMode] = useState("hi-en");
  const [selectedModel, setSelectedModel] = useState("whisper-base");
  const [engineMode, setEngineMode] = useState("whisper");
  const [autoSave, setAutoSave] = useState(true);

  const [segments, setSegments] = useState([]);
  const [partialText, setPartialText] = useState("");
  const [detectedLang, setDetectedLang] = useState("hi-en");
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [audioLevel, setAudioLevel] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [banner, setBanner] = useState(null);

  const wsRef = useRef(null);
  const streamerRef = useRef(null);
  const timerRef = useRef(null);
  const stopTimeoutRef = useRef(null);
  const startTimeRef = useRef(0);
  const segmentsRef = useRef([]);
  const autoSavedRef = useRef(false);

  useEffect(() => {
    segmentsRef.current = segments;
  }, [segments]);

  useEffect(() => {
    if (modelsInfo?.default_model) {
      setSelectedModel(modelsInfo.default_model);
    }
  }, [modelsInfo]);

  useEffect(() => {
    return () => {
      cleanupSession();
    };
  }, []);

  const fullText = useMemo(() => {
    const finals = segments.map((s) => s.text).join(" ").trim();
    return [finals, partialText].filter(Boolean).join(" ").trim();
  }, [segments, partialText]);

  const finalOnlyText = useMemo(() => segments.map((s) => s.text).join(" ").trim(), [segments]);

  async function cleanupSession() {
    if (stopTimeoutRef.current) {
      clearTimeout(stopTimeoutRef.current);
      stopTimeoutRef.current = null;
    }
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamerRef.current) {
      await streamerRef.current.stop();
      streamerRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
  }

  async function saveTranscript(explicitSegments, explicitDuration) {
    const segs = explicitSegments ?? segmentsRef.current;
    const text = segs.map((s) => s.text).join(" ").trim() || partialText.trim();
    if (!text) return null;

    setSaving(true);
    try {
      const langs = new Set(segs.map((s) => s.language).filter(Boolean));
      const resolvedLang =
        langs.size > 1 || (langs.has("hi") && langs.has("en"))
          ? "hi-en"
          : Array.from(langs)[0] || detectedLang || languageMode;

      const created = await api.createTranscription({
        title: title.trim(),
        transcript_text: text,
        detected_language: resolvedLang,
        language_mode: languageMode,
        engine: engineMode === "gemini_live" ? "gemini-live" : `${selectedModel}-onnx`,
        source_type: "live_mic",
        duration_seconds: explicitDuration ?? elapsedSec,
        segments: segs,
        notes: notes.trim(),
        is_starred: false,
      });
      autoSavedRef.current = true;
      setBanner({ type: "success", text: `Saved "${created.title}" to database.` });
      onSaved?.(created);
      return created;
    } catch (err) {
      setBanner({ type: "error", text: err.message });
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function startRecording() {
    setBanner(null);
    autoSavedRef.current = false;
    setPartialText("");
    setElapsedSec(0);
    setStatusText("Connecting to real-time STT stream...");

    const ws = new WebSocket(getWebSocketUrl("/ws/transcribe"));
    ws.binaryType = "arraybuffer";
    wsRef.current = ws;

    ws.onopen = async () => {
      ws.send(
        JSON.stringify({
          type: "config",
          language: languageMode,
          model: selectedModel,
          engine: engineMode,
        })
      );

      try {
        const streamer = new MicrophoneStreamer({
          onLevel: (lvl) => setAudioLevel(lvl),
          onPcmFrame: (pcmBuffer) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(pcmBuffer);
            }
          },
        });
        await streamer.start();
        streamerRef.current = streamer;
        setRecording(true);
        startTimeRef.current = Date.now();
        timerRef.current = setInterval(() => {
          setElapsedSec(Math.round((Date.now() - startTimeRef.current) / 100) / 10);
        }, 200);
      } catch (micErr) {
        setBanner({
          type: "error",
          text: `Microphone access failed: ${micErr.message}. Please allow mic permission in your browser.`,
        });
        await cleanupSession();
        setRecording(false);
        setStatusText("Microphone permission required");
      }
    };

    ws.onmessage = async (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }

      if (data.type === "status") {
        if (data.status === "loading_model") {
          setLoadingModel(true);
          setStatusText(`Loading ${data.engine} (first run downloads model)...`);
        } else if (data.status === "listening" || data.status === "connected") {
          setLoadingModel(false);
          setStatusText(`Listening live (${data.engine})`);
        } else if (data.status === "finalizing") {
          setStatusText("Finishing queued audio segments...");
        }
      } else if (data.type === "warning") {
        setBanner({ type: "warning", text: data.message });
      } else if (data.type === "partial") {
        setPartialText(data.text || "");
        if (data.detected_language) setDetectedLang(data.detected_language);
      } else if (data.type === "final" && data.segment) {
        setPartialText("");
        setDetectedLang(data.segment.language || detectedLang);
        setSegments((prev) => [...prev, data.segment]);
      } else if (data.type === "stopped") {
        setStatusText("Session stopped");
        if (autoSave && !autoSavedRef.current && segmentsRef.current.length > 0) {
          await saveTranscript(segmentsRef.current, Math.round((Date.now() - startTimeRef.current) / 100) / 10);
        }
        await cleanupSession();
      } else if (data.type === "error") {
        setBanner({ type: "error", text: data.message });
      }
    };

    ws.onerror = () => {
      setBanner({ type: "error", text: "WebSocket connection error. Is the backend running?" });
    };

    ws.onclose = () => {
      setRecording(false);
      setLoadingModel(false);
    };
  }

  async function stopRecording() {
    setRecording(false);
    setStatusText("Finalizing utterance...");
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamerRef.current) {
      await streamerRef.current.stop();
      streamerRef.current = null;
    }
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "stop" }));
      // Generous safety timeout while background worker drains queued 1-min segments
      stopTimeoutRef.current = setTimeout(async () => {
        if (wsRef.current) {
          if (autoSave && !autoSavedRef.current && segmentsRef.current.length > 0) {
            await saveTranscript(segmentsRef.current, elapsedSec);
          }
          await cleanupSession();
          setStatusText("Session stopped");
        }
      }, 30000);
    } else {
      await cleanupSession();
    }
  }

  function handleClear() {
    setSegments([]);
    setPartialText("");
    setTitle("");
    setNotes("");
    setElapsedSec(0);
    setBanner(null);
    autoSavedRef.current = false;
  }

  async function handleCopy() {
    if (!fullText) return;
    await navigator.clipboard.writeText(fullText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  const bars = Array.from({ length: 24 }, (_, idx) => {
    const wave = Math.sin((idx / 24) * Math.PI) * (0.35 + audioLevel * 0.95);
    const heightPct = recording ? Math.max(12, Math.min(100, Math.round(wave * 100))) : 14;
    return heightPct;
  });

  return (
    <div className="space-y-6">
      {banner && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            banner.type === "error"
              ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
              : banner.type === "warning"
                ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
          }`}
        >
          {banner.text}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Controls Card */}
        <div className="space-y-5 rounded-2xl border border-slate-800 bg-slate-900/60 p-5 lg:col-span-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">Microphone &amp; Model</h2>
            <span className="rounded-md bg-slate-800 px-2 py-1 font-mono text-xs text-slate-300">
              {elapsedSec.toFixed(1)}s
            </span>
          </div>

          <div className="space-y-3">
            <label className="block text-xs font-medium text-slate-400">
              <span className="mb-1.5 flex items-center gap-1.5">
                <Globe2 className="h-3.5 w-3.5 text-indigo-400" />
                Language Mode
              </span>
              <select
                disabled={recording}
                value={languageMode}
                onChange={(e) => setLanguageMode(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-indigo-500 disabled:opacity-60"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-400">
              <span className="mb-1.5 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
                Speech-to-Text Engine
              </span>
              <select
                disabled={recording}
                value={engineMode === "gemini_live" ? "gemini_live" : selectedModel}
                onChange={(e) => {
                  if (e.target.value === "gemini_live") {
                    setEngineMode("gemini_live");
                  } else {
                    setEngineMode("whisper");
                    setSelectedModel(e.target.value);
                  }
                }}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-indigo-500 disabled:opacity-60"
              >
                {(modelsInfo?.models || []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
                <option value="gemini_live">
                  Gemini Flash API {modelsInfo?.gemini_live_available ? "(Configured • Cloud Multilingual)" : "(Needs API Key)"}
                </option>
              </select>
            </label>

            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs text-slate-300">
              <span>Auto-save to Database on Stop</span>
              <input
                type="checkbox"
                checked={autoSave}
                onChange={(e) => setAutoSave(e.target.checked)}
                className="h-4 w-4 rounded accent-indigo-500"
              />
            </label>
          </div>

          {/* Audio Visualizer + Record Button */}
          <div className="rounded-2xl border border-slate-800 bg-slate-950/80 p-4 text-center">
            <div className="mb-4 flex h-14 items-end justify-center gap-1">
              {bars.map((pct, i) => (
                <span
                  key={i}
                  style={{ height: `${pct}%` }}
                  className={`w-1.5 rounded-full transition-all duration-100 ${
                    recording ? "bg-gradient-to-t from-indigo-500 to-cyan-400" : "bg-slate-800"
                  }`}
                />
              ))}
            </div>

            <button
              onClick={recording ? stopRecording : startRecording}
              disabled={loadingModel}
              className={`inline-flex w-full items-center justify-center gap-2.5 rounded-xl px-5 py-3.5 text-sm font-semibold text-white shadow-lg transition-all ${
                recording
                  ? "bg-rose-600 shadow-rose-600/30 hover:bg-rose-500"
                  : "bg-gradient-to-r from-indigo-600 to-violet-600 shadow-indigo-600/30 hover:from-indigo-500 hover:to-violet-500"
              } disabled:opacity-60`}
            >
              {loadingModel ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : recording ? (
                <MicOff className="h-5 w-5" />
              ) : (
                <Mic className="h-5 w-5" />
              )}
              <span>{recording ? "Stop Recording" : "Start Real-Time Transcription"}</span>
            </button>

            <p className="mt-2.5 text-xs text-slate-400">{statusText}</p>
          </div>

          <div className="rounded-xl border border-slate-800/80 bg-slate-950/50 p-3 text-xs text-slate-400">
            <span className="font-medium text-slate-300">Try speaking mixed Hindi &amp; English:</span>
            <p className="mt-1 italic text-slate-400">
              “Hello everyone, आज हम एक real-time multilingual speech to text application test कर रहे हैं।”
            </p>
          </div>
        </div>

        {/* Live Transcript Feed */}
        <div className="flex flex-col rounded-2xl border border-slate-800 bg-slate-900/60 p-5 lg:col-span-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <h2 className="text-base font-semibold text-white">Live Transcript</h2>
              <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-xs font-medium text-cyan-300">
                Detected: {detectedLang}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleCopy}
                disabled={!fullText}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "Copied" : "Copy"}
              </button>
              <button
                onClick={() => onSpeakText?.(fullText)}
                disabled={!fullText}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              >
                <Volume2 className="h-3.5 w-3.5 text-indigo-400" />
                Speak (TTS)
              </button>
              <button
                onClick={handleClear}
                disabled={!fullText && segments.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-rose-950/60 hover:text-rose-200 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            </div>
          </div>

          <div className="min-h-[280px] flex-1 space-y-3 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/90 p-4">
            {segments.length === 0 && !partialText && (
              <div className="flex h-56 flex-col items-center justify-center text-center text-slate-500">
                <Mic className="mb-2 h-8 w-8 opacity-40" />
                <p className="text-sm font-medium text-slate-400">No speech captured yet</p>
                <p className="mt-1 max-w-md text-xs">
                  Click <strong className="text-slate-300">Start Real-Time Transcription</strong> and speak in Hindi,
                  English, or both mixed together.
                </p>
              </div>
            )}

            {segments.map((seg, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-slate-800/80 bg-slate-900/70 px-3.5 py-2.5 transition-colors"
              >
                <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
                  <span className="font-mono">
                    {seg.start.toFixed(1)}s – {seg.end.toFixed(1)}s
                  </span>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 font-medium text-indigo-300">
                    {seg.language}
                  </span>
                </div>
                <p className="text-sm leading-relaxed text-slate-100">{seg.text}</p>
              </div>
            ))}

            {partialText && (
              <div className="rounded-xl border border-indigo-500/40 bg-indigo-500/10 px-3.5 py-2.5">
                <div className="mb-1 flex items-center gap-2 text-[11px] font-medium text-indigo-300">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-400" />
                  Live Partial Transcript
                </div>
                <p className="text-sm leading-relaxed text-indigo-100">{partialText}</p>
              </div>
            )}
          </div>

          {/* Save metadata bar */}
          <div className="mt-4 grid gap-3 sm:grid-cols-12">
            <input
              type="text"
              placeholder="Optional title (auto-generated if blank)"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500 sm:col-span-5"
            />
            <input
              type="text"
              placeholder="Optional notes / tags"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500 sm:col-span-4"
            />
            <button
              onClick={() => saveTranscript(segments, elapsedSec)}
              disabled={saving || (!finalOnlyText && !partialText)}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-45 sm:col-span-3"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save to History
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
