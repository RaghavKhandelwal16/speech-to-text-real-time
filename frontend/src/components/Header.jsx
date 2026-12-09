import { AudioWaveform, Database, FileAudio, History, Mic, Volume2 } from "lucide-react";

const TABS = [
  { id: "live", label: "Live Studio", icon: Mic },
  { id: "upload", label: "Upload Audio", icon: FileAudio },
  { id: "history", label: "Dashboard & CRUD", icon: History },
  { id: "tts", label: "Text-to-Speech", icon: Volume2 },
];

export default function Header({ activeTab, onTabChange, health, totalCount }) {
  const dbLabel = health?.database ? health.database.toUpperCase() : "DB";
  const dbOk = health?.database_connected ?? false;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-xl">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3.5 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 via-violet-500 to-cyan-500 shadow-lg shadow-indigo-500/25">
              <AudioWaveform className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-white">PolyGlot Speech Studio</h1>
              <p className="text-xs text-slate-400">
                Real-Time Multilingual STT (Hindi &amp; English) • Open-Source ONNX
              </p>
            </div>
          </div>
        </div>

        <nav className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/80 p-1">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => onTabChange(tab.id)}
                className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-all sm:text-sm ${
                  active
                    ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/25"
                    : "text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{tab.label}</span>
                {tab.id === "history" && typeof totalCount === "number" && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${
                      active ? "bg-indigo-500/80 text-white" : "bg-slate-800 text-slate-300"
                    }`}
                  >
                    {totalCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="hidden items-center gap-2 xl:flex">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
              dbOk
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-amber-500/30 bg-amber-500/10 text-amber-300"
            }`}
          >
            <Database className="h-3.5 w-3.5" />
            {dbLabel}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 text-xs font-medium text-indigo-300">
            <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" />
            {health?.stt_default_model || "whisper-base"}
          </span>
        </div>
      </div>
    </header>
  );
}
