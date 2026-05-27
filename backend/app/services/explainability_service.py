from __future__ import annotations

from dataclasses import dataclass
from mimetypes import guess_type
from pathlib import Path
from typing import Any

import numpy as np

from app.config import settings


@dataclass(frozen=True)
class ExplainabilityPayload:
    image_path: str | None
    mime_type: str | None
    summary: dict[str, Any] | None


class ExplainabilityService:
    def generate_attribution_map(
        self,
        *,
        image_path: str,
        bounding_box: dict[str, float] | None,
        tumor_detected: bool,
    ) -> ExplainabilityPayload:
        if not tumor_detected or not bounding_box:
            return ExplainabilityPayload(None, None, None)

        source_path = Path(image_path)
        output_path = source_path.with_name(f"{source_path.stem}_attribution.png")

        try:
            from PIL import Image  # type: ignore
        except Exception:
            return ExplainabilityPayload(None, None, None)

        try:
            with Image.open(source_path).convert("RGB") as image:
                if max(image.size) > settings.explainability_max_dimension:
                    image.thumbnail(
                        (
                            settings.explainability_max_dimension,
                            settings.explainability_max_dimension,
                        )
                    )
                rgb = np.asarray(image, dtype=np.float32)
        except Exception:
            return ExplainabilityPayload(None, None, None)

        if rgb.size == 0:
            return ExplainabilityPayload(None, None, None)

        height, width = rgb.shape[:2]
        gray = (0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]).astype(np.float32)
        gray = (gray - float(gray.min())) / max(1e-6, float(gray.max() - gray.min()))

        source_width = float(bounding_box.get("image_width") or width)
        source_height = float(bounding_box.get("image_height") or height)
        scale_x = width / max(1.0, source_width)
        scale_y = height / max(1.0, source_height)
        x = float(bounding_box.get("x") or 0.0) * scale_x
        y = float(bounding_box.get("y") or 0.0) * scale_y
        w = max(1.0, float(bounding_box.get("width") or 0.0) * scale_x)
        h = max(1.0, float(bounding_box.get("height") or 0.0) * scale_y)
        center_x = np.clip(x + (w / 2.0), 0, max(0, width - 1))
        center_y = np.clip(y + (h / 2.0), 0, max(0, height - 1))

        yy, xx = np.mgrid[0:height, 0:width]
        sigma_x = max(6.0, w / 2.3)
        sigma_y = max(6.0, h / 2.3)
        gaussian = np.exp(-(((xx - center_x) ** 2) / (2.0 * sigma_x ** 2) + ((yy - center_y) ** 2) / (2.0 * sigma_y ** 2)))

        grad_x = np.abs(np.gradient(gray, axis=1))
        grad_y = np.abs(np.gradient(gray, axis=0))
        gradient_mag = np.sqrt(grad_x ** 2 + grad_y ** 2)
        gradient_mag = gradient_mag / max(1e-6, float(gradient_mag.max()))

        roi_mask = np.zeros((height, width), dtype=np.float32)
        x1 = int(max(0, np.floor(x)))
        y1 = int(max(0, np.floor(y)))
        x2 = int(min(width, np.ceil(x + w)))
        y2 = int(min(height, np.ceil(y + h)))
        roi_mask[y1:y2, x1:x2] = 1.0

        attribution = (gaussian * 0.62) + (gradient_mag * gaussian * 0.26) + (roi_mask * 0.12)
        attribution = np.clip(attribution, 0.0, None)
        attribution = attribution / max(1e-6, float(attribution.max()))

        heat_r = np.clip(1.8 * attribution - 0.15, 0.0, 1.0)
        heat_g = np.clip(1.8 * (1.0 - np.abs(attribution - 0.5) * 2.0) - 0.25, 0.0, 1.0)
        heat_b = np.clip(1.5 * (1.0 - attribution) - 0.1, 0.0, 1.0)
        heatmap = np.stack([heat_r, heat_g, heat_b], axis=-1)

        alpha = (attribution ** 0.85) * 0.72
        overlay = (rgb / 255.0) * (1.0 - alpha[..., None]) + heatmap * alpha[..., None]
        overlay_uint8 = np.clip(overlay * 255.0, 0, 255).astype(np.uint8)

        try:
            Image.fromarray(overlay_uint8).save(output_path)
        except Exception:
            return ExplainabilityPayload(None, None, None)

        peak_idx = np.unravel_index(int(np.argmax(attribution)), attribution.shape)
        peak_y, peak_x = int(peak_idx[0]), int(peak_idx[1])
        peak_horizontal = "central"
        if width > 0:
            frac_x = peak_x / width
            if frac_x < 0.4:
                peak_horizontal = "left"
            elif frac_x > 0.6:
                peak_horizontal = "right"

        peak_vertical = "mid"
        if height > 0:
            frac_y = peak_y / height
            if frac_y < 0.35:
                peak_vertical = "upper"
            elif frac_y > 0.65:
                peak_vertical = "lower"

        roi_mean = float(attribution[y1:y2, x1:x2].mean()) if y2 > y1 and x2 > x1 else 0.0
        hotspot_area = float((attribution >= 0.6).sum()) / float(height * width)
        peak_value = float(attribution.max())
        bbox_area = (w * h) / max(1.0, float(width * height))

        summary = {
            "method": "attribution_proxy_v1",
            "description": "Attribution-style heatmap highlighting the strongest model-supported region.",
            "peak_score": round(peak_value, 4),
            "mean_roi_score": round(roi_mean, 4),
            "hotspot_area_ratio": round(hotspot_area, 4),
            "bbox_area_ratio": round(bbox_area, 4),
            "peak_region": f"{peak_horizontal}-{peak_vertical}",
            "peak_pixel": [peak_x, peak_y],
        }

        return ExplainabilityPayload(
            image_path=str(output_path),
            mime_type=guess_type(str(output_path))[0] or "image/png",
            summary=summary,
        )


explainability_service = ExplainabilityService()
