from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeoutError
from datetime import datetime, timezone
from mimetypes import guess_type
from pathlib import Path
from textwrap import wrap
from uuid import uuid4

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse, Response
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas
import logging

from app.config import settings
from app.core.dependencies import get_current_user, require_roles
from app.schemas.scan import DetectionRequest, Generate3DRequest
from app.services.coordinate_mapper import coordinate_mapper
from app.services.brain_scan_validation_service import brain_scan_validation_service
from app.services.detection_service import detection_service
from app.services.explainability_service import explainability_service
from app.services.orientation_classifier_service import orientation_classifier_service
from app.services.scan_repository import scan_repository
from app.services.segmentation_3d_service import segmentation_3d_service
from app.services.store import store
from app.services.volume_metadata_service import volume_metadata_service

router = APIRouter()

MEDIA_SCANS = Path(__file__).resolve().parents[2] / "media" / "scans"
MEDIA_SCANS.mkdir(parents=True, exist_ok=True)
MEDIA_REPORTS = Path(__file__).resolve().parents[2] / "media" / "reports"
MEDIA_REPORTS.mkdir(parents=True, exist_ok=True)


def _is_unknown_patient_name(name: str | None) -> bool:
    normalized = (name or "").strip().lower()
    return normalized in {"", "unknown", "unknown patient", "n/a", "na", "none", "null"}


def _resolve_patient_name(patient_id: str | None, fallback_name: str | None = None) -> str:
    store_name = store.get_patient_full_name((patient_id or "").strip())
    if not _is_unknown_patient_name(store_name):
        return store_name
    if not _is_unknown_patient_name(fallback_name):
        return str(fallback_name).strip()
    return "Unknown Patient"


def _format_explainability_summary(scan: dict, result: dict, orientation: str, mapped: dict) -> str:
    bbox = result.get("bounding_box") or {"x": 0, "y": 0, "width": 0, "height": 0}
    image_size = result.get("image_size") or {}
    image_width = float(image_size.get("width") or 0.0)
    image_height = float(image_size.get("height") or 0.0)
    box_width = float(bbox.get("width") or 0.0)
    box_height = float(bbox.get("height") or 0.0)
    center_x = float(bbox.get("x") or 0.0) + (box_width / 2.0)
    center_y = float(bbox.get("y") or 0.0) + (box_height / 2.0)

    width_ratio = (box_width / image_width) if image_width > 0 else 0.0
    height_ratio = (box_height / image_height) if image_height > 0 else 0.0
    area_ratio = width_ratio * height_ratio

    horizontal_position = "central"
    if image_width > 0:
        horizontal_fraction = center_x / image_width
        if horizontal_fraction < 0.4:
            horizontal_position = "left-sided"
        elif horizontal_fraction > 0.6:
            horizontal_position = "right-sided"

    vertical_position = "mid"
    if image_height > 0:
        vertical_fraction = center_y / image_height
        if vertical_fraction < 0.35:
            vertical_position = "superior"
        elif vertical_fraction > 0.65:
            vertical_position = "inferior"

    center_3d = mapped.get("tumor_center_3d") or scan.get("tumor_center_3d")
    center_3d_text = (
        f"({center_3d[0]:.1f}, {center_3d[1]:.1f}, {center_3d[2]:.1f})"
        if isinstance(center_3d, (list, tuple)) and len(center_3d) >= 3
        else "unavailable"
    )

    orientation_method = str(scan.get("orientation_method") or scan.get("predicted_orientation_method") or "unspecified")
    predicted_orientation = str(scan.get("predicted_orientation") or orientation)
    orientation_confidence = float(scan.get("orientation_confidence") or 0.0) * 100.0
    explanation_summary = result.get("explanation_summary") or scan.get("explanation_summary") or {}
    heatmap_peak = explanation_summary.get("peak_score", "N/A")
    heatmap_roi_mean = explanation_summary.get("mean_roi_score", "N/A")
    heatmap_hotspot = explanation_summary.get("hotspot_area_ratio", "N/A")
    heatmap_region = explanation_summary.get("peak_region", "N/A")

    return (
        f"- View plane: {orientation} (source: {orientation_method}, confidence: {orientation_confidence:.1f}%).\n"
        f"- ROI geometry: bbox x={float(bbox.get('x') or 0.0):.1f}, y={float(bbox.get('y') or 0.0):.1f}, "
        f"w={box_width:.1f}, h={box_height:.1f}; relative area {area_ratio * 100.0:.2f}% of the image.\n"
        f"- Spatial emphasis: {horizontal_position}, {vertical_position}, predicted plane={predicted_orientation}.\n"
        f"- 3D mapped center estimate: {center_3d_text}.\n"
        f"- Attribution summary: peak score {heatmap_peak}, ROI mean {heatmap_roi_mean}, hotspot area {heatmap_hotspot}, "
        f"peak region {heatmap_region}.\n"
        f"- Explainability note: the highlighted ROI is the strongest model-supported suspicious region."
    )


def _generate_nlp_interpretation(scan: dict, result: dict, resolved_patient_name: str, orientation: str, mapped: dict) -> str:
    try:
        if settings.gemini_api_key:
            from google import genai

            client = genai.Client(api_key=settings.gemini_api_key)
            tumor_detected = result.get("tumor_detected")
            confidence_pct = float(result.get("confidence") or 0.0) * 100.0 if float(result.get("confidence") or 0) <= 1 else float(result.get("confidence") or 0.0)
            explainability_summary = _format_explainability_summary(scan, result, orientation, mapped)
            prompt = (
                f"You are a medical AI assistant advising a radiologist and neurologist. "
                f"Based on these brain MRI findings and structured explainability evidence, write a patient-friendly explanation in plain text (around 4-6 short sentences).\n"
                f"Patient: {resolved_patient_name}\n"
                f"Detection: {'Tumor Detected' if tumor_detected else 'No tumor detected'}\n"
                f"Tumor Type: {result.get('tumor_type') or 'N/A'}\n"
                f"Reported location: {result.get('location') or 'N/A'}\n"
                f"Confidence: {confidence_pct:.1f}%\n"
                f"Explainability evidence:\n{explainability_summary}\n"
                f"Please provide:\n"
                f"1. Explain what the scan suggests in simple language a patient can understand.\n"
                f"2. Briefly describe where the highlighted area is and why the system focused there.\n"
                f"3. State the practical next step, such as specialist review or follow-up imaging.\n"
                f"4. Clearly mention that this is AI-assisted and must be confirmed by a radiologist.\n"
                f"Use short sentences, plain words, and avoid heavy medical jargon. Do not use markdown, bullets, or asterisks in the final answer."
            )
            def _run_generation() -> str:
                resp = client.models.generate_content(
                    model=settings.gemini_model,
                    contents=prompt
                )
                return str(resp.text or "").strip()

            with ThreadPoolExecutor(max_workers=1) as executor:
                future = executor.submit(_run_generation)
                try:
                    text = future.result(timeout=settings.gemini_timeout_seconds)
                except FutureTimeoutError as exc:
                    future.cancel()
                    raise TimeoutError("Gemini interpretation timed out.") from exc

            if text:
                return text
            raise RuntimeError("Gemini returned an empty interpretation.")
        else:
            raise RuntimeError("GEMINI_API_KEY not configured.")
    except Exception as e:
        logging.error(f"Gemini error: {e}")
        # Fallback: simple rules-based explanation
        tumor_detected = result.get("tumor_detected")
        confidence_pct = float(result.get("confidence") or 0.0) * 100.0 if float(result.get("confidence") or 0) <= 1 else float(result.get("confidence") or 0.0)
        tumor_type = result.get("tumor_type") or "N/A"
        location = result.get("location") or "N/A"
        if tumor_detected:
            return (
                f"The scan suggests a possible tumor was detected in your brain MRI. "
                f"Type: {tumor_type}. Location: {location}. "
                f"The system is {confidence_pct:.1f}% confident in this finding. "
                f"Highlighted areas show where the model focused its analysis. "
                f"Please consult a radiologist or neurologist for confirmation and next steps. "
                f"This is an AI-assisted interpretation and must be reviewed by a medical professional."
            )
        else:
            return (
                f"No tumor was detected in your brain MRI. "
                f"The system is {confidence_pct:.1f}% confident in this result. "
                f"Highlighted areas show where the model focused its analysis. "
                f"Please consult a radiologist for confirmation. "
                f"This is an AI-assisted interpretation and must be reviewed by a medical professional."
            )


def _enrich_detection_result(
    *,
    scan_id: str,
    result: dict,
    orientation: str,
    mapped: dict,
    resolved_patient_name: str,
) -> None:
    scan = scan_repository.get_scan(scan_id)
    if not scan or not scan.get("image_url"):
        return

    explainability_box = {
        **(result.get("bounding_box") or {"x": 0, "y": 0, "width": 0, "height": 0}),
        "image_width": (result.get("image_size") or {}).get("width") or 0,
        "image_height": (result.get("image_size") or {}).get("height") or 0,
    }
    explainability = explainability_service.generate_attribution_map(
        image_path=str(scan["image_url"]),
        bounding_box=explainability_box,
        tumor_detected=bool(result.get("tumor_detected")),
    )

    enriched_result = {
        **result,
        "explanation_summary": explainability.summary,
        "explanation_image_path": explainability.image_path,
        "explanation_mime_type": explainability.mime_type,
    }
    nlp_interpretation = _generate_nlp_interpretation(
        scan,
        enriched_result,
        resolved_patient_name,
        orientation,
        mapped,
    )

    scan_repository.update_scan(
        scan_id,
        {
            "explanation_image_url": explainability.image_path,
            "explanation_mime_type": explainability.mime_type,
            "explanation_summary": explainability.summary,
            "nlp_interpretation": nlp_interpretation,
        },
    )


@router.get("")
def list_scans(
    page: int = 1,
    page_size: int = 20,
    search: str | None = None,
    status_filter: str | None = None,
    status_value: str | None = Query(default=None, alias="status"),
    tumor_detected: bool | None = None,
    patient_id: str | None = None,
    current_user: dict = Depends(get_current_user),
):
    effective_status = status_filter or status_value
    return {
        "success": True,
        "data": scan_repository.list_scans(
            page=page,
            page_size=page_size,
            search=search,
            status=effective_status,
            tumor_detected=tumor_detected,
            patient_id=patient_id,
        ),
    }


@router.get("/{scan_id}")
def get_scan(scan_id: str, current_user: dict = Depends(get_current_user)):
    scan = scan_repository.get_scan(scan_id)
    if not scan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scan not found")
    return {"success": True, "data": scan}


@router.post("/upload", status_code=status.HTTP_201_CREATED)
async def upload_scan(
    patient_id: str = Form("P-UNKNOWN"),
    patient_name: str | None = Form(default=None),
    file: UploadFile = File(...),
    current_user: dict = Depends(require_roles("super_admin", "radiologist")),
):
    ext = Path(file.filename or "scan.bin").suffix or ".bin"
    scan_id = f"MRI-{datetime.now().strftime('%Y%m%d')}-{str(uuid4())[:6]}"
    out_path = MEDIA_SCANS / f"{scan_id}{ext}"
    content = await file.read()
    out_path.write_bytes(content)
    validation = brain_scan_validation_service.validate(str(out_path))
    if not validation.is_brain_scan:
        try:
            out_path.unlink(missing_ok=True)
        except Exception:
            pass
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=validation.reason,
        )
    normalized_patient_id = patient_id.strip() or "P-UNKNOWN"
    resolved_patient_name = _resolve_patient_name(normalized_patient_id, patient_name)
    metadata = volume_metadata_service.parse(str(out_path))

    scan = {
        "id": scan_id,
        "patient_id": normalized_patient_id,
        "patient_name": resolved_patient_name,
        "date": datetime.now().strftime("%Y-%m-%d"),
        "status": "pending",
        "tumor_detected": False,
        "confidence": 0.0,
        "tumor_type": None,
        "location": None,
        "uploaded_by": current_user["name"],
        "image_url": str(out_path),
        "annotated_image_url": None,
        "orientation": metadata["orientation"],
        "orientation_confidence": metadata["orientation_confidence"],
        "orientation_certain": metadata["orientation_certain"],
        "orientation_method": metadata.get("orientation_method"),
        "predicted_orientation": metadata["orientation"],
        "predicted_orientation_confidence": metadata["orientation_confidence"],
        "predicted_orientation_certain": metadata["orientation_certain"],
        "predicted_orientation_method": metadata.get("orientation_method"),
        "orientation_reviewed": False,
        "orientation_reviewed_by": None,
        "orientation_reviewed_at": None,
        "orientation_was_corrected": False,
        "spacing_xyz": metadata["spacing_xyz"],
        "origin_xyz": metadata["origin_xyz"],
        "volume_shape": metadata["volume_shape"],
        "slice_index": metadata["slice_index"],
        "validation_passed": True,
        "validation_reason": validation.reason,
    }
    scan_repository.create_scan(scan)

    return {
        "success": True,
        "data": {
            "scan_id": scan_id,
            "status": "pending",
            "uploaded_at": datetime.now(timezone.utc).isoformat(),
            "orientation": metadata["orientation"],
            "orientation_confidence": metadata["orientation_confidence"],
            "orientation_certain": metadata["orientation_certain"],
            "orientation_method": metadata.get("orientation_method"),
            "predicted_orientation": metadata["orientation"],
            "predicted_orientation_confidence": metadata["orientation_confidence"],
            "predicted_orientation_certain": metadata["orientation_certain"],
            "predicted_orientation_method": metadata.get("orientation_method"),
            "metadata_ready": metadata["metadata_ready"],
        },
    }


@router.post("/{scan_id}/orientation")
def confirm_orientation(
    scan_id: str,
    payload: dict,
    current_user: dict = Depends(require_roles("super_admin", "radiologist")),
):
    existing = scan_repository.get_scan(scan_id)
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scan not found")

    orientation = str(payload.get("orientation") or "").strip().lower()
    if orientation not in {"axial", "sagittal", "coronal"}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid orientation")
    updated = scan_repository.update_scan(
        scan_id,
        {
            "orientation": orientation,
            "orientation_confidence": 1.0,
            "orientation_certain": True,
            "orientation_method": "human_review",
            "orientation_reviewed": True,
            "orientation_reviewed_by": current_user["name"],
            "orientation_reviewed_at": datetime.now(timezone.utc).isoformat(),
            "orientation_was_corrected": orientation != str(existing.get("predicted_orientation") or orientation),
        },
    )
    if existing.get("image_url"):
        orientation_classifier_service.record_feedback(
            scan_id=scan_id,
            image_path=str(existing["image_url"]),
            orientation=orientation,
            reviewed_by=current_user["name"],
        )
    return {"success": True, "data": updated}


@router.get("/orientation-feedback/export")
def export_orientation_feedback(current_user: dict = Depends(require_roles("super_admin", "radiologist"))):
    return {
        "success": True,
        "data": {
            "items": orientation_classifier_service.export_feedback_dataset(),
        },
    }


@router.post("/{scan_id}/detect")
def detect(
    scan_id: str,
    payload: DetectionRequest,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(require_roles("super_admin", "radiologist")),
):
    scan = scan_repository.get_scan(scan_id)
    if not scan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scan not found")
    if not scan.get("image_url"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Scan has no file")

    if scan.get("validation_passed") is not True:
        validation = brain_scan_validation_service.validate(str(scan["image_url"]))
        if not validation.is_brain_scan:
            scan_repository.update_scan(
                scan_id,
                {
                    "status": "rejected",
                    "tumor_detected": False,
                    "confidence": 0.0,
                    "tumor_type": None,
                    "location": None,
                    "validation_passed": False,
                    "validation_reason": validation.reason,
                },
            )
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=validation.reason,
            )
        scan = scan_repository.update_scan(
            scan_id,
            {
                "validation_passed": True,
                "validation_reason": validation.reason,
            },
        ) or scan

    orientation = payload.orientation or scan.get("orientation") or "axial"
    result = detection_service.detect(scan["image_url"], include_explainability=False)
    mapped = coordinate_mapper.map_bbox_to_world(
        orientation=orientation,
        bbox=result.get("bounding_box", {"x": 0, "y": 0, "width": 0, "height": 0}),
        slice_index=scan.get("slice_index"),
        spacing_xyz=scan.get("spacing_xyz"),
        origin_xyz=scan.get("origin_xyz"),
        volume_shape=scan.get("volume_shape"),
        image_size=result.get("image_size"),
    )
    resolved_patient_name = _resolve_patient_name(
        str(scan.get("patient_id") or ""),
        str(scan.get("patient_name") or ""),
    )
    
    scan = scan_repository.update_scan(
        scan_id,
        {
            "patient_name": resolved_patient_name,
            "status": "completed",
            "tumor_detected": result["tumor_detected"],
            "confidence": result["confidence"],
            "tumor_type": result["tumor_type"],
            "location": result["location"],
            "bounding_box": result.get("bounding_box", {"x": 0, "y": 0, "width": 0, "height": 0}),
            "processing_time": result.get("processing_time", 0),
            "model_version": result.get("model_version", "best.pt"),
            "annotated_image_url": result.get("annotated_image_path") or scan["image_url"],
            "annotated_mime_type": result.get("annotated_mime_type"),
            "explanation_image_url": None,
            "explanation_mime_type": None,
            "explanation_summary": None,
            "orientation": orientation,
            "volume_shape": scan.get("volume_shape") or mapped.get("volume_shape"),
            "tumor_center_3d": mapped["tumor_center_3d"],
            "tumor_points_3d": mapped["tumor_points_3d"],
            "nlp_interpretation": None,
        },
    )
    background_tasks.add_task(
        _enrich_detection_result,
        scan_id=scan_id,
        result=result,
        orientation=orientation,
        mapped=mapped,
        resolved_patient_name=resolved_patient_name,
    )

    return {
        "success": True,
        "data": {
            "scan_id": scan_id,
            **result,
            "annotated_image_url": scan["annotated_image_url"],
            "orientation": scan.get("orientation"),
            "orientation_confidence": scan.get("orientation_confidence"),
            "orientation_certain": scan.get("orientation_certain"),
            "orientation_method": scan.get("orientation_method"),
            "predicted_orientation": scan.get("predicted_orientation"),
            "predicted_orientation_confidence": scan.get("predicted_orientation_confidence"),
            "predicted_orientation_certain": scan.get("predicted_orientation_certain"),
            "predicted_orientation_method": scan.get("predicted_orientation_method"),
            "orientation_reviewed": scan.get("orientation_reviewed"),
            "orientation_reviewed_by": scan.get("orientation_reviewed_by"),
            "orientation_reviewed_at": scan.get("orientation_reviewed_at"),
            "orientation_was_corrected": scan.get("orientation_was_corrected"),
            "nlp_interpretation": scan.get("nlp_interpretation"),
            "explanation_image_url": scan.get("explanation_image_url"),
            "explanation_mime_type": scan.get("explanation_mime_type"),
            "explanation_summary": scan.get("explanation_summary"),
            "slice_index": scan.get("slice_index"),
            "tumor_center_3d": scan.get("tumor_center_3d"),
            "tumor_points_3d": scan.get("tumor_points_3d"),
        },
    }


@router.get("/{scan_id}/result")
def result(scan_id: str, current_user: dict = Depends(get_current_user)):
    scan = scan_repository.get_scan(scan_id)
    if not scan or scan["status"] != "completed":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No result available yet")

    return {
        "success": True,
        "data": {
            "scan_id": scan["id"],
            "tumor_detected": scan["tumor_detected"],
            "confidence": scan["confidence"],
            "tumor_type": scan["tumor_type"] or "No Tumor",
            "location": scan["location"] or "N/A",
            "bounding_box": scan.get("bounding_box", {"x": 0, "y": 0, "width": 0, "height": 0}),
            "processing_time": scan.get("processing_time", 0),
            "model_version": scan.get("model_version", "best.pt"),
            "annotated_image_url": scan["annotated_image_url"],
            "orientation": scan.get("orientation"),
            "orientation_confidence": scan.get("orientation_confidence"),
            "orientation_certain": scan.get("orientation_certain"),
            "orientation_method": scan.get("orientation_method"),
            "predicted_orientation": scan.get("predicted_orientation"),
            "predicted_orientation_confidence": scan.get("predicted_orientation_confidence"),
            "predicted_orientation_certain": scan.get("predicted_orientation_certain"),
            "predicted_orientation_method": scan.get("predicted_orientation_method"),
            "orientation_reviewed": scan.get("orientation_reviewed"),
            "orientation_reviewed_by": scan.get("orientation_reviewed_by"),
            "orientation_reviewed_at": scan.get("orientation_reviewed_at"),
            "orientation_was_corrected": scan.get("orientation_was_corrected"),
            "nlp_interpretation": scan.get("nlp_interpretation"),
            "explanation_image_url": scan.get("explanation_image_url"),
            "explanation_mime_type": scan.get("explanation_mime_type"),
            "explanation_summary": scan.get("explanation_summary"),
            "slice_index": scan.get("slice_index"),
            "tumor_center_3d": scan.get("tumor_center_3d"),
            "tumor_points_3d": scan.get("tumor_points_3d"),
        },
    }


@router.get("/{scan_id}/reconstruction")
def reconstruction(scan_id: str, current_user: dict = Depends(get_current_user)):
    scan = scan_repository.get_scan(scan_id)
    if not scan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scan not found")
    if scan.get("status") != "completed":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Run detection first")

    return {
        "success": True,
        "data": {
            "scan_id": scan["id"],
            "orientation": scan.get("orientation") or "axial",
            "orientation_confidence": scan.get("orientation_confidence"),
            "orientation_certain": scan.get("orientation_certain"),
            "orientation_method": scan.get("orientation_method"),
            "predicted_orientation": scan.get("predicted_orientation"),
            "predicted_orientation_confidence": scan.get("predicted_orientation_confidence"),
            "predicted_orientation_certain": scan.get("predicted_orientation_certain"),
            "predicted_orientation_method": scan.get("predicted_orientation_method"),
            "orientation_reviewed": scan.get("orientation_reviewed"),
            "orientation_reviewed_by": scan.get("orientation_reviewed_by"),
            "orientation_reviewed_at": scan.get("orientation_reviewed_at"),
            "orientation_was_corrected": scan.get("orientation_was_corrected"),
            "spacing_xyz": scan.get("spacing_xyz") or [1, 1, 1],
            "origin_xyz": scan.get("origin_xyz") or [0, 0, 0],
            "volume_shape": scan.get("volume_shape"),
            "slice_index": scan.get("slice_index"),
            "tumor_detected": scan.get("tumor_detected", False),
            "tumor_center_3d": scan.get("tumor_center_3d"),
            "tumor_points_3d": scan.get("tumor_points_3d") or [],
            "bounding_box": scan.get("bounding_box", {"x": 0, "y": 0, "width": 0, "height": 0}),
        },
    }


@router.post("/{scan_id}/visualization-3d")
def build_3d_visualization(
    scan_id: str,
    force: bool = Query(default=False),
    current_user: dict = Depends(get_current_user),
):
    from PIL import Image
    
    scan = scan_repository.get_scan(scan_id)
    if not scan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scan not found")
    if not scan.get("image_url"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Scan has no image data")

    try:
        # Extract image dimensions
        image_path = Path(scan.get("image_url"))
        if not image_path.is_absolute():
            image_path = MEDIA_SCANS / image_path
        
        with Image.open(image_path) as img:
            img_width, img_height = img.size
        
        payload = segmentation_3d_service.run(
            scan_id=scan_id,
            bounding_box=scan.get("bounding_box"),
            tumor_detected=bool(scan.get("tumor_detected")),
            img_width=img_width,
            img_height=img_height,
            force=force,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="3D visualization generation failed") from exc

    return {
        "success": True,
        "data": payload,
    }


@router.post("/generate-3d")
def generate_3d_from_jpg(
    request: Generate3DRequest,
    current_user: dict = Depends(get_current_user),
):
    from PIL import Image
    
    scan = scan_repository.get_scan(request.image_id)
    if not scan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scan not found")
    if not scan.get("image_url"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Scan has no image data")

    try:
        # Extract image dimensions
        image_path = Path(scan.get("image_url"))
        if not image_path.is_absolute():
            image_path = MEDIA_SCANS / image_path
        
        with Image.open(image_path) as img:
            img_width, img_height = img.size
        
        payload = segmentation_3d_service.run(
            scan_id=request.image_id,
            bounding_box=request.bounding_box or scan.get("bounding_box"),
            tumor_detected=bool(scan.get("tumor_detected")),
            img_width=img_width,
            img_height=img_height,
            force=request.force,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="3D visualization generation failed") from exc

    return {
        "success": True,
        "data": payload,
    }


@router.get("/{scan_id}/annotated")
def annotated(scan_id: str, current_user: dict = Depends(get_current_user)):
    scan = scan_repository.get_scan(scan_id)
    if not scan or not scan.get("annotated_image_url"):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Annotated image not found")

    path = Path(scan["annotated_image_url"])
    if not path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")
    media_type = scan.get("annotated_mime_type") or guess_type(str(path))[0] or "application/octet-stream"
    return FileResponse(path, media_type=media_type, filename=path.name)


@router.get("/{scan_id}/explanation-image")
def explanation_image(scan_id: str, current_user: dict = Depends(get_current_user)):
    scan = scan_repository.get_scan(scan_id)
    if not scan or not scan.get("explanation_image_url"):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Explanation image not found")

    path = Path(scan["explanation_image_url"])
    if not path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")
    media_type = scan.get("explanation_mime_type") or guess_type(str(path))[0] or "application/octet-stream"
    return FileResponse(path, media_type=media_type, filename=path.name)


@router.get("/{scan_id}/review-pdf")
def review_pdf(scan_id: str, current_user: dict = Depends(get_current_user)):
    scan = scan_repository.get_scan(scan_id)
    if not scan or scan["status"] != "completed":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Completed scan not found")

    resolved_patient_name = _resolve_patient_name(
        str(scan.get("patient_id") or ""),
        str(scan.get("patient_name") or ""),
    )
    if resolved_patient_name != str(scan.get("patient_name") or "").strip():
        scan = scan_repository.update_scan(scan_id, {"patient_name": resolved_patient_name}) or scan

    report_path = MEDIA_REPORTS / f"{scan_id}_xai_review.pdf"
    c = canvas.Canvas(str(report_path), pagesize=A4)
    width, height = A4

    blue = colors.HexColor("#1E5AA8")
    blue_dark = colors.HexColor("#164783")
    text_main = colors.HexColor("#2D2D2D")
    text_muted = colors.HexColor("#666666")
    line_light = colors.HexColor("#D3D8D3")

    confidence = float(scan.get("confidence") or 0.0)
    confidence_pct = max(0.0, min(confidence * 100.0, 100.0))
    tumor_detected = bool(scan.get("tumor_detected"))
    model_version = str(scan.get("model_version") or "best.pt")
    bbox = scan.get("bounding_box") or {"x": 0, "y": 0, "width": 0, "height": 0}
    area_proxy = float(bbox.get("width", 0)) * float(bbox.get("height", 0))
    explanation_summary = scan.get("explanation_summary") or {}

    c.setTitle(f"{scan_id} XAI Review")

    # Page 1: themed summary page matching requested style.
    c.setFillColor(text_muted)
    c.setFont("Helvetica-Bold", 13)
    c.drawCentredString(width / 2, height - 52, "NEUROSCAN MEDICAL INTELLIGENCE 2026")

    c.setFillColor(blue)
    c.setFont("Helvetica-Bold", 38)
    c.drawCentredString(width / 2, height - 94, "NeuroScan MRI Review")

    c.setFillColor(text_main)
    c.setFont("Helvetica-Oblique", 14)
    c.drawCentredString(
        width / 2,
        height - 130,
        "An Integrated AI Platform for Brain Tumor Detection, Review and Clinical Support",
    )

    c.setStrokeColor(blue)
    c.setLineWidth(1.1)
    c.line(56, height - 152, width - 56, height - 152)

    c.setFillColor(text_muted)
    c.setFont("Helvetica", 11)
    c.drawCentredString(
        width / 2,
        height - 170,
        f"Scan ID {scan_id} | {datetime.now().strftime('%Y-%m-%d')} | Template V4 Blue",
    )

    c.setFillColor(blue)
    c.setFont("Helvetica-Bold", 17)
    c.drawString(56, height - 258, "1. Executive Summary")
    c.setStrokeColor(blue)
    c.setLineWidth(0.8)
    c.line(56, height - 266, width - 56, height - 266)

    summary = (
        f"NeuroScan AI reviewed this MRI for patient {resolved_patient_name}. "
        f"It {'found a suspicious area' if tumor_detected else 'did not find a clear tumor pattern'} "
        f"with {confidence_pct:.1f}% confidence. The report below shows the main image findings, the "
        "highlighted area that influenced the model most, and a plain-language explanation for the patient and care team."
    )
    c.setFillColor(text_main)
    c.setFont("Helvetica", 11)
    y = height - 288
    for line in wrap(summary, width=100):
        c.drawString(56, y, line)
        y -= 15

    # Attribute table
    table_x = 56
    table_w = width - 112
    header_h = 24
    row_h = 31
    table_top = height - 418

    rows: list[tuple[str, str]] = [
        ("Product Name", "NeuroScan AI"),
        ("Patient", resolved_patient_name),
        ("Detection Result", "Tumor Detected" if tumor_detected else "No Tumor"),
        ("Predicted Type", str(scan.get("tumor_type") or "No Tumor")),
        ("Confidence", f"{confidence_pct:.2f}%"),
        ("Localization ROI", f"x:{bbox.get('x', 0)} y:{bbox.get('y', 0)} w:{bbox.get('width', 0)} h:{bbox.get('height', 0)}"),
        ("ROI Area Proxy", f"{area_proxy:.2f}"),
        ("Attribution Method", str(explanation_summary.get("method") or "N/A")),
        ("Heatmap Peak Region", str(explanation_summary.get("peak_region") or "N/A")),
        ("Model Version", model_version),
        ("Processing Time", f"{scan.get('processing_time', 0)} ms"),
    ]

    c.setFillColor(blue_dark)
    c.rect(table_x, table_top - header_h, table_w, header_h, fill=1, stroke=0)
    c.setFillColor(colors.white)
    c.setFont("Helvetica-Bold", 11)
    c.drawString(table_x + 8, table_top - 16, "Attribute")
    c.drawString(table_x + 175, table_top - 16, "Detail")

    c.setStrokeColor(line_light)
    c.setLineWidth(0.7)
    for idx, (label, value) in enumerate(rows):
        row_top = table_top - header_h - (idx * row_h)
        c.setFillColor(colors.white)
        c.rect(table_x, row_top - row_h, table_w, row_h, fill=1, stroke=0)

        c.setFillColor(text_main)
        c.setFont("Helvetica", 10.5)
        c.drawString(table_x + 8, row_top - 19, label)

        c.setFont("Helvetica", 10)
        wrapped = wrap(value, width=62)
        text_y = row_top - 19
        for wline in wrapped[:2]:
            c.drawString(table_x + 175, text_y, wline)
            text_y -= 12

        c.line(table_x, row_top - row_h, table_x + table_w, row_top - row_h)

    c.line(table_x + 165, table_top - header_h - (len(rows) * row_h), table_x + 165, table_top)

    c.setFillColor(text_muted)
    c.setFont("Helvetica", 8)
    c.drawString(56, 30, "NeuroScan AI | Clinical Support Document | Template V4 Blue")
    c.drawRightString(width - 56, 30, "Page 1")

    # Page 2: NLP Interpretation
    c.showPage()
    c.setFillColor(text_muted)
    c.setFont("Helvetica-Bold", 12)
    c.drawCentredString(width / 2, height - 46, "NEUROSCAN MEDICAL INTELLIGENCE 2026")

    c.setFillColor(blue)
    c.setFont("Helvetica-Bold", 26)
    c.drawCentredString(width / 2, height - 82, "2. Patient-Friendly Impression")

    c.setStrokeColor(blue)
    c.setLineWidth(1)
    c.line(56, height - 104, width - 56, height - 104)

    nlp_text = scan.get("nlp_interpretation")
    if not nlp_text:
        nlp_text = "A plain-language interpretation was not generated during the detection phase."

    nlp_text = nlp_text.replace('•', '-').replace('—', '-').replace('“', '"').replace('”', '"').replace('’', "'")
    nlp_text = nlp_text.replace('**', '').replace('*', '')
    nlp_text = nlp_text.encode('ascii', 'ignore').decode('ascii')

    c.setFillColor(text_main)
    c.setFont("Helvetica", 11)
    text_y = height - 140
    for paragraph in nlp_text.split('\n'):
        if not paragraph.strip():
            text_y -= 10
            continue
        for wline in wrap(paragraph, width=95):
            c.drawString(56, text_y, wline)
            text_y -= 16

    c.setFillColor(text_muted)
    c.setFont("Helvetica", 8)
    c.drawString(56, 30, "NeuroScan AI | Patient-Friendly Summary | Template V4 Blue")
    c.drawRightString(width - 56, 30, "Page 2")

    # Page 3: evidence page
    c.showPage()
    c.setFillColor(text_muted)
    c.setFont("Helvetica-Bold", 12)
    c.drawCentredString(width / 2, height - 46, "NEUROSCAN MEDICAL INTELLIGENCE 2026")

    c.setFillColor(blue)
    c.setFont("Helvetica-Bold", 26)
    c.drawCentredString(width / 2, height - 82, "3. Visual Evidence and Attribution")

    c.setStrokeColor(blue)
    c.setLineWidth(1)
    c.line(56, height - 104, width - 56, height - 104)

    c.setFillColor(text_muted)
    c.setFont("Helvetica", 10)
    c.drawCentredString(width / 2, height - 118, "Annotated MRI and attribution heatmap of the strongest model-supported region")

    frame_y = 160
    frame_h = height - 330
    gap = 14
    frame_w = (width - 112 - gap) / 2
    left_x = 56
    right_x = left_x + frame_w + gap

    for frame_x in (left_x, right_x):
        c.setFillColor(colors.white)
        c.rect(frame_x, frame_y, frame_w, frame_h, fill=1, stroke=0)
        c.setStrokeColor(line_light)
        c.rect(frame_x, frame_y, frame_w, frame_h, fill=0, stroke=1)

    c.setFillColor(blue_dark)
    c.setFont("Helvetica-Bold", 11)
    c.drawString(left_x + 10, frame_y + frame_h + 10, "Annotated MRI")
    c.drawString(right_x + 10, frame_y + frame_h + 10, "Attribution Heatmap")

    annotated_path = Path(scan.get("annotated_image_url") or "")
    if annotated_path.exists():
        try:
            img_reader = ImageReader(str(annotated_path))
            iw, ih = img_reader.getSize()
            max_w, max_h = frame_w - 24, frame_h - 24
            scale = min(max_w / iw, max_h / ih)
            draw_w, draw_h = iw * scale, ih * scale
            origin_x = left_x + (frame_w - draw_w) / 2
            origin_y = frame_y + (frame_h - draw_h) / 2
            c.drawImage(
                img_reader,
                origin_x,
                origin_y,
                width=draw_w,
                height=draw_h,
                preserveAspectRatio=True,
                mask="auto",
            )
        except Exception:
            c.setFillColor(text_muted)
            c.setFont("Helvetica", 11)
            c.drawCentredString(left_x + (frame_w / 2), frame_y + (frame_h / 2), "Annotated image preview unavailable")
    else:
        c.setFillColor(text_muted)
        c.setFont("Helvetica", 11)
        c.drawCentredString(left_x + (frame_w / 2), frame_y + (frame_h / 2), "Annotated image not found")

    explanation_path = Path(scan.get("explanation_image_url") or "")
    if explanation_path.exists():
        try:
            img_reader = ImageReader(str(explanation_path))
            iw, ih = img_reader.getSize()
            max_w, max_h = frame_w - 24, frame_h - 24
            scale = min(max_w / iw, max_h / ih)
            draw_w, draw_h = iw * scale, ih * scale
            origin_x = right_x + (frame_w - draw_w) / 2
            origin_y = frame_y + (frame_h - draw_h) / 2
            c.drawImage(
                img_reader,
                origin_x,
                origin_y,
                width=draw_w,
                height=draw_h,
                preserveAspectRatio=True,
                mask="auto",
            )
        except Exception:
            c.setFillColor(text_muted)
            c.setFont("Helvetica", 11)
            c.drawCentredString(right_x + (frame_w / 2), frame_y + (frame_h / 2), "Attribution heatmap unavailable")
    else:
        c.setFillColor(text_muted)
        c.setFont("Helvetica", 11)
        c.drawCentredString(right_x + (frame_w / 2), frame_y + (frame_h / 2), "Attribution heatmap not found")

    stats_y = 120
    c.setFillColor(text_main)
    c.setFont("Helvetica", 10)
    stats_text = (
        f"Heatmap peak: {explanation_summary.get('peak_score', 'N/A')} | "
        f"ROI mean: {explanation_summary.get('mean_roi_score', 'N/A')} | "
        f"Hotspot area: {explanation_summary.get('hotspot_area_ratio', 'N/A')} | "
        f"Peak region: {explanation_summary.get('peak_region', 'N/A')}"
    )
    c.drawString(56, stats_y, stats_text[:110])

    c.setFillColor(text_muted)
    c.setFont("Helvetica", 8)
    c.drawString(56, 30, "NeuroScan AI | Evidence View with Attribution | Template V4 Blue")
    c.drawRightString(width - 56, 30, "Page 3")

    c.save()

    pdf_bytes = report_path.read_bytes()
    dynamic_filename = f"{scan_id}_xai_review_{datetime.now().strftime('%Y%m%d%H%M%S')}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma": "no-cache",
            "Expires": "0",
            "Content-Disposition": f"inline; filename={dynamic_filename}",
        },
    )


@router.delete("/{scan_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_scan(scan_id: str, current_user: dict = Depends(require_roles("super_admin"))):
    deleted = scan_repository.delete_scan(scan_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scan not found")
    return None
