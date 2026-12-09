import { useState } from "react";
import { Loader2, Save, X } from "lucide-react";

export default function TranscriptionModal({ mode, record, onClose, onSave }) {
  const isCreate = mode === "create";
  const [title, setTitle] = useState(record?.title || "");
  const [transcriptText, setTranscriptText] = useState(record?.transcript_text || "");
  const [detectedLanguage, setDetectedLanguage] = useState(record?.detected_language || "hi-en");
  const [notes, setNotes] = useState(record?.notes || "");
  const [isStarred, setIsStarred] = useState(Boolean(record?.is_starred));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    if (!transcriptText.trim()) {
      setError("Transcript text is required.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onSave({
        title: title.trim(),
        transcript_text: transcriptText.trim(),
        detected_language: detectedLanguage,
        notes: notes.trim(),
        is_starred: isStarred,
      });
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-lg font-semibold text-white">
              {isCreate ? "Create Transcription Entry" : `Edit Transcription #${record.id}`}
            </h3>
            {!isCreate && (
              <p className="mt-0.5 text-xs text-slate-400">
                Engine: {record.engine} • Source: {record.source_type} • Duration: {record.duration_seconds}s
              </p>
            )}
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block text-xs font-medium text-slate-300 sm:col-span-2">
              Title
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Auto-generated if left blank"
                className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
              />
            </label>

            <label className="block text-xs font-medium text-slate-300">
              Language Tag
              <select
                value={detectedLanguage}
                onChange={(e) => setDetectedLanguage(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
              >
                <option value="hi-en">Hindi + English (hi-en)</option>
                <option value="hi">Hindi (hi)</option>
                <option value="en">English (en)</option>
                <option value="auto">Auto</option>
              </select>
            </label>
          </div>

          <label className="block text-xs font-medium text-slate-300">
            Transcript Text
            <textarea
              rows={6}
              value={transcriptText}
              onChange={(e) => setTranscriptText(e.target.value)}
              placeholder="Enter or edit multilingual transcript text..."
              className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm leading-relaxed text-white outline-none focus:border-indigo-500"
            />
          </label>

          <label className="block text-xs font-medium text-slate-300">
            Notes / Tags
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional meeting notes, speaker context, or tags..."
              className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white outline-none focus:border-indigo-500"
            />
          </label>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={isStarred}
              onChange={(e) => setIsStarred(e.target.checked)}
              className="h-4 w-4 rounded accent-amber-400"
            />
            Star this transcription
          </label>

          {!isCreate && record?.segments?.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <p className="mb-2 text-xs font-medium text-slate-400">
                Captured Segments ({record.segments.length})
              </p>
              <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1 text-xs">
                {record.segments.map((seg, i) => (
                  <div key={i} className="flex gap-2 text-slate-300">
                    <span className="shrink-0 font-mono text-slate-500">
                      [{Number(seg.start || 0).toFixed(1)}s–{Number(seg.end || 0).toFixed(1)}s]
                    </span>
                    <span>{seg.text}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {isCreate ? "Create Entry" : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
