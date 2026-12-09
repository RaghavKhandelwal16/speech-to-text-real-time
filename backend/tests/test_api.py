from pathlib import Path
import io
import wave

import numpy as np
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base, get_db
from app.main import app
from app.services.stt_service import detect_script_language


@pytest.fixture()
def client(tmp_path: Path):
    db_file = tmp_path / "test_transcriptions.db"
    test_engine = create_engine(
        f"sqlite:///{db_file.as_posix()}",
        connect_args={"check_same_thread": False},
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)
    Base.metadata.create_all(bind=test_engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
    test_engine.dispose()


def test_health_and_models_endpoints(client: TestClient):
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] in ("ok", "degraded")
    assert "tts_engines" in body

    models_res = client.get("/api/stt/models")
    assert models_res.status_code == 200
    assert any(m["id"] == "whisper-base" for m in models_res.json()["models"])

    voices_res = client.get("/api/tts/voices")
    assert voices_res.status_code == 200
    voices_body = voices_res.json()
    assert len(voices_body["piper"]) >= 2
    assert len(voices_body["edge"]) >= 2


def test_full_transcription_crud_and_export(client: TestClient):
    # Create (auto-title when title omitted)
    create_res = client.post(
        "/api/transcriptions",
        json={
            "title": "",
            "transcript_text": "Hello friends आज हम speech to text demo test कर रहे हैं",
            "detected_language": "hi-en",
            "language_mode": "auto",
            "engine": "whisper-base-onnx",
            "source_type": "live_mic",
            "duration_seconds": 4.5,
            "segments": [{"start": 0.0, "end": 4.5, "text": "Hello friends आज हम speech to text demo test कर रहे हैं", "language": "hi-en"}],
            "notes": "Hinglish test",
            "is_starred": False,
        },
    )
    assert create_res.status_code == 201
    created = create_res.json()
    tid = created["id"]
    assert created["word_count"] == 12
    assert created["title"].startswith("Hello friends")

    # Read single
    get_res = client.get(f"/api/transcriptions/{tid}")
    assert get_res.status_code == 200
    assert get_res.json()["id"] == tid

    # List + Search + Language filter
    list_res = client.get("/api/transcriptions", params={"q": "speech", "language": "hi-en"})
    assert list_res.status_code == 200
    list_data = list_res.json()
    assert list_data["total"] == 1
    assert list_data["stats"]["total_count"] == 1

    # Update (PATCH)
    patch_res = client.patch(
        f"/api/transcriptions/{tid}",
        json={"title": "Updated Hinglish Session", "is_starred": True, "notes": "Reviewed"},
    )
    assert patch_res.status_code == 200
    updated = patch_res.json()
    assert updated["title"] == "Updated Hinglish Session"
    assert updated["is_starred"] is True
    assert updated["notes"] == "Reviewed"

    # Export TXT, SRT, JSON
    for fmt in ("txt", "srt", "json"):
        exp_res = client.get(f"/api/transcriptions/{tid}/export", params={"format": fmt})
        assert exp_res.status_code == 200
        assert len(exp_res.content) > 0

    # Delete
    del_res = client.delete(f"/api/transcriptions/{tid}")
    assert del_res.status_code == 204

    missing_res = client.get(f"/api/transcriptions/{tid}")
    assert missing_res.status_code == 404


def test_script_language_detection():
    assert detect_script_language("Hello everyone, how are you?", "auto") == "en"
    assert detect_script_language("नमस्ते आप कैसे हैं", "auto") == "hi"
    assert detect_script_language("Hello friends आज हम demo देख रहे हैं", "auto") == "hi-en"


def test_file_upload_silence_wav(client: TestClient):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        wf.writeframes(np.zeros(8000, dtype=np.int16).tobytes())
    buf.seek(0)

    res = client.post(
        "/api/stt/file",
        files={"file": ("silence.wav", buf.read(), "audio/wav")},
        data={"language_mode": "auto", "save_to_db": "false"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["transcript_text"] == ""
    assert body["duration_seconds"] == 0.5


def test_spa_served_and_websocket_connects(client: TestClient):
    spa_res = client.get("/")
    assert spa_res.status_code == 200
    assert "PolyGlot Speech Studio" in spa_res.text

    with client.websocket_connect("/ws/transcribe") as ws:
        ready_msg = ws.receive_json()
        assert ready_msg["type"] == "status"
        assert ready_msg["status"] == "ready"
        ws.send_json({"type": "stop"})
        fin_msg = ws.receive_json()
        assert fin_msg == {"type": "status", "status": "finalizing"}
        stopped_msg = ws.receive_json()
        assert stopped_msg["type"] == "stopped"

