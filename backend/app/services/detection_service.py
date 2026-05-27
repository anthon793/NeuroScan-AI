from __future__ import annotations

from mimetypes import guess_type
from pathlib import Path
from time import perf_counter
from typing import Any

from app.config import settings
from app.services.explainability_service import explainability_service


class DetectionService:
    _class_thresholds = {
        "Glioma": 0.18,
        "Meningioma": 0.25,
        "Pituitary": 0.25,
        "No Tumor": 0.35,
    }
    _glioma_review_threshold = 0.45
    _glioma_review_margin = 0.08

    def __init__(self) -> None:
        self._model = None
        self._warmed_up = False

    def _load_model(self):
        if self._model is not None:
            return self._model

        model_path = Path(settings.yolo_model_path)
        if not model_path.is_absolute():
            model_path = Path(__file__).resolve().parents[2] / model_path

        if not model_path.exists():
            return None

        try:
            from ultralytics import YOLO  # type: ignore

            self._model = YOLO(str(model_path))
            return self._model
        except Exception:
            return None

    def warm_up(self) -> None:
        if self._warmed_up:
            return

        model = self._load_model()
        if model is None:
            self._warmed_up = True
            return

        try:
            import numpy as np  # type: ignore

            warmup_image = np.zeros(
                (settings.yolo_image_size, settings.yolo_image_size, 3),
                dtype=np.uint8,
            )
            self._predict(model, warmup_image)
        except Exception:
            pass
        finally:
            self._warmed_up = True

    @staticmethod
    def _predict(model: Any, source: Any, conf: float | None = None):
        predict_kwargs: dict[str, Any] = {
            "source": source,
            "imgsz": settings.yolo_image_size,
            "verbose": False,
        }
        if conf is not None:
            predict_kwargs["conf"] = conf
        if settings.yolo_device:
            predict_kwargs["device"] = settings.yolo_device
        if settings.yolo_half_precision:
            predict_kwargs["half"] = True
        return model.predict(**predict_kwargs)

    @staticmethod
    def _normalize_tumor_label(raw_label: str) -> str:
        label = (raw_label or "").strip().lower().replace("_", " ").replace("-", " ")
        if "pituitary" in label:
            return "Pituitary"
        if "glioma" in label:
            return "Glioma"
        if "meningioma" in label:
            return "Meningioma"
        if label in {"notumor", "no tumor", "normal", "negative"}:
            return "No Tumor"
        if "no" in label and "tumor" in label:
            return "No Tumor"
        return raw_label.strip().title() if raw_label else "Tumor"

    @classmethod
    def _class_threshold(cls, class_name: str) -> float:
        return cls._class_thresholds.get(class_name, settings.yolo_confidence_threshold)

    @classmethod
    def _review_label(cls, class_name: str) -> str:
        if class_name == "Glioma":
            return "Glioma Suspected (Review Needed)"
        return f"{class_name} (Review Needed)"

    def detect(self, image_path: str, *, include_explainability: bool = True) -> dict[str, Any]:
        model = self._load_model()
        start = perf_counter()
        source_path = Path(image_path)
        annotated_path = source_path.with_name(f"{source_path.stem}_annotated.jpg")
        image_width = 0
        image_height = 0
        try:
            from PIL import Image  # type: ignore

            with Image.open(source_path) as image:
                image_width, image_height = image.size
        except Exception:
            image_width, image_height = 0, 0

        if model is None:
            elapsed_ms = int((perf_counter() - start) * 1000)
            return {
                "tumor_detected": False,
                "confidence": 0.0,
                "tumor_type": "No Tumor",
                "location": "N/A",
                "bounding_box": {"x": 0, "y": 0, "width": 0, "height": 0},
                "center_2d": {"x": 0, "y": 0},
                "image_size": {"width": image_width, "height": image_height},
                "processing_time": elapsed_ms,
                "model_version": "best.pt (fallback)",
                "annotated_image_path": None,
                "annotated_mime_type": None,
                "explanation_image_path": None,
                "explanation_mime_type": None,
                "explanation_summary": None,
            }

        capture_threshold = min(min(self._class_thresholds.values()), settings.yolo_confidence_threshold)
        results = self._predict(model, image_path, conf=capture_threshold)
        elapsed_ms = int((perf_counter() - start) * 1000)

        if results:
            orig_shape = getattr(results[0], "orig_shape", None)
            if orig_shape and len(orig_shape) >= 2:
                image_height, image_width = int(orig_shape[0]), int(orig_shape[1])

        # Persist annotated visualization for download and report embedding.
        try:
            plotted = results[0].plot() if results else None
            if plotted is not None:
                from PIL import Image  # type: ignore

                Image.fromarray(plotted).save(annotated_path)
        except Exception:
            annotated_path = source_path

        annotated_mime_type = guess_type(str(annotated_path))[0] or "image/jpeg"

        if not results or len(results[0].boxes) == 0:
            return {
                "tumor_detected": False,
                "confidence": 0.0,
                "tumor_type": "No Tumor",
                "location": "N/A",
                "bounding_box": {"x": 0, "y": 0, "width": 0, "height": 0},
                "center_2d": {"x": 0, "y": 0},
                "image_size": {"width": image_width, "height": image_height},
                "processing_time": elapsed_ms,
                "model_version": "best.pt",
                "annotated_image_path": str(annotated_path) if annotated_path.exists() else None,
                "annotated_mime_type": annotated_mime_type,
                "explanation_image_path": None,
                "explanation_mime_type": None,
                "explanation_summary": None,
            }

        boxes = results[0].boxes
        candidates: list[dict[str, Any]] = []
        for idx in range(len(boxes)):
            x1, y1, x2, y2 = [float(v) for v in boxes.xyxy[idx].tolist()]
            conf = float(boxes.conf[idx].item())
            cls = int(boxes.cls[idx].item())
            class_name = self._normalize_tumor_label(results[0].names.get(cls, "tumor"))
            candidates.append({
                "tumor_type": class_name,
                "confidence": round(conf, 4),
                "bounding_box": {
                    "x": round(x1, 2),
                    "y": round(y1, 2),
                    "width": round(x2 - x1, 2),
                    "height": round(y2 - y1, 2),
                },
                "center_2d": {
                    "x": round((x1 + x2) / 2, 2),
                    "y": round((y1 + y2) / 2, 2),
                },
            })

        candidates.sort(key=lambda item: float(item["confidence"]), reverse=True)
        filtered_candidates = [
            candidate for candidate in candidates
            if float(candidate["confidence"]) >= self._class_threshold(str(candidate["tumor_type"]))
        ]

        if not filtered_candidates:
            return {
                "tumor_detected": False,
                "confidence": 0.0,
                "tumor_type": "No Tumor",
                "location": "N/A",
                "bounding_box": {"x": 0, "y": 0, "width": 0, "height": 0},
                "center_2d": {"x": 0, "y": 0},
                "image_size": {"width": image_width, "height": image_height},
                "processing_time": elapsed_ms,
                "model_version": "best.pt",
                "annotated_image_path": str(annotated_path) if annotated_path.exists() else None,
                "annotated_mime_type": annotated_mime_type,
                "explanation_image_path": None,
                "explanation_mime_type": None,
                "explanation_summary": None,
                "top_predictions": candidates[:3],
                "review_recommended": False,
            }

        selected_candidate = filtered_candidates[0]
        review_recommended = False
        selected_label = str(selected_candidate["tumor_type"])

        glioma_candidate = next(
            (candidate for candidate in filtered_candidates if str(candidate["tumor_type"]) == "Glioma"),
            None,
        )

        if (
            glioma_candidate is not None
            and selected_label != "Glioma"
            and float(selected_candidate["confidence"]) - float(glioma_candidate["confidence"]) <= self._glioma_review_margin
        ):
            selected_candidate = glioma_candidate
            selected_label = self._review_label("Glioma")
            review_recommended = True
        elif selected_label == "Glioma" and float(selected_candidate["confidence"]) < self._glioma_review_threshold:
            selected_label = self._review_label("Glioma")
            review_recommended = True

        conf = float(selected_candidate["confidence"])
        tumor_detected = str(selected_candidate["tumor_type"]) != "No Tumor"
        bounding_box = selected_candidate["bounding_box"]
        center_2d = selected_candidate["center_2d"]
        explainability_image_path = None
        explainability_mime_type = None
        explainability_summary = None
        if include_explainability:
            explainability_box = {
                **bounding_box,
                "image_width": image_width,
                "image_height": image_height,
            }
            explainability = explainability_service.generate_attribution_map(
                image_path=image_path,
                bounding_box=explainability_box,
                tumor_detected=tumor_detected,
            )
            explainability_image_path = explainability.image_path
            explainability_mime_type = explainability.mime_type
            explainability_summary = explainability.summary

        return {
            "tumor_detected": tumor_detected,
            "confidence": round(conf, 4),
            "tumor_type": selected_label,
            "location": "Brain Region",
            "bounding_box": bounding_box,
            "center_2d": center_2d,
            "image_size": {
                "width": image_width,
                "height": image_height,
            },
            "processing_time": elapsed_ms,
            "model_version": "best.pt",
            "annotated_image_path": str(annotated_path) if annotated_path.exists() else str(source_path),
            "annotated_mime_type": annotated_mime_type,
            "explanation_image_path": explainability_image_path,
            "explanation_mime_type": explainability_mime_type,
            "explanation_summary": explainability_summary,
            "top_predictions": filtered_candidates[:3],
            "review_recommended": review_recommended,
        }


detection_service = DetectionService()
