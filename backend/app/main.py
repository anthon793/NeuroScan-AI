from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.routers import (
    auth,
    dashboard,
    scans,
    reports,
    users,
    patients,
    notifications,
    settings as settings_router,
)
from app.services.detection_service import detection_service

app = FastAPI(title=settings.app_name, debug=settings.debug)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router, prefix=f"{settings.api_prefix}/auth", tags=["auth"])
app.include_router(dashboard.router, prefix=f"{settings.api_prefix}/dashboard", tags=["dashboard"])
app.include_router(scans.router, prefix=f"{settings.api_prefix}/scans", tags=["scans"])
app.include_router(reports.router, prefix=f"{settings.api_prefix}/reports", tags=["reports"])
app.include_router(users.router, prefix=f"{settings.api_prefix}/users", tags=["users"])
app.include_router(patients.router, prefix=f"{settings.api_prefix}/patients", tags=["patients"])
app.include_router(notifications.router, prefix=f"{settings.api_prefix}/notifications", tags=["notifications"])
app.include_router(settings_router.router, prefix=f"{settings.api_prefix}/settings", tags=["settings"])


@app.get("/")
def root() -> dict:
    return {"message": "NeuroScan AI Backend is running"}


@app.on_event("startup")
def warm_up_detection_model() -> None:
    if settings.yolo_warmup_enabled:
        detection_service.warm_up()
