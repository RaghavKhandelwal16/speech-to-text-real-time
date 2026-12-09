# PolyGlot Speech Studio — Real-Time Multilingual STT & TTS

A full-stack web application for **real-time multilingual Speech-to-Text (Hindi + English code-switching)**, **relational database transcription history with full CRUD**, and **open-source Text-to-Speech (TTS)**.

## Features

- **Real-Time Multilingual Speech-to-Text (`/ws/transcribe`)**
  - Streams 16 kHz mono PCM16 audio directly from the browser microphone over WebSockets.
  - Powered by self-deployed open-source **Whisper ONNX (`onnx-asr` + ONNX Runtime)** + **Silero VAD** (no external paid API key required).
  - Supports **Hindi + English code-switching (`hi-en`)**, **Hindi (`hi`)**, **English (`en`)**, and automatic script detection.
  - Optional **Gemini Live API** WebSocket bridge when `GEMINI_API_KEY` is configured.
- **Audio File Transcription (`POST /api/stt/file`)**
  - Upload `.wav`, `.mp3`, `.webm`, `.ogg`, `.m4a`, or `.flac` files with VAD segmentation via PyAV.
- **Relational Database + Transcription History Dashboard (Full CRUD)**
  - **SQLAlchemy 2.0** supporting **PostgreSQL** (`DATABASE_URL=postgresql+psycopg2://...`) and zero-config local **SQLite** fallback (`sqlite:///./data/transcriptions.db`).
  - Create, search, filter by language/starred, sort, inspect segments, update title/transcript/notes, star, delete, and export as `.txt`, `.srt`, or `.json`.
- **Text-to-Speech Studio (`/api/tts/synthesize`)**
  - **Open-Source Local TTS**: **Piper ONNX** (`piper-tts`) with Hindi (`hi_IN-priyamvada-medium`, `hi_IN-rohan-medium`) and English (`en_US-lessac-medium`, `en_GB-alan-medium`) voices.
  - **Multilingual Neural TTS**: **Edge TTS** (`hi-IN-SwaraNeural`, `en-IN-NeerjaExpressiveNeural`, etc.) for seamless mixed Hindi+English sentences.

---

## Project Structure

```text
speech-to-text/
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI app + SPA static serving
│   │   ├── config.py            # Environment config
│   │   ├── database.py          # SQLAlchemy engine (PostgreSQL / SQLite)
│   │   ├── models.py            # Transcription ORM model
│   │   ├── schemas.py           # Pydantic schemas
│   │   ├── routers/             # CRUD, WebSocket/File STT, TTS endpoints
│   │   └── services/            # Whisper ONNX STT + Piper/Edge TTS
│   ├── tests/test_api.py        # Pytest API test suite
│   └── requirements.txt
├── frontend/                    # React + Vite + Tailwind CSS UI
├── Dockerfile                   # Multi-stage production container
├── docker-compose.yml           # PostgreSQL 16 + App container
├── render.yaml                  # Render.com deployment blueprint
├── run_local.ps1                # Windows local launcher
└── run_local.sh                 # macOS/Linux local launcher
```

---

## Run Locally on Your Laptop

### Option 1: Quick Local Run (No Docker / No Postgres setup needed)

1. **Install Python dependencies** (from the project root):
   ```powershell
   python -m pip install -r backend/requirements.txt
   ```
2. **Build the frontend** (one-time, or already built in `backend/static`):
   ```powershell
   cd frontend
   npm install
   npm run build
   cd ..
   ```
3. **Start the server**:
   - **Windows PowerShell**:
     ```powershell
     .\run_local.ps1
     ```
   - **macOS / Linux**:
     ```bash
     ./run_local.sh
     ```
4. Open **http://localhost:8000** in Chrome or Edge and allow microphone access.

> **Developer Hot-Reload Mode** (optional, two terminals):
> - Terminal 1 (Backend): `cd backend; python -m uvicorn app.main:app --reload --port 8000`
> - Terminal 2 (Frontend): `cd frontend; npm run dev` -> open **http://localhost:5173**

### Option 2: Run with PostgreSQL via Docker Compose

1. Ensure Docker Desktop is running.
2. Start PostgreSQL 16 + the full application:
   ```bash
   docker compose up --build
   ```
3. Open **http://localhost:8000**. Data persists in Docker volumes (`pgdata`, `model_cache`, `piper_models`).

### Optional: Enable Gemini Live API Mode

Copy `.env.example` to `.env` and add your Gemini API key:
```env
GEMINI_API_KEY=your_key_here
```

---

## Run Automated Tests

```powershell
cd backend
python -m pytest -v
```

---

## Cloud Deployment (Render / Railway / Fly.io)

This repository includes both `Dockerfile` and `render.yaml`:
1. Push this repository to GitHub.
2. On **Render**, click **New + -> Blueprint**, select your GitHub repo, and Render will automatically provision PostgreSQL (`polyglot-speech-db`) and deploy the Docker web service (`polyglot-speech-studio`).
3. Or deploy the `Dockerfile` directly to **Railway** / **Fly.io** with a managed PostgreSQL `DATABASE_URL` environment variable.
