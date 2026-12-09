from __future__ import annotations

import asyncio
import base64
import json
import logging
from collections import deque
from typing import Any

import numpy as np
import websockets
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session
from starlette.websockets import WebSocketState

from app.config import settings
from app.database import get_db
from app.models import Transcription
from app.schemas import FileTranscriptionResponse, SegmentItem
from app.services.stt_service import (
    AVAILABLE_STT_MODELS,
    SAMPLE_RATE,
    compute_rms,
    decode_audio_bytes,
    detect_script_language,
    stt_service,
)

logger = logging.getLogger(__name__)
router = APIRouter(tags=["stt"])

SPEECH_START_RMS_FLOOR = 0.0015
SPEECH_KEEP_RMS_FLOOR = 0.0008
ENERGY_FALLBACK_RMS = 0.009
VAD_START_PROB = 0.28
VAD_KEEP_PROB = 0.15
MIN_TRIGGER_FRAMES = 1
MIN_ACTIVE_SPEECH_SAMPLES = int(0.35 * SAMPLE_RATE)
PRE_ROLL_MAX_CHUNKS = 10  # ~640ms pre-roll so initial words/consonants are never clipped
SILENCE_COMMIT_SAMPLES = int(1.25 * SAMPLE_RATE)
SOFT_SPLIT_SAMPLES = int(10.0 * SAMPLE_RATE)
HARD_SPLIT_SAMPLES = int(14.0 * SAMPLE_RATE)
OVERLAP_TAIL_SAMPLES = int(0.25 * SAMPLE_RATE)
PARTIAL_INTERVAL_SAMPLES = int(1.8 * SAMPLE_RATE)


@router.get("/api/stt/models")
def list_stt_models() -> dict[str, Any]:
    return {
        "default_model": settings.whisper_model,
        "gemini_live_available": bool(settings.gemini_api_key.strip()),
        "models": AVAILABLE_STT_MODELS,
    }


@router.post("/api/stt/file", response_model=FileTranscriptionResponse)
async def transcribe_audio_file(
    file: UploadFile = File(...),
    language_mode: str = Form(default="auto"),
    model_name: str = Form(default=""),
    save_to_db: bool = Form(default=False),
    title: str = Form(default=""),
    db: Session = Depends(get_db),
) -> FileTranscriptionResponse:
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded audio file is empty.")

    try:
        waveform, duration = await asyncio.to_thread(decode_audio_bytes, raw)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not decode audio file: {exc}") from exc

    if waveform.size == 0:
        raise HTTPException(status_code=400, detail="Audio file contained no samples.")

    chosen_model = model_name.strip() or settings.whisper_model
    if chosen_model == "gemini_live":
        output = await asyncio.to_thread(
            stt_service.transcribe_with_gemini,
            waveform,
            language_mode=language_mode,
        )
    else:
        output = await asyncio.to_thread(
            stt_service.transcribe_waveform,
            waveform,
            language_mode=language_mode,
            model_name=chosen_model,
            use_vad=True,
        )

    saved_record = None
    if save_to_db and output.text:
        clean_title = title.strip() or (file.filename or "Uploaded Audio")
        record = Transcription(
            title=clean_title[:200],
            transcript_text=output.text,
            detected_language=output.detected_language,
            language_mode=language_mode,
            engine=output.engine,
            source_type="file_upload",
            duration_seconds=duration,
            word_count=len(output.text.split()),
            segments=[s.model_dump() for s in output.segments],
            notes="",
            is_starred=False,
        )
        db.add(record)
        db.commit()
        db.refresh(record)
        saved_record = record

    return FileTranscriptionResponse(
        transcript_text=output.text,
        detected_language=output.detected_language,
        duration_seconds=duration,
        engine=output.engine,
        segments=output.segments,
        saved_record=saved_record,
    )


async def _run_gemini_live_bridge(websocket: WebSocket, language_mode: str) -> None:
    """Optional bidirectional WebSocket bridge to Gemini Live API when GEMINI_API_KEY is configured."""
    uri = (
        "wss://generativelanguage.googleapis.com/ws/"
        "google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent"
        f"?key={settings.gemini_api_key.strip()}"
    )
    lang_hint = (
        "Hindi and English (Hinglish / code-switching)"
        if language_mode in ("auto", "hi-en")
        else ("Hindi" if language_mode == "hi" else "English")
    )
    setup_msg = {
        "setup": {
            "model": f"models/{settings.gemini_live_model}",
            "generationConfig": {"responseModalities": ["TEXT"]},
            "inputAudioTranscription": {},
            "systemInstruction": {
                "parts": [
                    {
                        "text": (
                            f"You are a silent real-time speech transcriber for {lang_hint}. "
                            "Listen to the user's audio; do not reply with commentary."
                        )
                    }
                ]
            },
        }
    }

    async with websockets.connect(uri, max_size=4 * 1024 * 1024) as gemini_ws:
        await gemini_ws.send(json.dumps(setup_msg))
        await websocket.send_json({"type": "status", "status": "connected", "engine": "gemini-live"})

        stop_event = asyncio.Event()

        async def forward_from_gemini() -> None:
            partial_buf = ""
            try:
                async for raw_msg in gemini_ws:
                    data = json.loads(raw_msg)
                    server_content = data.get("serverContent") or {}
                    in_tx = server_content.get("inputTranscription")
                    if in_tx and in_tx.get("text"):
                        partial_buf += in_tx["text"]
                        await websocket.send_json(
                            {
                                "type": "partial",
                                "text": partial_buf.strip(),
                                "detected_language": detect_script_language(partial_buf, language_mode),
                            }
                        )
                    if server_content.get("turnComplete") and partial_buf.strip():
                        clean = partial_buf.strip()
                        await websocket.send_json(
                            {
                                "type": "final",
                                "segment": {
                                    "start": 0.0,
                                    "end": 0.0,
                                    "text": clean,
                                    "language": detect_script_language(clean, language_mode),
                                },
                            }
                        )
                        partial_buf = ""
            except Exception as exc:
                logger.warning("Gemini Live receiver closed: %s", exc)
            finally:
                stop_event.set()

        recv_task = asyncio.create_task(forward_from_gemini())
        try:
            while not stop_event.is_set():
                msg = await websocket.receive()
                if msg.get("bytes") is not None:
                    b64 = base64.b64encode(msg["bytes"]).decode("ascii")
                    await gemini_ws.send(
                        json.dumps(
                            {
                                "realtimeInput": {
                                    "mediaChunks": [{"mimeType": "audio/pcm;rate=16000", "data": b64}]
                                }
                            }
                        )
                    )
                elif msg.get("text") is not None:
                    ctrl = json.loads(msg["text"])
                    if ctrl.get("type") == "stop":
                        await websocket.send_json({"type": "stopped"})
                        break
        finally:
            recv_task.cancel()


@router.websocket("/ws/transcribe")
async def websocket_transcribe(websocket: WebSocket) -> None:
    await websocket.accept()

    language_mode = "hi-en"
    model_name = settings.whisper_model
    engine = "whisper"

    utterance_queue: asyncio.Queue[tuple[str, np.ndarray, float, float] | None] = asyncio.Queue()
    infer_busy = False
    ws_closed = False
    vad_detector = await asyncio.to_thread(stt_service.create_streaming_vad)

    async def safe_send(payload: dict[str, Any]) -> bool:
        nonlocal ws_closed
        if ws_closed:
            return False
        if (
            websocket.client_state != WebSocketState.CONNECTED
            or websocket.application_state != WebSocketState.CONNECTED
        ):
            ws_closed = True
            return False
        try:
            await websocket.send_json(payload)
            return True
        except (WebSocketDisconnect, RuntimeError):
            ws_closed = True
            return False

    preroll: deque[np.ndarray] = deque(maxlen=PRE_ROLL_MAX_CHUNKS)
    utterance_chunks: list[np.ndarray] = []
    utterance_samples = 0
    active_speech_samples = 0
    consecutive_speech_frames = 0
    speech_started = False
    silence_samples = 0
    total_samples = 0
    last_partial_samples = 0
    utterance_start_sec = 0.0

    async def inference_worker() -> None:
        nonlocal infer_busy
        while True:
            job = await utterance_queue.get()
            if job is None:
                utterance_queue.task_done()
                break

            job_kind, audio, start_sec, end_sec = job
            if ws_closed:
                utterance_queue.task_done()
                continue

            infer_busy = True
            try:
                if engine == "gemini_live":
                    if job_kind == "partial":
                        continue
                    try:
                        result = await asyncio.to_thread(
                            stt_service.transcribe_with_gemini,
                            audio,
                            language_mode=language_mode,
                        )
                    except Exception as gemini_exc:
                        logger.warning("Gemini transcription fallback to Whisper: %s", gemini_exc)
                        await safe_send(
                            {
                                "type": "warning",
                                "message": f"Gemini temporarily unavailable ({gemini_exc}); transcribed segment via local Whisper ONNX.",
                            }
                        )
                        result = await asyncio.to_thread(
                            stt_service.transcribe_waveform,
                            audio,
                            language_mode=language_mode,
                            model_name=model_name,
                            use_vad=False,
                        )
                else:
                    result = await asyncio.to_thread(
                        stt_service.transcribe_waveform,
                        audio,
                        language_mode=language_mode,
                        model_name=model_name,
                        use_vad=False,
                    )
                if ws_closed:
                    continue
                if job_kind == "partial":
                    if result.text:
                        await safe_send(
                            {
                                "type": "partial",
                                "text": result.text,
                                "detected_language": result.detected_language,
                            }
                        )
                else:
                    if result.segments:
                        for seg in result.segments:
                            adj = SegmentItem(
                                start=round(start_sec + seg.start, 2),
                                end=round(start_sec + seg.end, 2),
                                text=seg.text,
                                language=seg.language,
                            )
                            if not await safe_send(
                                {"type": "final", "segment": adj.model_dump(), "engine": result.engine}
                            ):
                                break
                    elif result.text:
                        seg = SegmentItem(
                            start=round(start_sec, 2),
                            end=round(end_sec, 2),
                            text=result.text,
                            language=result.detected_language,
                        )
                        await safe_send(
                            {"type": "final", "segment": seg.model_dump(), "engine": result.engine}
                        )
            except asyncio.CancelledError:
                raise
            except (WebSocketDisconnect, RuntimeError):
                break
            except Exception as exc:
                logger.warning("Inference worker error: %r", exc)
            finally:
                infer_busy = False
                utterance_queue.task_done()

    def enqueue_current_utterance(*, keep_tail: bool = False) -> None:
        nonlocal utterance_chunks, utterance_samples, active_speech_samples, consecutive_speech_frames, speech_started, silence_samples, last_partial_samples, utterance_start_sec
        if not utterance_chunks or active_speech_samples < MIN_ACTIVE_SPEECH_SAMPLES:
            utterance_chunks = []
            utterance_samples = 0
            active_speech_samples = 0
            consecutive_speech_frames = 0
            speech_started = False
            silence_samples = 0
            last_partial_samples = 0
            return

        audio = np.concatenate(utterance_chunks)
        start_sec = utterance_start_sec
        end_sec = total_samples / SAMPLE_RATE

        if keep_tail and audio.size > OVERLAP_TAIL_SAMPLES:
            tail = audio[-OVERLAP_TAIL_SAMPLES:]
            utterance_chunks = [tail]
            utterance_samples = tail.size
            active_speech_samples = tail.size
            speech_started = True
            silence_samples = 0
            last_partial_samples = 0
            utterance_start_sec = max(0.0, end_sec - (OVERLAP_TAIL_SAMPLES / SAMPLE_RATE))
        else:
            utterance_chunks = []
            utterance_samples = 0
            active_speech_samples = 0
            consecutive_speech_frames = 0
            speech_started = False
            silence_samples = 0
            last_partial_samples = 0

        utterance_queue.put_nowait(("final", audio, start_sec, end_sec))

    worker_task = asyncio.create_task(inference_worker())

    await safe_send(
        {
            "type": "status",
            "status": "ready",
            "engine": f"{model_name}-onnx",
            "model_loaded": stt_service.is_loaded(model_name),
        }
    )

    try:
        while not ws_closed:
            message = await websocket.receive()

            if message["type"] == "websocket.disconnect":
                ws_closed = True
                break

            if message.get("text") is not None:
                try:
                    ctrl = json.loads(message["text"])
                except json.JSONDecodeError:
                    continue

                msg_type = ctrl.get("type")
                if msg_type == "config":
                    language_mode = ctrl.get("language", language_mode)
                    model_name = ctrl.get("model", model_name) or settings.whisper_model
                    requested_engine = ctrl.get("engine", "whisper")

                    if requested_engine == "gemini_live":
                        if settings.gemini_api_key.strip():
                            engine = "gemini_live"
                        else:
                            await safe_send(
                                {
                                    "type": "warning",
                                    "message": "GEMINI_API_KEY not configured; using self-deployed Whisper ONNX.",
                                }
                            )
                            engine = "whisper"
                    else:
                        engine = "whisper"

                    if engine == "whisper" and not stt_service.is_loaded(model_name):
                        await safe_send({"type": "status", "status": "loading_model", "engine": model_name})
                        await asyncio.to_thread(stt_service.get_model, model_name)

                    active_engine_label = "gemini-flash" if engine == "gemini_live" else f"{model_name}-onnx"
                    await safe_send(
                        {
                            "type": "status",
                            "status": "listening",
                            "engine": active_engine_label,
                            "language": language_mode,
                        }
                    )

                elif msg_type == "stop":
                    enqueue_current_utterance(keep_tail=False)
                    await safe_send({"type": "status", "status": "finalizing"})
                    await utterance_queue.put(None)
                    await worker_task
                    await safe_send({"type": "stopped"})
                    ws_closed = True
                    break

            elif message.get("bytes") is not None:
                raw_bytes: bytes = message["bytes"]
                if len(raw_bytes) < 2:
                    continue
                even_len = len(raw_bytes) - (len(raw_bytes) % 2)
                pcm_int16 = np.frombuffer(raw_bytes[:even_len], dtype=np.int16)
                chunk = (pcm_int16.astype(np.float32)) / 32768.0

                rms = compute_rms(chunk)
                speech_prob = vad_detector.max_speech_prob(chunk)
                is_speech_start = (
                    (speech_prob >= VAD_START_PROB and rms >= SPEECH_START_RMS_FLOOR)
                    or rms >= ENERGY_FALLBACK_RMS
                )
                is_speech_active = (
                    (speech_prob >= VAD_KEEP_PROB and rms >= SPEECH_KEEP_RMS_FLOOR)
                    or rms >= ENERGY_FALLBACK_RMS
                )

                if not speech_started:
                    if is_speech_start:
                        consecutive_speech_frames += 1
                    else:
                        consecutive_speech_frames = 0

                    if consecutive_speech_frames >= MIN_TRIGGER_FRAMES:
                        speech_started = True
                        pre_samples = sum(c.size for c in preroll)
                        utterance_start_sec = max(0.0, (total_samples - pre_samples) / SAMPLE_RATE)
                        utterance_chunks.extend(preroll)
                        utterance_samples += pre_samples
                        preroll.clear()
                        utterance_chunks.append(chunk)
                        utterance_samples += chunk.size
                        active_speech_samples += chunk.size
                        silence_samples = 0
                    else:
                        preroll.append(chunk)
                elif is_speech_active:
                    utterance_chunks.append(chunk)
                    utterance_samples += chunk.size
                    active_speech_samples += chunk.size
                    silence_samples = 0
                else:
                    utterance_chunks.append(chunk)
                    utterance_samples += chunk.size
                    silence_samples += chunk.size

                total_samples += chunk.size

                # Split and enqueue on pause, soft dip after 7.5s, or hard cap at 10s
                if speech_started:
                    if silence_samples >= SILENCE_COMMIT_SAMPLES:
                        enqueue_current_utterance(keep_tail=False)
                        continue
                    if utterance_samples >= SOFT_SPLIT_SAMPLES and not is_speech_active:
                        enqueue_current_utterance(keep_tail=True)
                        continue
                    if utterance_samples >= HARD_SPLIT_SAMPLES:
                        enqueue_current_utterance(keep_tail=True)
                        continue

                    # Enqueue live partial hypothesis only when worker & queue are idle
                    if (
                        "whisper-small" not in model_name
                        and not infer_busy
                        and utterance_queue.empty()
                        and (utterance_samples - last_partial_samples) >= PARTIAL_INTERVAL_SAMPLES
                        and utterance_samples >= int(0.8 * SAMPLE_RATE)
                    ):
                        last_partial_samples = utterance_samples
                        snapshot = np.concatenate(utterance_chunks)
                        utterance_queue.put_nowait(("partial", snapshot, utterance_start_sec, total_samples / SAMPLE_RATE))

    except WebSocketDisconnect:
        ws_closed = True
        logger.info("WebSocket client disconnected.")
    except Exception as exc:
        ws_closed = True
        logger.exception("WebSocket transcription error: %s", exc)
        await safe_send({"type": "error", "message": str(exc)})
    finally:
        ws_closed = True
        if not worker_task.done():
            worker_task.cancel()
            try:
                await worker_task
            except BaseException:
                pass
