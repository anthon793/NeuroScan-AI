from fastapi import APIRouter, Depends

from app.core.dependencies import require_roles
from app.services.store import store

router = APIRouter()


@router.get("")
def get_settings(current_user: dict = Depends(require_roles("super_admin"))):
    return {"success": True, "data": store.system_settings}


@router.put("")
def update_settings(payload: dict, current_user: dict = Depends(require_roles("super_admin"))):
    store.system_settings = payload
    return {"success": True, "message": "Settings saved successfully", "data": store.system_settings}


@router.get("/system-info")
def system_info(current_user: dict = Depends(require_roles("super_admin"))):
    return {
        "success": True,
        "data": {
            "version": "2.4.1",
            "runtime_version": "YOLOv8 8.1.0",
            "last_updated": "2026-02-15",
            "uptime": "14d 6h 32m",
            "update_available": False,
            "latest_version": None,
        },
    }


@router.post("/check-updates")
def check_updates(current_user: dict = Depends(require_roles("super_admin"))):
    return {
        "success": True,
        "data": {
            "update_available": True,
            "latest_version": "2.5.0",
            "release_notes": "https://example.com/releases/2.5.0",
        },
    }
