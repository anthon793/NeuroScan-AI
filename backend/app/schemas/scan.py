from pydantic import BaseModel


class SpatialMetadata(BaseModel):
    spacing_xyz: tuple[float, float, float] = (1.0, 1.0, 1.0)
    origin_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0)
    volume_shape: tuple[int, int, int] | None = None
    slice_index: int | None = None


class ScanRecord(BaseModel):
    id: str
    patient_id: str
    patient_name: str
    date: str
    status: str
    tumor_detected: bool
    confidence: float
    tumor_type: str | None = None
    location: str | None = None
    uploaded_by: str
    image_url: str | None = None
    annotated_image_url: str | None = None
    orientation: str | None = None
    orientation_confidence: float | None = None
    orientation_certain: bool | None = None
    orientation_method: str | None = None
    explanation_image_url: str | None = None
    explanation_mime_type: str | None = None
    explanation_summary: dict | None = None
    predicted_orientation: str | None = None
    predicted_orientation_confidence: float | None = None
    predicted_orientation_certain: bool | None = None
    predicted_orientation_method: str | None = None
    orientation_reviewed: bool | None = None
    orientation_reviewed_by: str | None = None
    orientation_reviewed_at: str | None = None
    orientation_was_corrected: bool | None = None
    spacing_xyz: tuple[float, float, float] | None = None
    origin_xyz: tuple[float, float, float] | None = None
    volume_shape: tuple[int, int, int] | None = None
    slice_index: int | None = None
    tumor_center_3d: tuple[float, float, float] | None = None
    tumor_points_3d: list[tuple[float, float, float]] | None = None


class UploadScanData(BaseModel):
    scan_id: str
    status: str
    uploaded_at: str
    orientation: str | None = None
    orientation_confidence: float | None = None
    orientation_certain: bool | None = None
    orientation_method: str | None = None
    explanation_image_url: str | None = None
    explanation_mime_type: str | None = None
    explanation_summary: dict | None = None
    predicted_orientation: str | None = None
    predicted_orientation_confidence: float | None = None
    predicted_orientation_certain: bool | None = None
    predicted_orientation_method: str | None = None
    metadata_ready: bool = False


class DetectionRequest(BaseModel):
    model_id: str | None = None
    orientation: str | None = None


class Generate3DRequest(BaseModel):
    image_id: str
    bounding_box: dict | None = None
    force: bool = False


class DetectionResult(BaseModel):
    scan_id: str
    tumor_detected: bool
    confidence: float
    tumor_type: str
    location: str
    bounding_box: dict
    processing_time: int
    model_version: str
    annotated_image_url: str
    orientation: str | None = None
    orientation_confidence: float | None = None
    orientation_certain: bool | None = None
    orientation_method: str | None = None
    explanation_image_url: str | None = None
    explanation_mime_type: str | None = None
    explanation_summary: dict | None = None
    predicted_orientation: str | None = None
    predicted_orientation_confidence: float | None = None
    predicted_orientation_certain: bool | None = None
    predicted_orientation_method: str | None = None
    orientation_reviewed: bool | None = None
    orientation_reviewed_by: str | None = None
    orientation_reviewed_at: str | None = None
    orientation_was_corrected: bool | None = None
    slice_index: int | None = None
    tumor_center_3d: tuple[float, float, float] | None = None
    tumor_points_3d: list[tuple[float, float, float]] | None = None
