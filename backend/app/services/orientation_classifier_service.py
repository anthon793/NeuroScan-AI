from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from threading import RLock
from typing import Any

import numpy as np


Orientation = str


@dataclass(frozen=True)
class OrientationPrediction:
    orientation: Orientation | None
    confidence: float
    source: str


class OrientationClassifierService:
    _orientations: tuple[Orientation, ...] = ("axial", "sagittal", "coronal")

    def __init__(self) -> None:
        self._lock = RLock()
        self._feedback_path = Path(__file__).resolve().parents[2] / "data" / "orientation_feedback.json"
        self._feedback_path.parent.mkdir(parents=True, exist_ok=True)
        self._seed_samples = self._build_seed_samples()

    def _build_seed_samples(self) -> list[dict[str, Any]]:
        media_scans = Path(__file__).resolve().parents[2] / "media" / "scans"
        known_samples = {
            "MRI-20260408-158096.jpg": "axial",
            "MRI-20260408-1727d2.jpg": "sagittal",
            "MRI-20260408-b79958.jpg": "coronal",
        }
        samples: list[dict[str, Any]] = []
        for filename, orientation in known_samples.items():
            path = media_scans / filename
            vector = self._safe_extract_feature_vector(path)
            if vector is None:
                continue
            samples.append(
                {
                    "scan_id": f"seed::{filename}",
                    "image_path": str(path),
                    "orientation": orientation,
                    "reviewed_by": "system_seed",
                    "source": "seed",
                    "vector": vector,
                }
            )
        return samples

    def _load_feedback_samples(self) -> list[dict[str, Any]]:
        with self._lock:
            if not self._feedback_path.exists():
                return []
            try:
                payload = json.loads(self._feedback_path.read_text(encoding="utf-8"))
            except (json.JSONDecodeError, OSError):
                return []
        if not isinstance(payload, list):
            return []
        samples: list[dict[str, Any]] = []
        for item in payload:
            if not isinstance(item, dict):
                continue
            orientation = str(item.get("orientation") or "").strip().lower()
            vector = item.get("vector")
            if orientation not in self._orientations or not isinstance(vector, list) or not vector:
                continue
            samples.append(item)
        return samples

    def _save_feedback_samples(self, samples: list[dict[str, Any]]) -> None:
        with self._lock:
            self._feedback_path.write_text(json.dumps(samples, indent=2), encoding="utf-8")

    @staticmethod
    def _safe_extract_feature_vector(path: Path) -> list[float] | None:
        try:
            return OrientationClassifierService._extract_feature_vector(path)
        except Exception:
            return None

    @staticmethod
    def _extract_feature_vector(path: Path) -> list[float]:
        from PIL import Image  # type: ignore

        image = Image.open(path).convert("L")
        image = image.resize((96, 96))
        arr = np.asarray(image, dtype=np.float32)
        if arr.size == 0:
            raise ValueError("Image is empty")

        arr = (arr - float(arr.min())) / max(1e-6, float(arr.max() - arr.min()))

        low_res = np.asarray(Image.fromarray((arr * 255).astype(np.uint8)).resize((16, 16)), dtype=np.float32) / 255.0
        horiz_profile = arr.mean(axis=1)
        vert_profile = arr.mean(axis=0)
        left = arr[:, :48]
        right = np.fliplr(arr[:, 48:])
        symmetry = np.array([1.0 - float(np.mean(np.abs(left - right)))], dtype=np.float32)
        bottom = arr[72:, :]
        center_bottom = bottom[:, 30:66]
        bottom_stats = np.array(
            [
                float(bottom.mean()) if bottom.size else 0.0,
                float(center_bottom.mean()) if center_bottom.size else 0.0,
            ],
            dtype=np.float32,
        )

        vector = np.concatenate(
            [
                low_res.flatten(),
                horiz_profile,
                vert_profile,
                symmetry,
                bottom_stats,
            ]
        ).astype(np.float32)
        norm = float(np.linalg.norm(vector))
        if norm <= 1e-6:
            raise ValueError("Feature vector norm is zero")
        vector /= norm
        return vector.tolist()

    @staticmethod
    def _cosine_similarity(left: np.ndarray, right: np.ndarray) -> float:
        denom = float(np.linalg.norm(left) * np.linalg.norm(right))
        if denom <= 1e-6:
            return 0.0
        return float(np.dot(left, right) / denom)

    def predict(self, path: str | Path) -> OrientationPrediction:
        source_path = Path(path)
        vector = self._safe_extract_feature_vector(source_path)
        if vector is None:
            return OrientationPrediction(None, 0.0, "classifier_unavailable")

        candidate_samples = [*self._seed_samples, *self._load_feedback_samples()]
        if not candidate_samples:
            return OrientationPrediction(None, 0.0, "classifier_empty")

        query = np.asarray(vector, dtype=np.float32)
        scores: dict[str, list[float]] = {orientation: [] for orientation in self._orientations}
        for sample in candidate_samples:
            sample_vector = np.asarray(sample["vector"], dtype=np.float32)
            similarity = self._cosine_similarity(query, sample_vector)
            scores[sample["orientation"]].append(similarity)

        orientation_scores: dict[str, float] = {}
        for orientation, values in scores.items():
            if not values:
                continue
            top_values = sorted(values, reverse=True)[:3]
            orientation_scores[orientation] = float(sum(top_values) / len(top_values))

        if not orientation_scores:
            return OrientationPrediction(None, 0.0, "classifier_empty")

        best_orientation = max(orientation_scores, key=orientation_scores.get)
        best_score = orientation_scores[best_orientation]
        other_scores = [score for orientation, score in orientation_scores.items() if orientation != best_orientation]
        second_score = max(other_scores) if other_scores else 0.0
        margin = best_score - second_score

        confidence = 0.5 + max(0.0, best_score - 0.72) * 1.15 + max(0.0, margin) * 0.8
        if any(sample.get("source") == "feedback" for sample in candidate_samples):
            confidence += 0.04
        confidence = max(0.0, min(0.97, confidence))

        if best_score < 0.74:
            return OrientationPrediction(None, 0.0, "classifier_low_similarity")
        if margin < 0.015:
            confidence = min(confidence, 0.68)

        return OrientationPrediction(best_orientation, round(confidence, 3), "prototype_classifier")

    def record_feedback(
        self,
        *,
        scan_id: str,
        image_path: str,
        orientation: Orientation,
        reviewed_by: str | None,
    ) -> None:
        normalized_orientation = str(orientation or "").strip().lower()
        if normalized_orientation not in self._orientations:
            return

        vector = self._safe_extract_feature_vector(Path(image_path))
        if vector is None:
            return

        samples = [sample for sample in self._load_feedback_samples() if sample.get("scan_id") != scan_id]
        samples.append(
            {
                "scan_id": scan_id,
                "image_path": image_path,
                "orientation": normalized_orientation,
                "reviewed_by": reviewed_by,
                "source": "feedback",
                "vector": vector,
            }
        )
        self._save_feedback_samples(samples)

    def export_feedback_dataset(self) -> list[dict[str, Any]]:
        dataset = []
        for sample in self._load_feedback_samples():
            dataset.append(
                {
                    "scan_id": sample.get("scan_id"),
                    "image_path": sample.get("image_path"),
                    "orientation": sample.get("orientation"),
                    "reviewed_by": sample.get("reviewed_by"),
                    "source": sample.get("source"),
                }
            )
        return dataset


orientation_classifier_service = OrientationClassifierService()
