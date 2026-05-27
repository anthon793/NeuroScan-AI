from pydantic import BaseModel


class DashboardStats(BaseModel):
    total_scans: int
    tumors_detected: int
    avg_confidence: float
    active_models: int
    pending_reviews: int
    total_patients: int


class WeeklyActivityPoint(BaseModel):
    day: str
    scans: int
    detections: int


class TumorDistributionPoint(BaseModel):
    type: str
    percentage: float
    count: int
    color: str
