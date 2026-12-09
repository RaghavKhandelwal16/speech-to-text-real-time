from fastapi import APIRouter, HTTPException, Response

from app.schemas import TtsSynthesizeRequest
from app.services.tts_service import tts_service

router = APIRouter(prefix="/api/tts", tags=["tts"])


@router.get("/voices")
def list_tts_voices() -> dict:
    return tts_service.list_voices()


@router.post("/synthesize")
async def synthesize_speech(payload: TtsSynthesizeRequest) -> Response:
    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=422, detail="Text to synthesize cannot be empty.")

    try:
        audio_bytes, media_type, resolved_voice = await tts_service.synthesize(
            text,
            engine=payload.engine,
            voice=payload.voice,
            speed=payload.speed,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Text-to-speech synthesis failed: {exc}") from exc

    return Response(
        content=audio_bytes,
        media_type=media_type,
        headers={"X-TTS-Voice": resolved_voice},
    )
