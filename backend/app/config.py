from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "NeuroScan AI Backend"
    app_env: str = "development"
    debug: bool = True

    host: str = "0.0.0.0"
    port: int = 8000
    api_prefix: str = "/api/v1"

    jwt_secret_key: str = "change-this-secret"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 60
    refresh_token_expire_days: int = 7

    yolo_model_path: str = "best.pt"
    yolo_confidence_threshold: float = 0.25
    yolo_image_size: int = 640
    yolo_device: str | None = None
    yolo_half_precision: bool = False
    yolo_warmup_enabled: bool = True
    explainability_max_dimension: int = 768
    segmentation_model_path: str = "models/segmentation_3d.pt"
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-2.5-flash"
    gemini_timeout_seconds: int = 12

    @field_validator("debug", mode="before")
    @classmethod
    def parse_debug(cls, value: object) -> bool:
        if isinstance(value, bool):
            return value
        raw = str(value or "").strip().lower()
        if raw in {"1", "true", "yes", "on", "debug", "development", "dev"}:
            return True
        if raw in {"0", "false", "no", "off", "release", "production", "prod"}:
            return False
        return True

    model_config = SettingsConfigDict(
        env_file=str(Path(__file__).resolve().parents[1] / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
