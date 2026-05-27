from __future__ import annotations

import json
from pathlib import Path
from time import perf_counter
from typing import Any

import numpy as np

from app.config import settings
from app.services.brain_model_service import brain_model_service
from app.services.tumor_mesh_service import tumor_mesh_service


class Segmentation3DService:
    """3D brain visualization with realistic model and mapped tumor detection.

    This service:
    1. Loads a realistic 3D brain model
    2. Converts 2D detection coordinates to 3D brain space
    3. Generates an organic tumor mesh at computed position
    4. Returns both models for frontend rendering

    This is completely separate from YOLO detection and runs only when
    the 3D visualization endpoint is explicitly called.
    """

    def __init__(self) -> None:
        self._cache_dir = Path(__file__).resolve().parents[2] / "media" / "visualizations"
        self._cache_dir.mkdir(parents=True, exist_ok=True)
        self._pipeline_version = "realistic-brain-v1"

    def _cache_path(self, scan_id: str) -> Path:
        return self._cache_dir / f"{scan_id}.json"

    def run(
        self,
        *,
        scan_id: str,
        bounding_box: dict[str, Any] | None = None,
        tumor_detected: bool | None = None,
        img_width: int = 512,
        img_height: int = 512,
        force: bool = False,
    ) -> dict[str, Any]:
        """Generate 3D visualization with realistic brain model and mapped tumor.

        Args:
            scan_id: Unique scan identifier for caching
            bounding_box: YOLO detection bbox {'x', 'y', 'width', 'height'} in pixels
            img_width: Source image width in pixels
            img_height: Source image height in pixels
            force: Ignore cache and regenerate

        Returns:
            Dictionary with brain model, tumor mesh, and metadata
        """
        cache_path = self._cache_path(scan_id)

        def _normalized_bbox(box: dict[str, Any] | None) -> dict[str, int] | None:
            if not box:
                return None
            width = int(float(box.get("width", 0)))
            height = int(float(box.get("height", 0)))
            if width <= 0 or height <= 0:
                return None
            return {
                "x": int(float(box.get("x", 0))),
                "y": int(float(box.get("y", 0))),
                "width": width,
                "height": height,
            }

        normalized_bbox = _normalized_bbox(bounding_box)
        request_signature = {
            "tumor_detected": bool(tumor_detected) if tumor_detected is not None else None,
            "bounding_box": normalized_bbox,
            "img_width": int(img_width),
            "img_height": int(img_height),
        }

        if cache_path.exists() and not force:
            try:
                cached = json.loads(cache_path.read_text(encoding="utf-8"))
                if (
                    cached.get("pipeline_version") == self._pipeline_version
                    and cached.get("request_signature") == request_signature
                ):
                    cached["cached"] = True
                    return cached
            except Exception:
                pass

        start = perf_counter()

        # Step 1: Load brain model
        brain_model = brain_model_service.get_brain_model()
        brain_bounds = brain_model.get("metadata", {}).get("bounds", {
            "x": [-0.95, 0.95],
            "y": [-1.1, 1.1],
            "z": [-0.95, 0.95],
        })

        # Step 2: Generate tumor mesh only when detection is positive and bbox is valid.
        should_render_tumor = (tumor_detected is True) and (normalized_bbox is not None)
        if should_render_tumor:
            tumor_verts, tumor_faces = tumor_mesh_service.generate_tumor_mesh(
                bbox=normalized_bbox,
                img_width=img_width,
                img_height=img_height,
                brain_bounds=brain_bounds,
                tumor_size_factor=1.0,
            )
        else:
            tumor_verts = np.zeros((0, 3), dtype=np.float32)
            tumor_faces = np.zeros((0, 3), dtype=np.int32)

        elapsed_ms = int((perf_counter() - start) * 1000)

        payload: dict[str, Any] = {
            "scan_id": scan_id,
            "pipeline_version": self._pipeline_version,
            "request_signature": request_signature,
            "cached": False,
            "processing_time_ms": elapsed_ms,
            "model_type": "realistic-brain",
            "coordinate_system": "normalized",
            "clinical_valid": False,
            "mode": "realistic-3d-mapped",
            "warning": "3D visualization maps 2D tumor detection onto a realistic anatomical brain model. This is for research/educational purposes and should not be used for clinical diagnosis.",
            "brain_model": {
                "format": brain_model.get("format", "indexed-triangles"),
                "vertices": brain_model.get("vertices", []),
                "faces": brain_model.get("faces", []),
                "metadata": brain_model.get("metadata", {}),
            },
            "tumor_mesh": {
                "format": "indexed-triangles",
                "vertices": tumor_verts.round(6).tolist(),
                "faces": tumor_faces.tolist(),
            },
            "tumor_detected": bool(should_render_tumor and len(tumor_verts) > 0),
            "tumor_vertex_count": len(tumor_verts),
            "tumor_face_count": len(tumor_faces),
            "bounding_box": normalized_bbox,
            "image_dimensions": {
                "width": img_width,
                "height": img_height,
            },
        }

        cache_path.write_text(json.dumps(payload), encoding="utf-8")
        return payload


segmentation_3d_service = Segmentation3DService()
