from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from threading import RLock
from typing import Any

from app.services.store import store


class ScanRepository:
    def __init__(self) -> None:
        self._lock = RLock()
        self._db_path = Path(__file__).resolve().parents[2] / "data" / "neuroscan.db"
        self._db_path.parent.mkdir(parents=True, exist_ok=True)
        self._initialize()
        self._seed_if_needed()
        self.sync_store()

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self._db_path)
        connection.row_factory = sqlite3.Row
        return connection

    def _initialize(self) -> None:
        with self._lock, self._connect() as connection:
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS scans (
                    id TEXT PRIMARY KEY,
                    patient_id TEXT NOT NULL,
                    patient_name TEXT NOT NULL,
                    date TEXT NOT NULL,
                    status TEXT NOT NULL,
                    tumor_detected INTEGER NOT NULL,
                    confidence REAL NOT NULL,
                    tumor_type TEXT,
                    location TEXT,
                    uploaded_by TEXT NOT NULL,
                    image_url TEXT,
                    annotated_image_url TEXT,
                    annotated_mime_type TEXT,
                    bounding_box TEXT,
                    processing_time INTEGER,
                    model_version TEXT,
                    orientation TEXT,
                    orientation_confidence REAL,
                    orientation_certain INTEGER,
                    orientation_method TEXT,
                    explanation_image_url TEXT,
                    explanation_mime_type TEXT,
                    explanation_summary TEXT,
                    predicted_orientation TEXT,
                    predicted_orientation_confidence REAL,
                    predicted_orientation_certain INTEGER,
                    predicted_orientation_method TEXT,
                    orientation_reviewed INTEGER,
                    orientation_reviewed_by TEXT,
                    orientation_reviewed_at TEXT,
                    orientation_was_corrected INTEGER,
                    spacing_xyz TEXT,
                    origin_xyz TEXT,
                    volume_shape TEXT,
                    slice_index INTEGER,
                    tumor_center_3d TEXT,
                    tumor_points_3d TEXT,
                    validation_passed INTEGER,
                    validation_reason TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            columns = {row["name"] for row in connection.execute("PRAGMA table_info(scans)").fetchall()}
            optional_columns = [
                ("orientation", "TEXT"),
                ("orientation_confidence", "REAL"),
                ("orientation_certain", "INTEGER"),
                ("orientation_method", "TEXT"),
                ("explanation_image_url", "TEXT"),
                ("explanation_mime_type", "TEXT"),
                ("explanation_summary", "TEXT"),
                ("predicted_orientation", "TEXT"),
                ("predicted_orientation_confidence", "REAL"),
                ("predicted_orientation_certain", "INTEGER"),
                ("predicted_orientation_method", "TEXT"),
                ("orientation_reviewed", "INTEGER"),
                ("orientation_reviewed_by", "TEXT"),
                ("orientation_reviewed_at", "TEXT"),
                ("orientation_was_corrected", "INTEGER"),
                ("spacing_xyz", "TEXT"),
                ("origin_xyz", "TEXT"),
                ("volume_shape", "TEXT"),
                ("slice_index", "INTEGER"),
                ("tumor_center_3d", "TEXT"),
                ("tumor_points_3d", "TEXT"),
                ("nlp_interpretation", "TEXT"),
                ("validation_passed", "INTEGER"),
                ("validation_reason", "TEXT"),
            ]
            for column_name, column_type in optional_columns:
                if column_name not in columns:
                    connection.execute(f"ALTER TABLE scans ADD COLUMN {column_name} {column_type}")
            connection.commit()

    def _seed_if_needed(self) -> None:
        with self._lock, self._connect() as connection:
            count = connection.execute("SELECT COUNT(*) AS count FROM scans").fetchone()["count"]
            if count:
                return

            now = datetime.now(timezone.utc).isoformat()
            for scan in store.scans:
                record = self._normalize_for_storage(scan, now, now)
                connection.execute(
                    """
                    INSERT INTO scans (
                        id, patient_id, patient_name, date, status, tumor_detected, confidence,
                        tumor_type, location, uploaded_by, image_url, annotated_image_url,
                        annotated_mime_type, bounding_box, processing_time, model_version,
                        orientation, orientation_confidence, orientation_certain, orientation_method,
                        explanation_image_url, explanation_mime_type, explanation_summary,
                        predicted_orientation, predicted_orientation_confidence, predicted_orientation_certain, predicted_orientation_method,
                        orientation_reviewed, orientation_reviewed_by, orientation_reviewed_at, orientation_was_corrected,
                        spacing_xyz,
                        origin_xyz, volume_shape, slice_index, tumor_center_3d, tumor_points_3d,
                        nlp_interpretation,
                        validation_passed, validation_reason,
                        created_at, updated_at
                    ) VALUES (
                        :id, :patient_id, :patient_name, :date, :status, :tumor_detected, :confidence,
                        :tumor_type, :location, :uploaded_by, :image_url, :annotated_image_url,
                        :annotated_mime_type, :bounding_box, :processing_time, :model_version,
                        :orientation, :orientation_confidence, :orientation_certain, :orientation_method,
                        :explanation_image_url, :explanation_mime_type, :explanation_summary,
                        :predicted_orientation, :predicted_orientation_confidence, :predicted_orientation_certain, :predicted_orientation_method,
                        :orientation_reviewed, :orientation_reviewed_by, :orientation_reviewed_at, :orientation_was_corrected,
                        :spacing_xyz,
                        :origin_xyz, :volume_shape, :slice_index, :tumor_center_3d, :tumor_points_3d,
                        :nlp_interpretation,
                        :validation_passed, :validation_reason,
                        :created_at, :updated_at
                    )
                    """,
                    record,
                )
            connection.commit()

    @staticmethod
    def _normalize_confidence(value: Any) -> float:
        confidence = float(value or 0.0)
        return confidence / 100 if confidence > 1 else confidence

    @staticmethod
    def _normalize_for_storage(
        scan: dict[str, Any],
        created_at: str | None = None,
        updated_at: str | None = None,
    ) -> dict[str, Any]:
        confidence = ScanRepository._normalize_confidence(scan.get("confidence"))
        bbox = scan.get("bounding_box") or scan.get("boundingBox") or {"x": 0, "y": 0, "width": 0, "height": 0}
        if isinstance(bbox, str):
            try:
                bbox = json.loads(bbox)
            except json.JSONDecodeError:
                bbox = {"x": 0, "y": 0, "width": 0, "height": 0}

        now = datetime.now(timezone.utc).isoformat()
        spacing_xyz = scan.get("spacing_xyz") or scan.get("spacingXyz") or [1.0, 1.0, 1.0]
        origin_xyz = scan.get("origin_xyz") or scan.get("originXyz") or [0.0, 0.0, 0.0]
        volume_shape = scan.get("volume_shape") or scan.get("volumeShape")
        tumor_center_3d = scan.get("tumor_center_3d") or scan.get("tumorCenter3d")
        tumor_points_3d = scan.get("tumor_points_3d") or scan.get("tumorPoints3d")
        return {
            "id": scan["id"],
            "patient_id": scan.get("patient_id", "P-UNKNOWN"),
            "patient_name": scan.get("patient_name", "Unknown Patient"),
            "date": scan.get("date") or now[:10],
            "status": scan.get("status", "pending"),
            "tumor_detected": 1 if scan.get("tumor_detected") else 0,
            "confidence": confidence,
            "tumor_type": scan.get("tumor_type"),
            "location": scan.get("location"),
            "uploaded_by": scan.get("uploaded_by", "System"),
            "image_url": scan.get("image_url"),
            "annotated_image_url": scan.get("annotated_image_url"),
            "annotated_mime_type": scan.get("annotated_mime_type"),
            "bounding_box": json.dumps(bbox),
            "processing_time": scan.get("processing_time"),
            "model_version": scan.get("model_version"),
            "orientation": scan.get("orientation"),
            "orientation_confidence": scan.get("orientation_confidence"),
            "orientation_certain": 1 if scan.get("orientation_certain") else 0,
            "orientation_method": scan.get("orientation_method"),
            "explanation_image_url": scan.get("explanation_image_url"),
            "explanation_mime_type": scan.get("explanation_mime_type"),
            "explanation_summary": json.dumps(scan.get("explanation_summary")) if scan.get("explanation_summary") is not None else None,
            "predicted_orientation": scan.get("predicted_orientation"),
            "predicted_orientation_confidence": scan.get("predicted_orientation_confidence"),
            "predicted_orientation_certain": 1 if scan.get("predicted_orientation_certain") else 0,
            "predicted_orientation_method": scan.get("predicted_orientation_method"),
            "orientation_reviewed": 1 if scan.get("orientation_reviewed") else 0,
            "orientation_reviewed_by": scan.get("orientation_reviewed_by"),
            "orientation_reviewed_at": scan.get("orientation_reviewed_at"),
            "orientation_was_corrected": 1 if scan.get("orientation_was_corrected") else 0,
            "spacing_xyz": json.dumps(spacing_xyz),
            "origin_xyz": json.dumps(origin_xyz),
            "volume_shape": json.dumps(volume_shape) if volume_shape is not None else None,
            "slice_index": scan.get("slice_index"),
            "tumor_center_3d": json.dumps(tumor_center_3d) if tumor_center_3d is not None else None,
            "tumor_points_3d": json.dumps(tumor_points_3d) if tumor_points_3d is not None else None,
            "nlp_interpretation": scan.get("nlp_interpretation"),
            "validation_passed": 1 if scan.get("validation_passed") else 0,
            "validation_reason": scan.get("validation_reason"),
            "created_at": created_at or scan.get("created_at") or now,
            "updated_at": updated_at or scan.get("updated_at") or now,
        }

    @staticmethod
    def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "patient_id": row["patient_id"],
            "patient_name": row["patient_name"],
            "date": row["date"],
            "status": row["status"],
            "tumor_detected": bool(row["tumor_detected"]),
            "confidence": float(row["confidence"] or 0.0),
            "tumor_type": row["tumor_type"],
            "location": row["location"],
            "uploaded_by": row["uploaded_by"],
            "image_url": row["image_url"],
            "annotated_image_url": row["annotated_image_url"],
            "annotated_mime_type": row["annotated_mime_type"],
            "bounding_box": json.loads(row["bounding_box"] or "{}") if row["bounding_box"] else {"x": 0, "y": 0, "width": 0, "height": 0},
            "processing_time": row["processing_time"] or 0,
            "model_version": row["model_version"] or "best.pt",
            "orientation": row["orientation"],
            "orientation_confidence": float(row["orientation_confidence"]) if row["orientation_confidence"] is not None else None,
            "orientation_certain": bool(row["orientation_certain"]) if row["orientation_certain"] is not None else None,
            "orientation_method": row["orientation_method"] if "orientation_method" in row.keys() else None,
            "explanation_image_url": row["explanation_image_url"] if "explanation_image_url" in row.keys() else None,
            "explanation_mime_type": row["explanation_mime_type"] if "explanation_mime_type" in row.keys() else None,
            "explanation_summary": json.loads(row["explanation_summary"]) if "explanation_summary" in row.keys() and row["explanation_summary"] else None,
            "predicted_orientation": row["predicted_orientation"] if "predicted_orientation" in row.keys() else None,
            "predicted_orientation_confidence": float(row["predicted_orientation_confidence"]) if "predicted_orientation_confidence" in row.keys() and row["predicted_orientation_confidence"] is not None else None,
            "predicted_orientation_certain": bool(row["predicted_orientation_certain"]) if "predicted_orientation_certain" in row.keys() and row["predicted_orientation_certain"] is not None else None,
            "predicted_orientation_method": row["predicted_orientation_method"] if "predicted_orientation_method" in row.keys() else None,
            "orientation_reviewed": bool(row["orientation_reviewed"]) if "orientation_reviewed" in row.keys() and row["orientation_reviewed"] is not None else None,
            "orientation_reviewed_by": row["orientation_reviewed_by"] if "orientation_reviewed_by" in row.keys() else None,
            "orientation_reviewed_at": row["orientation_reviewed_at"] if "orientation_reviewed_at" in row.keys() else None,
            "orientation_was_corrected": bool(row["orientation_was_corrected"]) if "orientation_was_corrected" in row.keys() and row["orientation_was_corrected"] is not None else None,
            "spacing_xyz": json.loads(row["spacing_xyz"]) if row["spacing_xyz"] else [1.0, 1.0, 1.0],
            "origin_xyz": json.loads(row["origin_xyz"]) if row["origin_xyz"] else [0.0, 0.0, 0.0],
            "volume_shape": json.loads(row["volume_shape"]) if row["volume_shape"] else None,
            "slice_index": row["slice_index"],
            "tumor_center_3d": json.loads(row["tumor_center_3d"]) if row["tumor_center_3d"] else None,
            "tumor_points_3d": json.loads(row["tumor_points_3d"]) if row["tumor_points_3d"] else None,
            "nlp_interpretation": row["nlp_interpretation"] if "nlp_interpretation" in row.keys() else None,
            "validation_passed": bool(row["validation_passed"]) if "validation_passed" in row.keys() and row["validation_passed"] is not None else None,
            "validation_reason": row["validation_reason"] if "validation_reason" in row.keys() else None,
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def sync_store(self) -> None:
        store.scans[:] = self.list_all()

    def list_all(self) -> list[dict[str, Any]]:
        with self._lock, self._connect() as connection:
            rows = connection.execute("SELECT * FROM scans ORDER BY datetime(updated_at) DESC, datetime(created_at) DESC").fetchall()
            return [self._row_to_dict(row) for row in rows]

    def list_scans(
        self,
        page: int = 1,
        page_size: int = 20,
        search: str | None = None,
        status: str | None = None,
        tumor_detected: bool | None = None,
        patient_id: str | None = None,
    ) -> dict[str, Any]:
        scans = self.list_all()
        if search:
            query = search.lower()
            scans = [scan for scan in scans if query in scan["id"].lower() or query in scan["patient_name"].lower()]
        if status:
            scans = [scan for scan in scans if scan["status"] == status]
        if tumor_detected is not None:
            scans = [scan for scan in scans if scan["tumor_detected"] == tumor_detected]
        if patient_id:
            scans = [scan for scan in scans if scan["patient_id"] == patient_id]

        total = len(scans)
        start = max(0, (page - 1) * page_size)
        end = start + page_size
        page_items = scans[start:end]
        total_pages = max(1, (total + page_size - 1) // page_size)

        return {
            "items": page_items,
            "total": total,
            "page": page,
            "pageSize": page_size,
            "totalPages": total_pages,
        }

    def get_scan(self, scan_id: str) -> dict[str, Any] | None:
        with self._lock, self._connect() as connection:
            row = connection.execute("SELECT * FROM scans WHERE id = ?", (scan_id,)).fetchone()
            return self._row_to_dict(row) if row else None

    def create_scan(self, scan: dict[str, Any]) -> dict[str, Any]:
        now = datetime.now(timezone.utc).isoformat()
        record = self._normalize_for_storage(scan, now, now)
        with self._lock, self._connect() as connection:
            connection.execute(
                """
                INSERT INTO scans (
                    id, patient_id, patient_name, date, status, tumor_detected, confidence,
                    tumor_type, location, uploaded_by, image_url, annotated_image_url,
                    annotated_mime_type, bounding_box, processing_time, model_version,
                    orientation, orientation_confidence, orientation_certain, orientation_method,
                    explanation_image_url, explanation_mime_type, explanation_summary,
                    predicted_orientation, predicted_orientation_confidence, predicted_orientation_certain, predicted_orientation_method,
                    orientation_reviewed, orientation_reviewed_by, orientation_reviewed_at, orientation_was_corrected,
                    spacing_xyz,
                    origin_xyz, volume_shape, slice_index, tumor_center_3d, tumor_points_3d,
                    nlp_interpretation,
                    validation_passed, validation_reason,
                    created_at, updated_at
                ) VALUES (
                    :id, :patient_id, :patient_name, :date, :status, :tumor_detected, :confidence,
                    :tumor_type, :location, :uploaded_by, :image_url, :annotated_image_url,
                    :annotated_mime_type, :bounding_box, :processing_time, :model_version,
                    :orientation, :orientation_confidence, :orientation_certain, :orientation_method,
                    :explanation_image_url, :explanation_mime_type, :explanation_summary,
                    :predicted_orientation, :predicted_orientation_confidence, :predicted_orientation_certain, :predicted_orientation_method,
                    :orientation_reviewed, :orientation_reviewed_by, :orientation_reviewed_at, :orientation_was_corrected,
                    :spacing_xyz,
                    :origin_xyz, :volume_shape, :slice_index, :tumor_center_3d, :tumor_points_3d,
                    :nlp_interpretation,
                    :validation_passed, :validation_reason,
                    :created_at, :updated_at
                )
                """,
                record,
            )
            connection.commit()
        self.sync_store()
        return self.get_scan(record["id"]) or {}

    def update_scan(self, scan_id: str, updates: dict[str, Any]) -> dict[str, Any] | None:
        existing = self.get_scan(scan_id)
        if not existing:
            return None

        merged = {**existing, **updates, "id": scan_id}
        record = self._normalize_for_storage(merged, existing.get("created_at"), datetime.now(timezone.utc).isoformat())
        with self._lock, self._connect() as connection:
            connection.execute(
                """
                UPDATE scans SET
                    patient_id = :patient_id,
                    patient_name = :patient_name,
                    date = :date,
                    status = :status,
                    tumor_detected = :tumor_detected,
                    confidence = :confidence,
                    tumor_type = :tumor_type,
                    location = :location,
                    uploaded_by = :uploaded_by,
                    image_url = :image_url,
                    annotated_image_url = :annotated_image_url,
                    annotated_mime_type = :annotated_mime_type,
                    bounding_box = :bounding_box,
                    processing_time = :processing_time,
                    model_version = :model_version,
                    orientation = :orientation,
                    orientation_confidence = :orientation_confidence,
                    orientation_certain = :orientation_certain,
                    orientation_method = :orientation_method,
                    explanation_image_url = :explanation_image_url,
                    explanation_mime_type = :explanation_mime_type,
                    explanation_summary = :explanation_summary,
                    predicted_orientation = :predicted_orientation,
                    predicted_orientation_confidence = :predicted_orientation_confidence,
                    predicted_orientation_certain = :predicted_orientation_certain,
                    predicted_orientation_method = :predicted_orientation_method,
                    orientation_reviewed = :orientation_reviewed,
                    orientation_reviewed_by = :orientation_reviewed_by,
                    orientation_reviewed_at = :orientation_reviewed_at,
                    orientation_was_corrected = :orientation_was_corrected,
                    spacing_xyz = :spacing_xyz,
                    origin_xyz = :origin_xyz,
                    volume_shape = :volume_shape,
                    slice_index = :slice_index,
                    tumor_center_3d = :tumor_center_3d,
                    tumor_points_3d = :tumor_points_3d,
                    nlp_interpretation = :nlp_interpretation,
                    validation_passed = :validation_passed,
                    validation_reason = :validation_reason,
                    updated_at = :updated_at
                WHERE id = :id
                """,
                record,
            )
            connection.commit()
        self.sync_store()
        return self.get_scan(scan_id)

    def delete_scan(self, scan_id: str) -> bool:
        with self._lock, self._connect() as connection:
            cursor = connection.execute("DELETE FROM scans WHERE id = ?", (scan_id,))
            connection.commit()
            deleted = cursor.rowcount > 0
        if deleted:
            self.sync_store()
        return deleted


scan_repository = ScanRepository()
