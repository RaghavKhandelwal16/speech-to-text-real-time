const API_BASE = "";

async function request(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, options);
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      detail = data.detail || detail;
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail);
  }
  if (res.status === 204) return null;
  return res.json();
}

export function getWebSocketUrl(path) {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}${path}`;
}

export const api = {
  health: () => request("/api/health"),
  sttModels: () => request("/api/stt/models"),
  ttsVoices: () => request("/api/tts/voices"),

  listTranscriptions: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set("q", params.q);
    if (params.language && params.language !== "all") qs.set("language", params.language);
    if (params.starred !== null && params.starred !== undefined) qs.set("starred", String(params.starred));
    if (params.sort_by) qs.set("sort_by", params.sort_by);
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.offset) qs.set("offset", String(params.offset));
    const qstr = qs.toString();
    return request(`/api/transcriptions${qstr ? `?${qstr}` : ""}`);
  },

  getTranscription: (id) => request(`/api/transcriptions/${id}`),

  createTranscription: (payload) =>
    request("/api/transcriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  updateTranscription: (id, payload) =>
    request(`/api/transcriptions/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  deleteTranscription: (id) =>
    request(`/api/transcriptions/${id}`, {
      method: "DELETE",
    }),

  exportUrl: (id, format = "txt") => `${API_BASE}/api/transcriptions/${id}/export?format=${format}`,

  transcribeFile: async (formData) => {
    return request("/api/stt/file", {
      method: "POST",
      body: formData,
    });
  },

  synthesizeSpeech: async ({ text, engine = "auto", voice = "auto", speed = 1.0 }) => {
    const res = await fetch(`${API_BASE}/api/tts/synthesize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, engine, voice, speed }),
    });
    if (!res.ok) {
      let detail = `TTS failed (${res.status})`;
      try {
        const data = await res.json();
        detail = data.detail || detail;
      } catch {
        // ignore
      }
      throw new Error(detail);
    }
    const resolvedVoice = res.headers.get("X-TTS-Voice") || engine;
    const blob = await res.blob();
    return { blob, resolvedVoice };
  },
};
