from __future__ import annotations

import io
import logging
import re
import threading
import wave
from pathlib import Path

import edge_tts
from huggingface_hub import hf_hub_download
from piper_tts import PiperVoice, SynthesisConfig

from app.config import MODELS_DIR

logger = logging.getLogger(__name__)

DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
LATIN_RE = re.compile(r"[A-Za-z]")

PIPER_VOICES: dict[str, dict[str, str]] = {
    "hi_IN-priyamvada-medium": {
        "label": "Priyamvada (Hindi • Open-Source Piper ONNX)",
        "language": "hi",
        "onnx": "hi/hi_IN/priyamvada/medium/hi_IN-priyamvada-medium.onnx",
        "config": "hi/hi_IN/priyamvada/medium/hi_IN-priyamvada-medium.onnx.json",
    },
    "hi_IN-rohan-medium": {
        "label": "Rohan (Hindi Male • Open-Source Piper ONNX)",
        "language": "hi",
        "onnx": "hi/hi_IN/rohan/medium/hi_IN-rohan-medium.onnx",
        "config": "hi/hi_IN/rohan/medium/hi_IN-rohan-medium.onnx.json",
    },
    "en_US-lessac-medium": {
        "label": "Lessac (English US • Open-Source Piper ONNX)",
        "language": "en",
        "onnx": "en/en_US/lessac/medium/en_US-lessac-medium.onnx",
        "config": "en/en_US/lessac/medium/en_US-lessac-medium.onnx.json",
    },
    "en_GB-alan-medium": {
        "label": "Alan (English UK • Open-Source Piper ONNX)",
        "language": "en",
        "onnx": "en/en_GB/alan/medium/en_GB-alan-medium.onnx",
        "config": "en/en_GB/alan/medium/en_GB-alan-medium.onnx.json",
    },
}

EDGE_VOICES: dict[str, dict[str, str]] = {
    "hi-IN-SwaraNeural": {
        "label": "Swara (Hindi + English Multilingual • Edge Neural)",
        "language": "hi-en",
    },
    "hi-IN-MadhurNeural": {
        "label": "Madhur (Hindi + English Male • Edge Neural)",
        "language": "hi-en",
    },
    "en-IN-NeerjaExpressiveNeural": {
        "label": "Neerja Expressive (Indian English • Edge Neural)",
        "language": "en-IN",
    },
    "en-IN-PrabhatNeural": {
        "label": "Prabhat (Indian English Male • Edge Neural)",
        "language": "en-IN",
    },
    "en-US-AvaMultilingualNeural": {
        "label": "Ava Multilingual (Global • Edge Neural)",
        "language": "multilingual",
    },
}


class TtsService:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._piper_cache: dict[str, PiperVoice] = {}
        self._piper_dir = MODELS_DIR / "piper"
        self._piper_dir.mkdir(parents=True, exist_ok=True)

    def list_voices(self) -> dict[str, list[dict[str, str]]]:
        piper_list = [
            {"id": vid, "engine": "piper", "label": meta["label"], "language": meta["language"]}
            for vid, meta in PIPER_VOICES.items()
        ]
        edge_list = [
            {"id": vid, "engine": "edge", "label": meta["label"], "language": meta["language"]}
            for vid, meta in EDGE_VOICES.items()
        ]
        return {"piper": piper_list, "edge": edge_list}

    def _get_piper_voice(self, voice_id: str) -> PiperVoice:
        if voice_id not in PIPER_VOICES:
            voice_id = "en_US-lessac-medium"
        with self._lock:
            if voice_id in self._piper_cache:
                return self._piper_cache[voice_id]

            meta = PIPER_VOICES[voice_id]
            logger.info("Downloading/loading open-source Piper voice '%s'...", voice_id)
            onnx_path = hf_hub_download(
                repo_id="rhasspy/piper-voices",
                filename=meta["onnx"],
                local_dir=str(self._piper_dir),
            )
            cfg_path = hf_hub_download(
                repo_id="rhasspy/piper-voices",
                filename=meta["config"],
                local_dir=str(self._piper_dir),
            )
            voice = PiperVoice.load(onnx_path, config_path=cfg_path)
            self._piper_cache[voice_id] = voice
            return voice

    def synthesize_piper(self, text: str, voice_id: str, speed: float = 1.0) -> tuple[bytes, str, str]:
        if voice_id == "auto" or voice_id not in PIPER_VOICES:
            has_dev = bool(DEVANAGARI_RE.search(text))
            voice_id = "hi_IN-priyamvada-medium" if has_dev else "en_US-lessac-medium"

        voice = self._get_piper_voice(voice_id)
        buf = io.BytesIO()
        syn_cfg = SynthesisConfig(length_scale=max(0.5, min(2.0, 1.0 / speed)))
        with wave.open(buf, "wb") as wav_file:
            voice.synthesize_wav(text, wav_file, syn_config=syn_cfg)
        return buf.getvalue(), "audio/wav", f"piper:{voice_id}"

    async def synthesize_edge(self, text: str, voice_id: str, speed: float = 1.0) -> tuple[bytes, str, str]:
        if voice_id == "auto" or voice_id not in EDGE_VOICES:
            has_dev = bool(DEVANAGARI_RE.search(text))
            voice_id = "hi-IN-SwaraNeural" if has_dev else "en-IN-NeerjaExpressiveNeural"

        rate_pct = int(round((speed - 1.0) * 100))
        rate_str = f"{rate_pct:+d}%"
        communicate = edge_tts.Communicate(text=text, voice=voice_id, rate=rate_str)
        audio_chunks: list[bytes] = []
        async for chunk in communicate.stream():
            if chunk.get("type") == "audio":
                audio_chunks.append(chunk["data"])
        if not audio_chunks:
            raise RuntimeError("Edge TTS returned empty audio stream.")
        return b"".join(audio_chunks), "audio/mpeg", f"edge:{voice_id}"

    async def synthesize(
        self, text: str, *, engine: str = "auto", voice: str = "auto", speed: float = 1.0
    ) -> tuple[bytes, str, str]:
        has_dev = bool(DEVANAGARI_RE.search(text))
        has_lat = bool(LATIN_RE.search(text))
        is_mixed = has_dev and has_lat

        if engine == "piper":
            try:
                return self.synthesize_piper(text, voice, speed)
            except (ImportError, OSError) as exc:
                logger.warning("Piper native phonemizer unavailable (%s); falling back to Edge TTS.", exc)
                audio_bytes, media_type, resolved = await self.synthesize_edge(text, "auto", speed)
                return audio_bytes, media_type, f"{resolved} (piper-fallback)"
        if engine == "edge":
            return await self.synthesize_edge(text, voice, speed)

        # Auto mode: prefer open-source local Piper for monolingual text,
        # and multilingual Edge Neural for mixed Hindi+English (with Piper fallback).
        if not is_mixed:
            try:
                return self.synthesize_piper(text, voice, speed)
            except Exception as exc:
                logger.warning("Piper auto TTS failed (%s); falling back to Edge TTS.", exc)
                return await self.synthesize_edge(text, voice, speed)

        try:
            return await self.synthesize_edge(text, voice, speed)
        except Exception as exc:
            logger.warning("Edge TTS failed (%s); falling back to open-source Piper TTS.", exc)
            return self.synthesize_piper(text, voice, speed)


tts_service = TtsService()
