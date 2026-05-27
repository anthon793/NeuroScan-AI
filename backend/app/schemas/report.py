from pydantic import BaseModel


class ReportRecord(BaseModel):
    id: str
    title: str
    type: str
    date: str
    generated_by: str
    size: str
    download_url: str


class GenerateReportRequest(BaseModel):
    type: str
    title: str
    scan_ids: list[str] = []
    training_job_id: str | None = None
    date_range: dict | None = None


class GenerateReportData(BaseModel):
    report_id: str
    status: str
    estimated_time: int


class ReportStatusData(BaseModel):
    report_id: str
    status: str
    download_url: str | None = None
