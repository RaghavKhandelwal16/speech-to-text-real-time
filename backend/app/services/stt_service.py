from __future__ import annotations

import base64
import io
import logging
import os
import re
import threading
import wave
from dataclasses import dataclass
from typing import Any

import av
import httpx
import numpy as np
import onnx_asr
import onnxruntime as rt
from onnx_asr.models.whisper import WhisperHf

from app.config import settings
from app.schemas import SegmentItem

logger = logging.getLogger(__name__)

SAMPLE_RATE = 16000

HALLUCINATION_PHRASES = {
    "thanks for watching",
    "thank you for watching",
    "thanks for listening",
    "thank you for listening",
    "thank you",
    "thanks",
    "bye",
    "bye bye",
    "you",
    "please subscribe",
    "subscribe",
    "subtitles by the amara org community",
    "amara org",
    "silence",
    "shh",
    "ssh",
}

HALLUCINATION_SUBSTRINGS = (
    "thanks for watching",
    "thank you for watching",
    "subtitles by",
    "amara.org",
    "<<<",
    ">>>",
)

ARTIFACT_RE = re.compile(r"(<+[^>]*>+)|(\[[^\]]*\])|(\([^\)]*\))")
PUNCT_EDGE_RE = re.compile(r"^[\W_]+|[\W_]+$")
DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
LATIN_RE = re.compile(r"[A-Za-z]")


AVAILABLE_STT_MODELS = [
    {
        "id": "whisper-base",
        "label": "Whisper Base (ONNX int8 • Fast Real-Time)",
        "provider": "self-deployed",
        "languages": ["hi-en", "auto", "hi", "en"],
    },
    {
        "id": "onnx-community/whisper-small",
        "label": "Whisper Small (ONNX int8 • Higher Accuracy)",
        "provider": "self-deployed",
        "languages": ["hi-en", "auto", "hi", "en"],
    },
    {
        "id": "onnx-community/whisper-tiny",
        "label": "Whisper Tiny (ONNX int8 • Ultra-Low Latency)",
        "provider": "self-deployed",
        "languages": ["hi-en", "auto", "hi", "en"],
    },
]


def _build_session_options() -> rt.SessionOptions:
    """Limit ONNX Runtime intra-op threads to avoid P/E-core thrashing on modern CPUs."""
    so = rt.SessionOptions()
    cpu_count = os.cpu_count() or 4
    so.intra_op_num_threads = min(4, max(2, cpu_count))
    so.inter_op_num_threads = 1
    return so


def _patch_whisper_hf_decoding(model: Any) -> None:
    """Patch WhisperHf greedy decoder with strict anti-repetition guards."""
    asr = getattr(model, "asr", None)
    if not isinstance(asr, WhisperHf) or getattr(asr, "_anti_loop_patched", False):
        return

    def safe_decoding(input_features: rt.OrtValue, tokens: np.ndarray, max_length: int = 192) -> np.ndarray:
        state = asr._create_state()
        limit = min(max_length, 192)
        for _ in range(tokens.shape[-1], limit):
            logits, state = asr._decode(tokens, state, input_features)
            step_logits = logits[:, -1].copy()
            for b in range(tokens.shape[0]):
                hist = tokens[b, 4:].tolist()
                # Penalize recently generated tokens
                for tok in set(hist[-24:]):
                    if step_logits[b, tok] > 0:
                        step_logits[b, tok] /= 1.2
                    else:
                        step_logits[b, tok] *= 1.2
                # Block repeating the exact same token more than 2 times in a row
                if len(hist) >= 2 and hist[-1] == hist[-2]:
                    step_logits[b, hist[-1]] = -1e9
                # Block repeating any 2-gram (e.g., "Data Data" if split across 2 tokens)
                if len(hist) >= 4 and hist[-2:] == hist[-4:-2]:
                    step_logits[b, hist[-2]] = -1e9
                # Block repeating any 3-gram in the recent history
                if len(hist) >= 3:
                    prefix = hist[-2:]
                    for j in range(len(hist) - 2):
                        if hist[j : j + 2] == prefix:
                            step_logits[b, hist[j + 2]] = -1e9
            next_tokens = step_logits.argmax(axis=-1)
            next_tokens[tokens[:, -1] == asr._eos_token_id] = asr._eos_token_id
            tokens = np.hstack((tokens, next_tokens[:, None]))
            if (tokens[:, -1] == asr._eos_token_id).all():
                break
        return tokens

    asr._decoding = safe_decoding  # type: ignore[method-assign]
    asr._anti_loop_patched = True  # type: ignore[attr-defined]


def detect_script_language(text: str, requested_mode: str = "auto") -> str:
    """Detect whether the transcribed text is Hindi, English, or mixed Hindi-English."""
    dev_count = len(DEVANAGARI_RE.findall(text))
    lat_count = len(LATIN_RE.findall(text))
    if dev_count > 0 and lat_count >= 2:
        return "hi-en"
    if dev_count > 0:
        return "hi"
    if lat_count > 0:
        if requested_mode == "hi-en":
            return "hi-en"
        return "en"
    return requested_mode or "auto"


def sanitize_transcript_text(text: str) -> str:
    """Strip Whisper bracketed/angle noise artifacts and extra whitespace."""
    cleaned = ARTIFACT_RE.sub(" ", text)
    return re.sub(r"\s+", " ", cleaned).strip()


def is_hallucination(text: str, rms: float) -> bool:
    raw_lower = text.strip().lower()
    if any(sub in raw_lower for sub in HALLUCINATION_SUBSTRINGS) and rms < 0.03:
        return True

    cleaned = sanitize_transcript_text(text).lower()
    normalized = PUNCT_EDGE_RE.sub("", re.sub(r"[^\w\s\u0900-\u097F]", " ", cleaned)).strip()
    normalized = re.sub(r"\s+", " ", normalized)

    if not normalized:
        return True
    if normalized in HALLUCINATION_PHRASES and rms < 0.03:
        return True
    if len(normalized) <= 2 and rms < 0.015:
        return True

    # Reject single-character or hiss noise bursts like "sssshhhh"
    if re.fullmatch(r"[shz]{3,}", normalized):
        return True

    # Reject runaway repetition hallucinations like "Data Data Data Data ..."
    words = normalized.split()
    if len(words) >= 6:
        unique_ratio = len(set(words)) / len(words)
        if unique_ratio < 0.25:
            return True
    return False


def compute_rms(audio: np.ndarray) -> float:
    if audio.size == 0:
        return 0.0
    return float(np.sqrt(np.mean(np.square(audio, dtype=np.float32))))


def decode_audio_bytes(data: bytes) -> tuple[np.ndarray, float]:
    """Decode any common audio container (wav, mp3, webm, ogg, m4a) to 16kHz mono float32 using PyAV."""
    resampler = av.AudioResampler(format="flt", layout="mono", rate=SAMPLE_RATE)
    chunks: list[np.ndarray] = []

    with av.open(io.BytesIO(data)) as container:
        audio_stream = next((s for s in container.streams if s.type == "audio"), None)
        if audio_stream is None:
            raise ValueError("No audio stream found in uploaded file.")

        for frame in container.decode(audio_stream):
            resampled_frames = resampler.resample(frame)
            for r_frame in resampled_frames:
                arr = r_frame.to_ndarray().reshape(-1).astype(np.float32)
                if arr.size > 0:
                    chunks.append(arr)

        for r_frame in resampler.resample(None):
            arr = r_frame.to_ndarray().reshape(-1).astype(np.float32)
            if arr.size > 0:
                chunks.append(arr)

    if not chunks:
        return np.zeros(0, dtype=np.float32), 0.0

    waveform = np.concatenate(chunks)
    peak = float(np.max(np.abs(waveform))) if waveform.size else 0.0
    if peak > 1.0:
        waveform = waveform / peak
    duration = float(waveform.size) / SAMPLE_RATE
    return waveform, round(duration, 2)


@dataclass
class TranscriptionOutput:
    text: str
    detected_language: str
    segments: list[SegmentItem]
    duration_seconds: float
    engine: str


class StreamingSileroVad:
    """Stateful per-connection 16 kHz Silero VAD detector operating on 512-sample (32ms) frames."""

    HOP_SIZE = 512
    CONTEXT_SIZE = 64

    def __init__(self, silero_session: rt.InferenceSession) -> None:
        self._session = silero_session
        self._state = np.zeros((2, 1, 128), dtype=np.float32)
        self._context = np.zeros(self.CONTEXT_SIZE, dtype=np.float32)
        self._pending = np.zeros(0, dtype=np.float32)

    def max_speech_prob(self, chunk: np.ndarray) -> float:
        if chunk.size == 0:
            return 0.0
        buf = np.concatenate([self._pending, chunk.astype(np.float32)])
        max_prob = 0.0
        offset = 0
        while offset + self.HOP_SIZE <= buf.size:
            hop = buf[offset : offset + self.HOP_SIZE]
            frame = np.concatenate([self._context, hop])[None, :]
            output, new_state = self._session.run(
                ["output", "stateN"],
                {"input": frame, "state": self._state, "sr": [SAMPLE_RATE]},
            )
            self._state = new_state
            self._context = hop[-self.CONTEXT_SIZE :]
            prob = float(output[0, 0])
            if prob > max_prob:
                max_prob = prob
            offset += self.HOP_SIZE
        self._pending = buf[offset:]
        return max_prob


class SttService:
    """Thread-safe manager for self-deployed ONNX Whisper + Silero VAD models."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._models: dict[str, Any] = {}
        self._vad: Any | None = None
        self._sess_options = _build_session_options()

    def get_vad(self) -> Any:
        with self._lock:
            if self._vad is None:
                logger.info("Loading Silero VAD ONNX model...")
                self._vad = onnx_asr.load_vad("silero", sess_options=self._sess_options)
            return self._vad

    def create_streaming_vad(self) -> StreamingSileroVad:
        vad = self.get_vad()
        return StreamingSileroVad(vad._model)

    def get_model(self, model_name: str | None = None) -> tuple[Any, str]:
        target = model_name or settings.whisper_model
        with self._lock:
            if target in self._models:
                return self._models[target], target

            logger.info("Loading self-deployed STT model '%s'...", target)
            quant = settings.whisper_quantization or "int8"
            try:
                model = onnx_asr.load_model(target, quantization=quant, sess_options=self._sess_options)
            except Exception as exc:
                logger.warning("Quantized '%s' (%s) failed (%s); retrying default precision.", target, quant, exc)
                model = onnx_asr.load_model(target, sess_options=self._sess_options)

            _patch_whisper_hf_decoding(model)
            self._models[target] = model
            return model, target

    def warmup(self) -> None:
        self.get_model(settings.whisper_model)
        self.get_vad()

    def is_loaded(self, model_name: str | None = None) -> bool:
        target = model_name or settings.whisper_model
        return target in self._models

    @staticmethod
    def _whisper_language_arg(language_mode: str) -> str | None:
        if language_mode in ("hi", "en"):
            return language_mode
        return None

    def transcribe_waveform(
        self,
        waveform: np.ndarray,
        *,
        language_mode: str = "auto",
        model_name: str | None = None,
        use_vad: bool = True,
    ) -> TranscriptionOutput:
        duration = round(float(waveform.size) / SAMPLE_RATE, 2)
        if waveform.size < int(0.25 * SAMPLE_RATE):
            return TranscriptionOutput(
                text="",
                detected_language=language_mode,
                segments=[],
                duration_seconds=duration,
                engine=model_name or settings.whisper_model,
            )

        rms = compute_rms(waveform)
        if rms < 0.0005:
            return TranscriptionOutput(
                text="",
                detected_language=language_mode,
                segments=[],
                duration_seconds=duration,
                engine=model_name or settings.whisper_model,
            )

        # Gently boost quiet verified speech without distorting normal speech or amplifying zeroed silence
        peak = float(np.max(np.abs(waveform)))
        if 0.002 < peak < 0.20:
            gain = min(4.0, 0.45 / peak)
            waveform = np.clip(waveform * gain, -1.0, 1.0).astype(np.float32)

        model, resolved_name = self.get_model(model_name)
        lang_arg = self._whisper_language_arg(language_mode)

        segments_out: list[SegmentItem] = []
        if use_vad and duration >= 1.2:
            vad = self.get_vad()
            vad_model = model.with_vad(vad)
            raw_segments = list(vad_model.recognize(waveform, sample_rate=SAMPLE_RATE, language=lang_arg))
            for seg in raw_segments:
                raw_seg_text = (seg.text or "").strip()
                if raw_seg_text and not is_hallucination(raw_seg_text, rms):
                    seg_text = sanitize_transcript_text(raw_seg_text)
                    if not seg_text:
                        continue
                    seg_lang = detect_script_language(seg_text, language_mode)
                    segments_out.append(
                        SegmentItem(
                            start=round(float(seg.start), 2),
                            end=round(float(seg.end), 2),
                            text=seg_text,
                            language=seg_lang,
                        )
                    )
        else:
            raw_text = model.recognize(waveform, sample_rate=SAMPLE_RATE, language=lang_arg)
            raw_clean = (raw_text or "").strip()
            if raw_clean and not is_hallucination(raw_clean, rms):
                clean_text = sanitize_transcript_text(raw_clean)
                if clean_text:
                    seg_lang = detect_script_language(clean_text, language_mode)
                    segments_out.append(
                        SegmentItem(
                            start=0.0,
                            end=duration,
                            text=clean_text,
                            language=seg_lang,
                        )
                    )

        full_text = " ".join(s.text for s in segments_out).strip()
        detected = detect_script_language(full_text, language_mode) if full_text else language_mode

        return TranscriptionOutput(
            text=full_text,
            detected_language=detected,
            segments=segments_out,
            duration_seconds=duration,
            engine=f"{resolved_name}-onnx",
        )

    def transcribe_with_gemini(
        self,
        waveform: np.ndarray,
        *,
        language_mode: str = "hi-en",
    ) -> TranscriptionOutput:
        """Transcribe a speech segment using Gemini REST API (with automatic model fallback)."""
        duration = round(float(waveform.size) / SAMPLE_RATE, 2)
        key = settings.gemini_api_key.strip()
        if not key:
            raise RuntimeError("GEMINI_API_KEY is not configured in .env")

        if waveform.size < int(0.25 * SAMPLE_RATE) or compute_rms(waveform) < 0.0005:
            return TranscriptionOutput(
                text="",
                detected_language=language_mode,
                segments=[],
                duration_seconds=duration,
                engine="gemini-flash",
            )

        peak = float(np.max(np.abs(waveform)))
        if 0.002 < peak < 0.25:
            waveform = np.clip(waveform * min(4.0, 0.5 / peak), -1.0, 1.0).astype(np.float32)

        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(SAMPLE_RATE)
            wf.writeframes((np.clip(waveform, -1.0, 1.0) * 32767).astype(np.int16).tobytes())
        b64_wav = base64.b64encode(buf.getvalue()).decode("ascii")

        if language_mode == "hi":
            prompt = "Transcribe the spoken Hindi audio verbatim in Devanagari script. Output ONLY the transcription, or empty text if no speech."
        elif language_mode == "en":
            prompt = "Transcribe the spoken English audio verbatim. Output ONLY the transcription, or empty text if no speech."
        else:
            prompt = (
                "Transcribe this multilingual Hindi and English spoken audio verbatim, word for word. "
                "Keep English words in English and Hindi words in Devanagari (or natural Hinglish). "
                "Output ONLY the spoken transcription text, with no commentary."
            )

        configured = (settings.gemini_live_model or "").strip()
        candidates: list[str] = []
        if configured and configured != "gemini-2.0-flash-exp":
            candidates.append(configured)
        for fallback_model in ("gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-3.8-flash"):
            if fallback_model not in candidates:
                candidates.append(fallback_model)

        last_err = ""
        for model_id in candidates:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_id}:generateContent?key={key}"
            payload = {
                "contents": [
                    {
                        "parts": [
                            {"text": prompt},
                            {"inlineData": {"mimeType": "audio/wav", "data": b64_wav}},
                        ]
                    }
                ],
                "generationConfig": {
                    "temperature": 0.0,
                },
            }
            if "lite" in model_id:
                payload["generationConfig"]["thinkingConfig"] = {"thinkingLevel": "minimal"}
            try:
                resp = httpx.post(url, json=payload, timeout=15.0)
                if resp.status_code == 200:
                    data = resp.json()
                    parts = (
                        data.get("candidates", [{}])[0]
                        .get("content", {})
                        .get("parts", [])
                    )
                    raw_text = " ".join(p.get("text", "") for p in parts if isinstance(p, dict)).strip()
                    clean_text = sanitize_transcript_text(raw_text)
                    if not clean_text or is_hallucination(clean_text, compute_rms(waveform)):
                        return TranscriptionOutput(
                            text="",
                            detected_language=language_mode,
                            segments=[],
                            duration_seconds=duration,
                            engine=model_id,
                        )
                    detected = detect_script_language(clean_text, language_mode)
                    return TranscriptionOutput(
                        text=clean_text,
                        detected_language=detected,
                        segments=[
                            SegmentItem(
                                start=0.0,
                                end=duration,
                                text=clean_text,
                                language=detected,
                            )
                        ],
                        duration_seconds=duration,
                        engine=model_id,
                    )
                last_err = f"{model_id} HTTP {resp.status_code}: {resp.text[:180]}"
                logger.warning("Gemini STT attempt failed: %s", last_err)
            except Exception as exc:
                last_err = f"{model_id} {type(exc).__name__}: {exc}"
                logger.warning("Gemini STT request error: %s", last_err)

        raise RuntimeError(f"All Gemini models failed ({last_err})")


stt_service = SttService()
