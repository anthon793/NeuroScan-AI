from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends

from app.core.dependencies import get_current_user
from app.services.store import store

router = APIRouter()


@router.get("/stats")
def stats(current_user: dict = Depends(get_current_user)):
    total_scans = len(store.scans)
    tumors_detected = len([s for s in store.scans if s["tumor_detected"]])
    avg_conf = round(sum(s["confidence"] for s in store.scans) / total_scans, 2) if total_scans else 0
    completed_scans = [s for s in store.scans if s.get("status") == "completed"]
    model_map_50 = (
        round(sum(float(s.get("confidence") or 0.0) for s in completed_scans) / len(completed_scans), 4)
        if completed_scans
        else 0
    )

    today = date.today()
    week_start = today - timedelta(days=6)

    def _parse_scan_date(raw_date: str | None) -> date | None:
        if not raw_date:
            return None
        value = str(raw_date).strip()
        try:
            return datetime.fromisoformat(value).date()
        except ValueError:
            try:
                return datetime.strptime(value[:10], "%Y-%m-%d").date()
            except ValueError:
                return None

    scans_today = 0
    weekly_uploaded = 0
    for scan in store.scans:
        scan_date = _parse_scan_date(scan.get("date"))
        if not scan_date:
            continue
        if scan_date == today:
            scans_today += 1
        if week_start <= scan_date <= today:
            weekly_uploaded += 1

    return {
        "success": True,
        "data": {
            "total_scans": total_scans,
            "tumors_detected": tumors_detected,
            "avg_confidence": avg_conf,
            "model_map_50": model_map_50,
            "active_models": 1,
            "pending_reviews": len([s for s in store.scans if s["status"] == "pending"]),
            "total_patients": len(store.patients),
            "scans_today": scans_today,
            "weekly_uploaded": weekly_uploaded,
        },
    }


@router.get("/weekly-activity")
def weekly_activity(current_user: dict = Depends(get_current_user)):
    today = date.today()
    start = today - timedelta(days=6)

    by_day: dict[date, dict[str, int]] = {}
    for i in range(7):
        day = start + timedelta(days=i)
        by_day[day] = {"scans": 0, "detections": 0}

    def _parse_scan_date(raw_date: str | None) -> date | None:
        if not raw_date:
            return None
        value = str(raw_date).strip()
        try:
            return datetime.fromisoformat(value).date()
        except ValueError:
            try:
                return datetime.strptime(value[:10], "%Y-%m-%d").date()
            except ValueError:
                return None

    for scan in store.scans:
        scan_date = _parse_scan_date(scan.get("date"))
        if not scan_date or scan_date not in by_day:
            continue
        by_day[scan_date]["scans"] += 1
        if scan.get("tumor_detected"):
            by_day[scan_date]["detections"] += 1

    data = [
        {
            "day": day.strftime("%a"),
            "date": day.isoformat(),
            "scans": counts["scans"],
            "detections": counts["detections"],
        }
        for day, counts in by_day.items()
    ]
    return {"success": True, "data": data}


@router.get("/tumor-distribution")
def tumor_distribution(current_user: dict = Depends(get_current_user)):
    type_colors = {
        "Glioma": "#3B82F6",
        "Meningioma": "#10B981",
        "Pituitary": "#F59E0B",
        "No Tumor": "#0EA5A5",
    }

    tumor_counts: dict[str, int] = {}

    # Count all scans by their tumor classification
    for scan in store.scans:
        if scan.get("status") != "completed":
            continue
        tumor_type = scan.get("tumor_type") or "No Tumor"
        tumor_counts[tumor_type] = tumor_counts.get(tumor_type, 0) + 1

    total_scans = sum(tumor_counts.values())
    if total_scans == 0:
        return {"success": True, "data": []}

    data = [
        {
            "type": tumor_type,
            "count": count,
            "percentage": round((count / total_scans) * 100, 1),
            "color": type_colors.get(tumor_type, "#8B5CF6"),
        }
        for tumor_type, count in sorted(tumor_counts.items(), key=lambda x: x[1], reverse=True)
    ]
    return {"success": True, "data": data}
