from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np


@dataclass(frozen=True)
class BrainScanValidationResult:
    is_brain_scan: bool
    confidence: float
    reason: str
    metrics: dict[str, float]


class BrainScanValidationService:
    _medical_suffixes = {".dcm", ".nii", ".nii.gz"}
    _image_suffixes = {".jpg", ".jpeg", ".png", ".bmp", ".tif", ".tiff"}

    @staticmethod
    def _clamp(value: float, minimum: float = 0.0, maximum: float = 1.0) -> float:
        return max(minimum, min(maximum, value))

    @staticmethod
    def _normalize(arr: np.ndarray) -> np.ndarray:
        arr = arr.astype(np.float32)
        return (arr - float(arr.min())) / max(1e-6, float(arr.max() - arr.min()))

    @classmethod
    def _is_rescuable_brain_slice(
        cls,
        *,
        colorfulness: float,
        symmetry: float,
        center_ratio: float,
        bbox_area_ratio: float,
        aspect_ratio: float,
        center_offset: float,
        ellipse_score: float,
        brain_score: float,
        orbital_pair_score: float,
    ) -> bool:
        # Some valid MRI JPG/PNG exports have large dark borders or asymmetric lesions.
        # Rescue those when the scan still looks grayscale, centered, and broadly MRI-like.
        has_orbital_pair = orbital_pair_score >= 1.08 and symmetry >= 0.62
        strongly_mri_like = (
            brain_score >= 0.52
            and center_offset <= 0.16
            and (symmetry >= 0.5 or center_ratio >= 0.2)
        )
        return (
            colorfulness < 0.09
            and center_offset <= 0.24
            and 0.08 <= bbox_area_ratio <= 0.995
            and 0.42 <= aspect_ratio <= 1.8
            and (
                ellipse_score >= 0.62
                or has_orbital_pair
                or strongly_mri_like
            )
            and (
                brain_score >= 0.34
                or center_ratio >= 0.11
                or symmetry >= 0.3
                or has_orbital_pair
                or strongly_mri_like
            )
        )

    def validate(self, scan_path: str) -> BrainScanValidationResult:
        path = Path(scan_path)
        suffix = path.suffix.lower()
        if suffix in self._medical_suffixes:
            return BrainScanValidationResult(
                is_brain_scan=True,
                confidence=0.99,
                reason="Medical imaging format accepted.",
                metrics={},
            )
        if suffix not in self._image_suffixes:
            return BrainScanValidationResult(
                is_brain_scan=False,
                confidence=0.95,
                reason="Unsupported image format for MRI validation.",
                metrics={},
            )

        try:
            from PIL import Image  # type: ignore

            with Image.open(path).convert("RGB") as image:
                rgb = np.asarray(image, dtype=np.float32)
        except Exception:
            return BrainScanValidationResult(
                is_brain_scan=False,
                confidence=0.9,
                reason="The uploaded image could not be read as a brain scan.",
                metrics={},
            )

        if rgb.size == 0 or min(rgb.shape[0], rgb.shape[1]) < 64:
            return BrainScanValidationResult(
                is_brain_scan=False,
                confidence=0.88,
                reason="The uploaded image is too small or unclear for MRI validation.",
                metrics={},
            )

        gray = self._normalize(0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2])
        rg = rgb[:, :, 0] - rgb[:, :, 1]
        yb = 0.5 * (rgb[:, :, 0] + rgb[:, :, 1]) - rgb[:, :, 2]
        colorfulness = float(
            (np.sqrt(np.var(rg) + np.var(yb)) + 0.3 * np.sqrt(np.mean(rg) ** 2 + np.mean(yb) ** 2)) / 255.0
        )

        threshold = max(float(np.quantile(gray, 0.72)) * 0.68, 0.14)
        mask = gray > threshold
        mask_ratio = float(mask.mean())

        ys, xs = np.where(mask)
        if xs.size == 0 or ys.size == 0:
            return BrainScanValidationResult(
                is_brain_scan=False,
                confidence=0.92,
                reason="The uploaded image does not contain enough MRI-like brain structure.",
                metrics={"colorfulness": round(colorfulness, 4), "mask_ratio": round(mask_ratio, 4)},
            )

        min_y, max_y = int(ys.min()), int(ys.max())
        min_x, max_x = int(xs.min()), int(xs.max())
        crop = gray[min_y:max_y + 1, min_x:max_x + 1]
        crop_mask = mask[min_y:max_y + 1, min_x:max_x + 1]
        crop_h, crop_w = crop.shape
        crop_ratio = float(crop_mask.mean())
        bbox_area_ratio = float((crop_h * crop_w) / (gray.shape[0] * gray.shape[1]))
        aspect_ratio = float(crop_w / max(1, crop_h))

        even_width = (crop_w // 2) * 2
        if even_width >= 8:
            left = crop[:, : even_width // 2]
            right = np.fliplr(crop[:, even_width - (even_width // 2): even_width])
            symmetry = 1.0 - float(np.mean(np.abs(left - right)))
        else:
            symmetry = 0.0

        x_coords = xs.astype(np.float32)
        y_coords = ys.astype(np.float32)
        centroid_x = float(x_coords.mean()) / max(1.0, float(gray.shape[1] - 1))
        centroid_y = float(y_coords.mean()) / max(1.0, float(gray.shape[0] - 1))
        center_offset = float(np.sqrt((centroid_x - 0.5) ** 2 + (centroid_y - 0.5) ** 2))

        centered_x = (x_coords - float(x_coords.mean())) / max(1.0, crop_w / 2.0)
        centered_y = (y_coords - float(y_coords.mean())) / max(1.0, crop_h / 2.0)
        ellipse_score = float(np.mean((centered_x ** 2 + centered_y ** 2) <= 1.15))

        h, w = gray.shape
        center_region = mask[int(h * 0.2): int(h * 0.8), int(w * 0.2): int(w * 0.8)]
        center_ratio = float(center_region.mean()) if center_region.size else 0.0

        border = np.concatenate(
            [
                mask[: max(2, int(h * 0.08)), :].ravel(),
                mask[h - max(2, int(h * 0.08)):, :].ravel(),
                mask[:, : max(2, int(w * 0.08))].ravel(),
                mask[:, w - max(2, int(w * 0.08)):].ravel(),
            ]
        )
        border_ratio = float(border.mean()) if border.size else 0.0

        upper_band = mask[: max(4, int(h * 0.28)), :]
        upper_left_region = upper_band[:, int(w * 0.16): int(w * 0.38)]
        upper_center_region = upper_band[:, int(w * 0.42): int(w * 0.58)]
        upper_right_region = upper_band[:, int(w * 0.62): int(w * 0.84)]
        upper_left_ratio = float(upper_left_region.mean()) if upper_left_region.size else 0.0
        upper_center_ratio = float(upper_center_region.mean()) if upper_center_region.size else 0.0
        upper_right_ratio = float(upper_right_region.mean()) if upper_right_region.size else 0.0
        orbital_pair_score = min(upper_left_ratio, upper_right_ratio) / max(upper_center_ratio, 1e-6)

        color_component = self._clamp(1.0 - (colorfulness / 0.22))
        symmetry_component = self._clamp((symmetry - 0.42) / 0.4)
        mask_component = self._clamp(1.0 - abs(mask_ratio - 0.26) / 0.26)
        center_component = self._clamp((center_ratio - 0.12) / 0.34)
        border_component = self._clamp(1.0 - (border_ratio / 0.22))
        bbox_component = self._clamp(1.0 - abs(bbox_area_ratio - 0.5) / 0.5)
        crop_component = self._clamp((crop_ratio - 0.22) / 0.45)
        ellipse_component = self._clamp((ellipse_score - 0.58) / 0.32)
        aspect_component = self._clamp(1.0 - (abs(aspect_ratio - 0.9) / 0.9))
        offset_component = self._clamp(1.0 - (center_offset / 0.24))

        brain_score = (
            (color_component * 0.2)
            + (symmetry_component * 0.16)
            + (mask_component * 0.08)
            + (center_component * 0.12)
            + (border_component * 0.08)
            + (bbox_component * 0.08)
            + (crop_component * 0.1)
            + (ellipse_component * 0.1)
            + (aspect_component * 0.04)
            + (offset_component * 0.04)
        )
        confidence = round(self._clamp(abs(brain_score - 0.5) * 1.6 + 0.52), 3)

        metrics = {
            "brain_score": round(brain_score, 4),
            "colorfulness": round(colorfulness, 4),
            "symmetry": round(symmetry, 4),
            "mask_ratio": round(mask_ratio, 4),
            "crop_ratio": round(crop_ratio, 4),
            "center_ratio": round(center_ratio, 4),
            "border_ratio": round(border_ratio, 4),
            "bbox_area_ratio": round(bbox_area_ratio, 4),
            "aspect_ratio": round(aspect_ratio, 4),
            "center_offset": round(center_offset, 4),
            "ellipse_score": round(ellipse_score, 4),
            "orbital_pair_score": round(orbital_pair_score, 4),
        }
        rescuable_brain_slice = self._is_rescuable_brain_slice(
            colorfulness=colorfulness,
            symmetry=symmetry,
            center_ratio=center_ratio,
            bbox_area_ratio=bbox_area_ratio,
            aspect_ratio=aspect_ratio,
            center_offset=center_offset,
            ellipse_score=ellipse_score,
            brain_score=brain_score,
            orbital_pair_score=orbital_pair_score,
        )
        metrics["rescued_mri_like"] = 1.0 if rescuable_brain_slice else 0.0

        if colorfulness > 0.24:
            return BrainScanValidationResult(
                is_brain_scan=False,
                confidence=max(confidence, 0.9),
                reason="This looks like a normal photo or colorful image, not a brain MRI scan.",
                metrics=metrics,
            )
        if mask_ratio < 0.05 or bbox_area_ratio < 0.12:
            return BrainScanValidationResult(
                is_brain_scan=False,
                confidence=max(confidence, 0.88),
                reason="This image does not contain enough scan structure to look like a brain MRI.",
                metrics=metrics,
            )
        if not rescuable_brain_slice and (
            bbox_area_ratio > 0.985
            or (bbox_area_ratio > 0.94 and brain_score < 0.52 and center_offset > 0.16)
            or (mask_ratio > 0.46 and border_ratio > 0.3 and brain_score < 0.5)
        ):
            return BrainScanValidationResult(
                is_brain_scan=False,
                confidence=max(confidence, 0.9),
                reason="This image fills the frame like a normal picture, not like a bounded brain MRI slice.",
                metrics=metrics,
            )
        if not rescuable_brain_slice and crop_ratio < 0.18:
            return BrainScanValidationResult(
                is_brain_scan=False,
                confidence=max(confidence, 0.87),
                reason="This image does not have the dense centered scan area expected in a brain MRI slice.",
                metrics=metrics,
            )
        if not rescuable_brain_slice and (aspect_ratio < 0.55 or aspect_ratio > 1.55):
            return BrainScanValidationResult(
                is_brain_scan=False,
                confidence=max(confidence, 0.86),
                reason="This image shape does not match the typical proportions of a brain MRI slice.",
                metrics=metrics,
            )
        if not rescuable_brain_slice and center_offset > 0.22:
            return BrainScanValidationResult(
                is_brain_scan=False,
                confidence=max(confidence, 0.86),
                reason="This image is not centered like a typical brain MRI slice.",
                metrics=metrics,
            )
        if not rescuable_brain_slice and ellipse_score < 0.6:
            return BrainScanValidationResult(
                is_brain_scan=False,
                confidence=max(confidence, 0.88),
                reason="This image does not have the rounded brain-shaped structure expected in an MRI slice.",
                metrics=metrics,
            )
        if not rescuable_brain_slice and symmetry < 0.36 and center_ratio < 0.18 and brain_score < 0.43:
            return BrainScanValidationResult(
                is_brain_scan=False,
                confidence=max(confidence, 0.86),
                reason="This image does not resemble a centered brain MRI slice.",
                metrics=metrics,
            )
        if not rescuable_brain_slice and brain_score < 0.4:
            return BrainScanValidationResult(
                is_brain_scan=False,
                confidence=max(confidence, 0.82),
                reason="The uploaded image does not appear to be a valid brain scan.",
                metrics=metrics,
            )

        return BrainScanValidationResult(
            is_brain_scan=True,
            confidence=max(0.55, confidence),
            reason="Image passed brain MRI validation.",
            metrics=metrics,
        )


brain_scan_validation_service = BrainScanValidationService()
