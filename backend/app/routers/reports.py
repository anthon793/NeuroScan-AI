from datetime import datetime
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import FileResponse

from app.core.dependencies import get_current_user, require_roles
from app.schemas.report import GenerateReportRequest
from app.services.store import store

router = APIRouter()

MEDIA_REPORTS = Path(__file__).resolve().parents[2] / "media" / "reports"
MEDIA_REPORTS.mkdir(parents=True, exist_ok=True)


@router.get("")
def list_reports(page: int = 1, page_size: int = 20, type: str | None = None, current_user: dict = Depends(get_current_user)):
    items = store.reports
    if type:
        items = [r for r in items if r["type"] == type]
    return {"success": True, "data": store.paginate(items, page, page_size)}


@router.post("/generate", status_code=status.HTTP_201_CREATED)
def generate(payload: GenerateReportRequest, current_user: dict = Depends(require_roles("super_admin", "radiologist"))):
    report_id = f"rpt-{str(uuid4())[:8]}"
    out_path = MEDIA_REPORTS / f"{report_id}.txt"
    out_path.write_text(f"Report: {payload.title}\nType: {payload.type}\nGenerated: {datetime.now().isoformat()}\n")

    record = {
        "id": report_id,
        "title": payload.title,
        "type": payload.type,
        "date": datetime.now().strftime("%Y-%m-%d"),
        "generated_by": current_user["name"],
        "size": "0.01 MB",
        "download_url": f"/api/v1/reports/{report_id}/download",
        "file_path": str(out_path),
    }
    store.reports.insert(0, record)

    return {"success": True, "data": {"report_id": report_id, "status": "ready", "estimated_time": 1}}


@router.get("/{report_id}")
def get_report(report_id: str, current_user: dict = Depends(get_current_user)):
    report = next((r for r in store.reports if r["id"] == report_id), None)
    if not report:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found")
    return {"success": True, "data": report}


@router.get("/{report_id}/status")
def report_status(report_id: str, current_user: dict = Depends(get_current_user)):
    report = next((r for r in store.reports if r["id"] == report_id), None)
    if not report:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found")
    return {"success": True, "data": {"report_id": report_id, "status": "ready", "download_url": report["download_url"]}}


@router.get("/{report_id}/download")
def download(report_id: str, current_user: dict = Depends(get_current_user)):
    report = next((r for r in store.reports if r["id"] == report_id), None)
    if not report:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found")

    file_path = Path(report.get("file_path", ""))
    if not file_path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report file not found")

    return FileResponse(file_path, media_type="text/plain", filename=f"{report_id}.txt")


@router.delete("/{report_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete(report_id: str, current_user: dict = Depends(require_roles("super_admin"))):
    idx = next((i for i, r in enumerate(store.reports) if r["id"] == report_id), None)
    if idx is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found")
    store.reports.pop(idx)
    return None
