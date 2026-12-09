import { useState } from "react";
import { FileAudio, Loader2, UploadCloud, Volume2 } from "lucide-react";
import { api } from "../api/client";

export default function FileUploadPanel({ modelsInfo, onSaved, onSpeakText }) {
  const [file, setFile] = useState(null);
  const [languageMode, setLanguageMode] = useState("auto");
  const [modelName, setModelName] = useState(modelsInfo?.default_model || "whisper-base");
  const [title, setTitle] = useState("");
  const [saveToDb, setSaveToDb] = useState(true);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    if (!file) return;
    setLoading(true);
    setError("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("language_mode", languageMode);
      formData.append("model_name", modelName);
      formData.append("save_to_db", String(saveToDb));
      formData.append("title", title);
      const res = await api.transcribeFile(formData);
      setResult(res);
      if (res.saved_record) {
        onSaved?.(res.saved_record);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-6 lg:col-span-5"
      >
        <div>
          <h2 className="text-base font-semibold text-white">Transcribe Audio File</h2>
          <p className="mt-1 text-xs text-slate-400">
            Supports WAV, MP3, WebM, OGG, M4A, FLAC using self-deployed Whisper ONNX + Silero VAD.
          </p>
        </div>

        <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-700 bg-slate-950/70 p-6 text-center transition hover:border-indigo-500">
          <UploadCloud className="mb-2 h-8 w-8 text-indigo-400" />
          <span className="text-sm font-medium text-slate-200">
            {file ? file.name : "Choose an audio file to upload"}
          </span>
          <span className="mt-1 text-xs text-slate-500">
            {file ? `${(file.size / 1024).toFixed(1)} KB` : "Click to browse"}
          </span>
          <input
            type="file"
            accept="audio/*,.wav,.mp3,.webm,.ogg,.m4a,.flac"
            className="hidden"
            onChange={(e) => setFile(e.target.files?.[0] || null)}
          />
        </label>

        <div className="space-y-3">
          <input
            type="text"
            placeholder="Title (optional — defaults to filename)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
          />

          <select
            value={languageMode}
            onChange={(e) => setLanguageMode(e.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-indigo-500"
          >
            <option value="auto">Multilingual (Auto • Hindi + English)</option>
            <option value="hi-en">Hinglish / Code-Switch</option>
            <option value="hi">Hindi (हिन्दी)</option>
            <option value="en">English</option>
          </select>

          <select
            value={modelName}
            onChange={(e) => setModelName(e.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-indigo-500"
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

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs text-slate-300">
            <span>Automatically save to History Dashboard</span>
            <input
              type="checkbox"
              checked={saveToDb}
              onChange={(e) => setSaveToDb(e.target.checked)}
              className="h-4 w-4 rounded accent-indigo-500"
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
          disabled={!file || loading}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileAudio className="h-4 w-4" />}
          <span>{loading ? "Transcribing..." : "Transcribe File"}</span>
        </button>
      </form>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 lg:col-span-7">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-semibold text-white">Transcription Output</h3>
          {result?.transcript_text && (
            <button
              onClick={() => onSpeakText?.(result.transcript_text)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              <Volume2 className="h-3.5 w-3.5 text-indigo-400" />
              Speak (TTS)
            </button>
          )}
        </div>

        {!result ? (
          <div className="flex h-64 items-center justify-center rounded-xl border border-slate-800 bg-slate-950/70 text-sm text-slate-500">
            Upload an audio file to see VAD-segmented multilingual output here.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="rounded-full bg-indigo-500/15 px-2.5 py-1 text-indigo-300">
                Language: {result.detected_language}
              </span>
              <span className="rounded-full bg-slate-800 px-2.5 py-1 text-slate-300">
                Duration: {result.duration_seconds}s
              </span>
              <span className="rounded-full bg-slate-800 px-2.5 py-1 text-slate-300">
                Engine: {result.engine}
              </span>
              {result.saved_record && (
                <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-emerald-300">
                  Saved #{result.saved_record.id}
                </span>
              )}
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 text-sm leading-relaxed text-slate-100">
              {result.transcript_text || "(No speech detected in audio)"}
            </div>

            {result.segments?.length > 0 && (
              <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                {result.segments.map((seg, idx) => (
                  <div
                    key={idx}
                    className="flex items-start gap-3 rounded-lg border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-xs"
                  >
                    <span className="shrink-0 font-mono text-slate-400">
                      {seg.start.toFixed(1)}s–{seg.end.toFixed(1)}s
                    </span>
                    <span className="text-slate-200">{seg.text}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
