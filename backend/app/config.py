import os
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

# Ensure reliable Hugging Face downloads on Windows & restricted networks
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

BASE_DIR = Path(__file__).resolve().parent.parent.parent
DATA_DIR = BASE_DIR / "data"
MODELS_DIR = BASE_DIR / "models"


class Settings(BaseSettings):
    app_name: str = "PolyGlot Speech Studio"
    port: int = 8000
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000"

    # Supports PostgreSQL (e.g., postgresql+psycopg2://...) or SQLite fallback
    database_url: str = f"sqlite:///{(DATA_DIR / 'transcriptions.db').as_posix()}"

    # Self-deployed open-source STT settings
    whisper_model: str = "whisper-base"
    whisper_quantization: str = "int8"
    preload_models: bool = False

    # Optional Gemini API integration (supports Gemini 3.5 Flash Lite / 3.8 Flash)
    gemini_api_key: str = ""
    gemini_live_model: str = "gemini-3.5-flash-lite"

    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def db_backend(self) -> str:
        url = self.database_url.lower()
        if url.startswith("postgresql"):
            return "postgresql"
        if url.startswith("mysql"):
            return "mysql"
        return "sqlite"


settings = Settings()
DATA_DIR.mkdir(parents=True, exist_ok=True)
MODELS_DIR.mkdir(parents=True, exist_ok=True)
