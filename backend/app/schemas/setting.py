from pydantic import BaseModel


class SystemInfo(BaseModel):
    version: str
    runtime_version: str
    last_updated: str
    uptime: str
    update_available: bool
    latest_version: str | None = None


class CheckUpdateData(BaseModel):
    update_available: bool
    latest_version: str | None = None
    release_notes: str | None = None
