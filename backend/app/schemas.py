from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class SegmentItem(BaseModel):
    start: float = 0.0
    end: float = 0.0
    text: str
    language: str = "auto"


class TranscriptionBase(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    transcript_text: str = Field(min_length=1)
    detected_language: str = Field(default="hi-en", max_length=32)
    language_mode: str = Field(default="auto", max_length=32)
    engine: str = Field(default="whisper-base-onnx", max_length=64)
    source_type: str = Field(default="live_mic", max_length=32)
    duration_seconds: float = Field(default=0.0, ge=0.0)
    segments: list[SegmentItem] = Field(default_factory=list)
    notes: str = Field(default="")
    is_starred: bool = False


class TranscriptionCreate(TranscriptionBase):
    title: str = Field(default="", max_length=200)


class TranscriptionUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    transcript_text: str | None = Field(default=None, min_length=1)
    detected_language: str | None = Field(default=None, max_length=32)
    language_mode: str | None = Field(default=None, max_length=32)
    notes: str | None = None
    is_starred: bool | None = None
    segments: list[SegmentItem] | None = None


class TranscriptionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    transcript_text: str
    detected_language: str
    language_mode: str
    engine: str
    source_type: str
    duration_seconds: float
    word_count: int
    segments: list[dict[str, Any]]
    notes: str
    is_starred: bool
    created_at: datetime
    updated_at: datetime


class LanguageStat(BaseModel):
    language: str
    count: int


class TranscriptionStats(BaseModel):
    total_count: int
    total_words: int
    total_duration_seconds: float
    starred_count: int
    languages: list[LanguageStat]


class TranscriptionListResponse(BaseModel):
    items: list[TranscriptionRead]
    total: int
    stats: TranscriptionStats


class TtsSynthesizeRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    engine: Literal["auto", "piper", "edge"] = "auto"
    voice: str = "auto"
    speed: float = Field(default=1.0, ge=0.5, le=2.0)


class FileTranscriptionResponse(BaseModel):
    transcript_text: str
    detected_language: str
    duration_seconds: float
    engine: str
    segments: list[SegmentItem]
    saved_record: TranscriptionRead | None = None
