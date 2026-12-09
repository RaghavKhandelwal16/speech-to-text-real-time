import { useEffect, useRef, useState } from "react";
import {
  Clock,
  Download,
  Edit3,
  FileText,
  Loader2,
  Plus,
  Search,
  Star,
  Trash2,
  Volume2,
} from "lucide-react";
import { api } from "../api/client";
import TranscriptionModal from "./TranscriptionModal";

export default function Dashboard({ refreshToken, onTotalChange }) {
  const [items, setItems] = useState([]);
  const [stats, setStats] = useState({
    total_count: 0,
    total_words: 0,
    total_duration_seconds: 0,
    starred_count: 0,
    languages: [],
  });
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [language, setLanguage] = useState("all");
  const [starredOnly, setStarredOnly] = useState(false);
  const [sortBy, setSortBy] = useState("newest");

  const [modalState, setModalState] = useState(null); // { mode: 'create'|'edit', record }
  const [deletingId, setDeletingId] = useState(null);
  const [playingId, setPlayingId] = useState(null);
  const [error, setError] = useState("");
  const audioRef = useRef(null);

  async function loadData() {
    setLoading(true);
    setError("");
    try {
      const data = await api.listTranscriptions({
        q,
        language,
        starred: starredOnly ? true : undefined,
        sort_by: sortBy,
      });
      setItems(data.items);
      setStats(data.stats);
      onTotalChange?.(data.stats.total_count);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      loadData();
    }, 150);
    return () => clearTimeout(timer);
  }, [q, language, starredOnly, sortBy, refreshToken]);

  async function handleToggleStar(item) {
    try {
      const updated = await api.updateTranscription(item.id, { is_starred: !item.is_starred });
      setItems((prev) => prev.map((x) => (x.id === item.id ? updated : x)));
      setStats((prev) => ({
        ...prev,
        starred_count: prev.starred_count + (updated.is_starred ? 1 : -1),
      }));
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDelete(id) {
    setDeletingId(id);
    try {
      await api.deleteTranscription(id);
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setDeletingId(null);
    }
  }

  async function handlePlayTts(item) {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setPlayingId(item.id);
    setError("");
    try {
      const { blob } = await api.synthesizeSpeech({
        text: item.transcript_text,
        engine: "auto",
        voice: "auto",
      });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => {
        setPlayingId(null);
        URL.revokeObjectURL(url);
      };
      audio.onerror = () => {
        setPlayingId(null);
        URL.revokeObjectURL(url);
      };
      await audio.play();
    } catch (err) {
      setPlayingId(null);
      setError(err.message);
    }
  }

  async function handleModalSave(payload) {
    if (modalState.mode === "create") {
      await api.createTranscription({
        ...payload,
        source_type: "manual",
        engine: "manual",
        language_mode: payload.detected_language,
      });
    } else {
      await api.updateTranscription(modalState.record.id, payload);
    }
    await loadData();
  }

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <p className="text-xs font-medium text-slate-400">Saved Transcriptions</p>
          <p className="mt-1 text-2xl font-bold text-white">{stats.total_count}</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <p className="text-xs font-medium text-slate-400">Total Words Captured</p>
          <p className="mt-1 text-2xl font-bold text-indigo-300">{stats.total_words.toLocaleString()}</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <p className="text-xs font-medium text-slate-400">Total Audio Duration</p>
          <p className="mt-1 text-2xl font-bold text-cyan-300">{stats.total_duration_seconds.toFixed(1)}s</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <p className="text-xs font-medium text-slate-400">Starred Entries</p>
          <p className="mt-1 text-2xl font-bold text-amber-300">{stats.starred_count}</p>
        </div>
      </div>

      {/* Filter & Action Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px] flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search title, transcript text, or notes..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2 pl-9 pr-3 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
            />
          </div>

          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200 outline-none focus:border-indigo-500"
          >
            <option value="all">All Languages</option>
            <option value="hi-en">Hindi + English (hi-en)</option>
            <option value="hi">Hindi (hi)</option>
            <option value="en">English (en)</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200 outline-none focus:border-indigo-500"
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
            <option value="words">Most Words</option>
            <option value="duration">Longest Duration</option>
          </select>

          <button
            onClick={() => setStarredOnly((s) => !s)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-medium transition ${
              starredOnly
                ? "border-amber-500/50 bg-amber-500/15 text-amber-300"
                : "border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800"
            }`}
          >
            <Star className={`h-4 w-4 ${starredOnly ? "fill-amber-400 text-amber-400" : ""}`} />
            Starred
          </button>
        </div>

        <button
          onClick={() => setModalState({ mode: "create", record: null })}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
        >
          <Plus className="h-4 w-4" />
          New Entry
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {/* Transcription Cards List */}
      {loading ? (
        <div className="flex h-48 items-center justify-center text-slate-400">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" />
          Loading transcriptions...
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-12 text-center">
          <FileText className="mx-auto mb-3 h-10 w-10 text-slate-600" />
          <p className="text-base font-medium text-slate-300">No transcriptions found</p>
          <p className="mt-1 text-xs text-slate-500">
            Record a sentence in Live Studio, upload an audio file, or click &ldquo;New Entry&rdquo; to create one.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <div
              key={item.id}
              className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 transition hover:border-slate-700"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => handleToggleStar(item)}
                      title="Toggle star"
                      className="rounded-md p-1 text-slate-400 hover:bg-slate-800"
                    >
                      <Star
                        className={`h-4 w-4 ${
                          item.is_starred ? "fill-amber-400 text-amber-400" : "text-slate-500"
                        }`}
                      />
                    </button>
                    <h3 className="text-base font-semibold text-white">{item.title}</h3>
                    <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
                      {item.detected_language}
                    </span>
                    <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                      {item.engine}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      {new Date(item.created_at).toLocaleString()}
                    </span>
                    <span>• {item.word_count} words</span>
                    <span>• {item.duration_seconds}s</span>
                    <span>• {item.source_type}</span>
                  </div>
                </div>

                {/* CRUD & Playback Action Buttons */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    onClick={() => handlePlayTts(item)}
                    disabled={playingId === item.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                  >
                    {playingId === item.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5 text-cyan-400" />
                    )}
                    Listen
                  </button>

                  <button
                    onClick={() => setModalState({ mode: "edit", record: item })}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    <Edit3 className="h-3.5 w-3.5 text-indigo-400" />
                    Edit
                  </button>

                  <a
                    href={api.exportUrl(item.id, "txt")}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                    title="Download .txt"
                  >
                    <Download className="h-3.5 w-3.5" />
                    TXT
                  </a>

                  <a
                    href={api.exportUrl(item.id, "srt")}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                    title="Download .srt subtitles"
                  >
                    SRT
                  </a>

                  <button
                    onClick={() => handleDelete(item.id)}
                    disabled={deletingId === item.id}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                  >
                    {deletingId === item.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    Delete
                  </button>
                </div>
              </div>

              <p className="mt-3 whitespace-pre-wrap rounded-xl border border-slate-800/80 bg-slate-950/70 px-3.5 py-2.5 text-sm leading-relaxed text-slate-200">
                {item.transcript_text}
              </p>

              {item.notes && (
                <p className="mt-2 text-xs text-slate-400">
                  <span className="font-medium text-slate-300">Notes:</span> {item.notes}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {modalState && (
        <TranscriptionModal
          mode={modalState.mode}
          record={modalState.record}
          onClose={() => setModalState(null)}
          onSave={handleModalSave}
        />
      )}
    </div>
  );
}
