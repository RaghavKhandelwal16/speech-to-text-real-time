import { useEffect, useState } from "react";
import { api } from "./api/client";
import Dashboard from "./components/Dashboard";
import FileUploadPanel from "./components/FileUploadPanel";
import Header from "./components/Header";
import LiveStudio from "./components/LiveStudio";
import TtsStudio from "./components/TtsStudio";

export default function App() {
  const [activeTab, setActiveTab] = useState("live");
  const [health, setHealth] = useState(null);
  const [modelsInfo, setModelsInfo] = useState(null);
  const [totalCount, setTotalCount] = useState(0);
  const [refreshToken, setRefreshToken] = useState(0);
  const [ttsPrefill, setTtsPrefill] = useState("");

  useEffect(() => {
    api.health().then(setHealth).catch(() => {});
    api.sttModels().then(setModelsInfo).catch(() => {});
    api
      .listTranscriptions({ limit: 1 })
      .then((res) => setTotalCount(res.stats.total_count))
      .catch(() => {});
  }, []);

  function handleSaved() {
    setRefreshToken((n) => n + 1);
    setTotalCount((c) => c + 1);
  }

  function handleSpeakText(text) {
    setTtsPrefill(text);
    setActiveTab("tts");
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-950 via-slate-950 to-slate-900 text-slate-100">
      <Header
        activeTab={activeTab}
        onTabChange={setActiveTab}
        health={health}
        totalCount={totalCount}
      />

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {activeTab === "live" && (
          <LiveStudio
            modelsInfo={modelsInfo}
            onSaved={handleSaved}
            onSpeakText={handleSpeakText}
          />
        )}
        {activeTab === "upload" && (
          <FileUploadPanel
            modelsInfo={modelsInfo}
            onSaved={handleSaved}
            onSpeakText={handleSpeakText}
          />
        )}
        {activeTab === "history" && (
          <Dashboard
            refreshToken={refreshToken}
            onTotalChange={setTotalCount}
          />
        )}
        {activeTab === "tts" && <TtsStudio initialText={ttsPrefill} />}
      </main>
    </div>
  );
}
