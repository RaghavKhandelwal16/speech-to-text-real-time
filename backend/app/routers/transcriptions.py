import json
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Transcription
from app.schemas import (
    LanguageStat,
    TranscriptionCreate,
    TranscriptionListResponse,
    TranscriptionRead,
    TranscriptionStats,
    TranscriptionUpdate,
)

router = APIRouter(prefix="/api/transcriptions", tags=["transcriptions"])


def _auto_title(text: str) -> str:
    words = text.strip().split()
    if not words:
        return "Untitled Transcription"
    snippet = " ".join(words[:7])
    return f"{snippet}..." if len(words) > 7 else snippet


def _word_count(text: str) -> int:
    return len([w for w in text.strip().split() if w])


def _format_srt_timestamp(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000)))
    hours = ms_total // 3_600_000
    minutes = (ms_total % 3_600_000) // 60_000
    secs = (ms_total % 60_000) // 1000
    ms = ms_total % 1000
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{ms:03d}"


def _compute_stats(db: Session) -> TranscriptionStats:
    total_count = db.query(func.count(Transcription.id)).scalar() or 0
    total_words = db.query(func.coalesce(func.sum(Transcription.word_count), 0)).scalar() or 0
    total_duration = db.query(func.coalesce(func.sum(Transcription.duration_seconds), 0.0)).scalar() or 0.0
    starred_count = (
        db.query(func.count(Transcription.id)).filter(Transcription.is_starred.is_(True)).scalar() or 0
    )
    lang_rows = (
        db.query(Transcription.detected_language, func.count(Transcription.id))
        .group_by(Transcription.detected_language)
        .order_by(func.count(Transcription.id).desc())
        .all()
    )
    return TranscriptionStats(
        total_count=int(total_count),
        total_words=int(total_words),
        total_duration_seconds=round(float(total_duration), 2),
        starred_count=int(starred_count),
        languages=[LanguageStat(language=lang, count=int(cnt)) for lang, cnt in lang_rows],
    )


@router.get("", response_model=TranscriptionListResponse)
def list_transcriptions(
    q: str = Query(default="", description="Search text in title, transcript, or notes"),
    language: str = Query(default="", description="Filter by detected_language"),
    starred: bool | None = Query(default=None, description="Filter by starred status"),
    sort_by: Literal["newest", "oldest", "duration", "words"] = Query(default="newest"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> TranscriptionListResponse:
    query = db.query(Transcription)

    if q.strip():
        pattern = f"%{q.strip()}%"
        query = query.filter(
            or_(
                Transcription.title.ilike(pattern),
                Transcription.transcript_text.ilike(pattern),
                Transcription.notes.ilike(pattern),
            )
        )

    if language.strip() and language.strip().lower() != "all":
        query = query.filter(Transcription.detected_language == language.strip())

    if starred is not None:
        query = query.filter(Transcription.is_starred.is_(starred))

    total = query.count()

    if sort_by == "oldest":
        query = query.order_by(Transcription.created_at.asc())
    elif sort_by == "duration":
        query = query.order_by(Transcription.duration_seconds.desc(), Transcription.created_at.desc())
    elif sort_by == "words":
        query = query.order_by(Transcription.word_count.desc(), Transcription.created_at.desc())
    else:
        query = query.order_by(Transcription.created_at.desc())

    items = query.offset(offset).limit(limit).all()
    stats = _compute_stats(db)
    return TranscriptionListResponse(items=items, total=total, stats=stats)


@router.post("", response_model=TranscriptionRead, status_code=status.HTTP_201_CREATED)
def create_transcription(payload: TranscriptionCreate, db: Session = Depends(get_db)) -> Transcription:
    clean_text = payload.transcript_text.strip()
    if not clean_text:
        raise HTTPException(status_code=422, detail="Transcript text cannot be empty.")

    title = payload.title.strip() or _auto_title(clean_text)
    record = Transcription(
        title=title,
        transcript_text=clean_text,
        detected_language=payload.detected_language.strip() or "auto",
        language_mode=payload.language_mode.strip() or "auto",
        engine=payload.engine.strip() or "whisper-base-onnx",
        source_type=payload.source_type.strip() or "live_mic",
        duration_seconds=round(float(payload.duration_seconds), 2),
        word_count=_word_count(clean_text),
        segments=[s.model_dump() for s in payload.segments],
        notes=payload.notes.strip(),
        is_starred=payload.is_starred,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


@router.get("/{transcription_id}", response_model=TranscriptionRead)
def get_transcription(transcription_id: int, db: Session = Depends(get_db)) -> Transcription:
    record = db.get(Transcription, transcription_id)
    if not record:
        raise HTTPException(status_code=404, detail="Transcription not found.")
    return record


@router.patch("/{transcription_id}", response_model=TranscriptionRead)
def update_transcription(
    transcription_id: int, payload: TranscriptionUpdate, db: Session = Depends(get_db)
) -> Transcription:
    record = db.get(Transcription, transcription_id)
    if not record:
        raise HTTPException(status_code=404, detail="Transcription not found.")

    data = payload.model_dump(exclude_unset=True)
    if "transcript_text" in data and data["transcript_text"] is not None:
        cleaned = data["transcript_text"].strip()
        if not cleaned:
            raise HTTPException(status_code=422, detail="Transcript text cannot be empty.")
        record.transcript_text = cleaned
        record.word_count = _word_count(cleaned)

    if "title" in data and data["title"] is not None:
        record.title = data["title"].strip() or record.title

    if "detected_language" in data and data["detected_language"] is not None:
        record.detected_language = data["detected_language"].strip()

    if "language_mode" in data and data["language_mode"] is not None:
        record.language_mode = data["language_mode"].strip()

    if "notes" in data and data["notes"] is not None:
        record.notes = data["notes"].strip()

    if "is_starred" in data and data["is_starred"] is not None:
        record.is_starred = data["is_starred"]

    if "segments" in data and data["segments"] is not None:
        record.segments = [s.model_dump() if hasattr(s, "model_dump") else s for s in data["segments"]]

    db.commit()
    db.refresh(record)
    return record


@router.delete("/{transcription_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_transcription(transcription_id: int, db: Session = Depends(get_db)) -> Response:
    record = db.get(Transcription, transcription_id)
    if not record:
        raise HTTPException(status_code=404, detail="Transcription not found.")
    db.delete(record)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{transcription_id}/export")
def export_transcription(
    transcription_id: int,
    format: Literal["txt", "json", "srt"] = Query(default="txt"),
    db: Session = Depends(get_db),
) -> Response:
    record = db.get(Transcription, transcription_id)
    if not record:
        raise HTTPException(status_code=404, detail="Transcription not found.")

    safe_slug = f"transcription-{record.id}"

    if format == "json":
        payload = TranscriptionRead.model_validate(record).model_dump(mode="json")
        return Response(
            content=json.dumps(payload, indent=2, ensure_ascii=False),
            media_type="application/json; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{safe_slug}.json"'},
        )

    if format == "srt":
        segments = record.segments or []
        if not segments:
            segments = [{"start": 0.0, "end": max(2.0, record.duration_seconds), "text": record.transcript_text}]
        lines: list[str] = []
        for idx, seg in enumerate(segments, start=1):
            start_ts = _format_srt_timestamp(float(seg.get("start", 0.0)))
            end_ts = _format_srt_timestamp(float(seg.get("end", max(1.0, float(seg.get("start", 0.0)) + 2.0))))
            lines.append(f"{idx}\n{start_ts} --> {end_ts}\n{seg.get('text', '').strip()}\n")
        return Response(
            content="\n".join(lines),
            media_type="text/plain; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{safe_slug}.srt"'},
        )

    content = (
        f"Title: {record.title}\n"
        f"Language: {record.detected_language}\n"
        f"Engine: {record.engine}\n"
        f"Duration: {record.duration_seconds}s\n"
        f"Created: {record.created_at.isoformat()}\n"
        f"{'-' * 50}\n\n"
        f"{record.transcript_text}\n"
    )
    if record.notes:
        content += f"\nNotes:\n{record.notes}\n"

    return Response(
        content=content,
        media_type="text/plain; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{safe_slug}.txt"'},
    )
