from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import PlainTextResponse

from app.core.dependencies import require_roles
from app.schemas.patient import AddNoteRequest, CreatePatientRequest, UpdatePatientRequest
from app.services.store import store

router = APIRouter()


@router.get("")
def list_patients(
    page: int = 1,
    page_size: int = 20,
    search: str | None = None,
    status_filter: str | None = None,
    status_value: str | None = Query(default=None, alias="status"),
    current_user: dict = Depends(require_roles("super_admin", "radiologist")),
):
    items = store.patients
    if search:
        q = search.lower()
        items = [
            p for p in items if q in f"{p['first_name']} {p['last_name']}".lower() or q in p["id"].lower() or q in p["file_no"].lower()
        ]
    effective_status = status_filter or status_value
    if effective_status:
        items = [p for p in items if p["status"] == effective_status]

    return {"success": True, "data": store.paginate(items, page, page_size)}


@router.get("/{patient_id}")
def get_patient(patient_id: str, current_user: dict = Depends(require_roles("super_admin", "radiologist"))):
    patient = next((p for p in store.patients if p["id"] == patient_id), None)
    if not patient:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient not found")
    return {"success": True, "data": patient}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_patient(payload: CreatePatientRequest, current_user: dict = Depends(require_roles("super_admin"))):
    patient = payload.model_dump()
    patient.update(
        {
            "id": f"P-{len(store.patients) + 10482}",
            "file_no": f"NRO-{datetime.now().year}-{(len(store.patients) + 1):04d}",
            "age": 30,
            "bmi": 24.0,
            "registration_date": datetime.now().strftime("%Y-%m-%d"),
            "last_visit": datetime.now().strftime("%Y-%m-%d"),
            "status": "active",
            "mri_scans": 0,
            "diagnosis": "Pending",
            "notes": "New patient record",
        }
    )
    store.patients.insert(0, patient)
    return {"success": True, "data": patient}


@router.put("/{patient_id}")
def update_patient(patient_id: str, payload: UpdatePatientRequest, current_user: dict = Depends(require_roles("super_admin"))):
    patient = next((p for p in store.patients if p["id"] == patient_id), None)
    if not patient:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient not found")

    patient.update(payload.model_dump(exclude_unset=True))
    return {"success": True, "data": patient}


@router.delete("/{patient_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_patient(patient_id: str, current_user: dict = Depends(require_roles("super_admin"))):
    idx = next((i for i, p in enumerate(store.patients) if p["id"] == patient_id), None)
    if idx is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient not found")
    store.patients.pop(idx)
    return None


@router.get("/{patient_id}/scans")
def patient_scans(patient_id: str, current_user: dict = Depends(require_roles("super_admin"))):
    items = [s for s in store.scans if s["patient_id"] == patient_id]
    return {"success": True, "data": items}


@router.get("/{patient_id}/notes")
def patient_notes(patient_id: str, current_user: dict = Depends(require_roles("super_admin"))):
    items = [n for n in store.clinical_notes if n["patient_id"] == patient_id]
    return {"success": True, "data": items}


@router.post("/{patient_id}/notes", status_code=status.HTTP_201_CREATED)
def add_note(patient_id: str, payload: AddNoteRequest, current_user: dict = Depends(require_roles("super_admin"))):
    note = {
        "id": f"note-{len(store.clinical_notes) + 1:03d}",
        "patient_id": patient_id,
        "content": payload.content,
        "created_by": current_user["name"],
        "created_at": datetime.now().isoformat(),
    }
    store.clinical_notes.insert(0, note)
    return {"success": True, "data": note}


@router.get("/{patient_id}/export")
def export_patient(patient_id: str, format: str = "pdf", current_user: dict = Depends(require_roles("super_admin"))):
    patient = next((p for p in store.patients if p["id"] == patient_id), None)
    if not patient:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient not found")

    payload = f"Patient Export ({format.upper()}): {patient['first_name']} {patient['last_name']}"
    media_type = "application/pdf" if format == "pdf" else "text/csv"
    return PlainTextResponse(payload, media_type=media_type)
