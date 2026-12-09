import { useEffect, useMemo, useState } from "react";
import { Download, Loader2, Play, Sparkles, Volume2 } from "lucide-react";
import { api } from "../api/client";

const SAMPLE_PRESETS = [
  {
    label: "Hindi + English Mixed",
    text: "नमस्ते दोस्तों! Today we are testing our real-time multilingual Speech to Text और Text to Speech system.",
  },
  {
    label: "Hindi (हिन्दी)",
    text: "आपका स्वागत है। यह एक ओपन सोर्स टेक्स्ट टू स्पीच सिस्टम है जो हिंदी में बोल सकता है।",
  },
  {
    label: "English",
    text: "Welcome to PolyGlot Speech Studio. This open-source neural voice runs locally using Piper ONNX.",
  },
];

export default function TtsStudio({ initialText = "" }) {
  const [text, setText] = useState(initialText || SAMPLE_PRESETS[0].text);
  const [engine, setEngine] = useState("auto");
  const [voice, setVoice] = useState("auto");
  const [speed, setSpeed] = useState(1.0);
  const [voices, setVoices] = useState({ piper: [], edge: [] });
  const [loading, setLoading] = useState(false);
  const [audioUrl, setAudioUrl] = useState("");
  const [resolvedVoice, setResolvedVoice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (initialText) setText(initialText);
  }, [initialText]);

  useEffect(() => {
    api
      .ttsVoices()
      .then((data) => setVoices(data))
      .catch(() => {});
  }, []);

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const voiceOptions = useMemo(() => {
    if (engine === "piper") return voices.piper || [];
    if (engine === "edge") return voices.edge || [];
    return [...(voices.piper || []), ...(voices.edge || [])];
  }, [engine, voices]);

  async function handleSynthesize(e) {
    e.preventDefault();
    if (!text.trim()) return;
    setLoading(true);
    setError("");
    try {
      const { blob, resolvedVoice: rv } = await api.synthesizeSpeech({
        text: text.trim(),
        engine,
        voice,
        speed,
      });
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      const nextUrl = URL.createObjectURL(blob);
      setAudioUrl(nextUrl);
      setResolvedVoice(rv);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <form
        onSubmit={handleSynthesize}
        className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-6 lg:col-span-7"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">Multilingual Text-to-Speech Studio</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Supports Open-Source Local Piper ONNX &amp; Multilingual Neural Voices (Hindi + English)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {SAMPLE_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => setText(preset.text)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-300 hover:border-indigo-500 hover:text-white"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <textarea
          rows={6}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Type or paste Hindi, English, or mixed Hinglish text..."
          className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm leading-relaxed text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
        />

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-xs font-medium text-slate-400">
            TTS Engine
            <select
              value={engine}
              onChange={(e) => {
                setEngine(e.target.value);
                setVoice("auto");
              }}
              className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
            >
              <option value="auto">Auto (Open-Source + Multilingual)</option>
              <option value="piper">Piper (Open-Source Local ONNX)</option>
              <option value="edge">Edge Neural (Multilingual)</option>
            </select>
          </label>

          <label className="block text-xs font-medium text-slate-400">
            Voice
            <select
              value={voice}
              onChange={(e) => setVoice(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
            >
              <option value="auto">Auto Select by Language</option>
              {voiceOptions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-medium text-slate-400">
            Speed ({speed.toFixed(2)}x)
            <input
              type="range"
              min="0.7"
              max="1.5"
              step="0.05"
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              className="mt-3 w-full accent-indigo-500"
            />
          </label>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading || !text.trim()}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-cyan-600 px-5 py-3 text-sm font-semibold text-white hover:from-indigo-500 hover:to-cyan-500 disabled:opacity-50"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
          <span>{loading ? "Synthesizing Audio (first Piper run caches model)..." : "Generate Speech"}</span>
        </button>
      </form>

      <div className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/60 p-6 lg:col-span-5">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold text-white">
            <Volume2 className="h-5 w-5 text-cyan-400" />
            Audio Output
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Open-source Piper voices run locally via ONNX Runtime without external API keys.
          </p>

          {audioUrl ? (
            <div className="mt-6 space-y-4 rounded-xl border border-slate-800 bg-slate-950 p-4">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  Voice: {resolvedVoice}
                </span>
              </div>
              <audio controls autoPlay src={audioUrl} className="w-full" />
              <a
                href={audioUrl}
                download="synthesized-speech"
                className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                <Download className="h-3.5 w-3.5" />
                Download Audio
              </a>
            </div>
          ) : (
            <div className="mt-6 flex h-44 items-center justify-center rounded-xl border border-slate-800 bg-slate-950/70 text-center text-xs text-slate-500">
              Synthesized speech audio will appear here.
            </div>
          )}
        </div>

        <div className="mt-6 rounded-xl border border-slate-800/80 bg-slate-950/60 p-4 text-xs text-slate-400">
          <p className="font-semibold text-slate-300">How Auto Mode Works</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-4">
            <li>Pure Hindi or English text uses self-hosted open-source Piper ONNX models.</li>
            <li>Mixed Hindi + English code-switched text uses multilingual neural voices (with Piper fallback).</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
