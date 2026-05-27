from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np

from app.services.orientation_classifier_service import orientation_classifier_service


Orientation = str


class VolumeMetadataService:
    _orientation_candidates: tuple[Orientation, ...] = ("axial", "sagittal", "coronal")

    @staticmethod
    def _from_filename(path: Path) -> tuple[Orientation | None, float]:
        name = path.name.lower()
        if "axial" in name:
            return "axial", 0.72
        if "sagittal" in name:
            return "sagittal", 0.72
        if "coronal" in name:
            return "coronal", 0.72
        return None, 0.0

    @staticmethod
    def _normalize_orientation(value: str | None) -> Orientation | None:
        if not value:
            return None
        raw = value.strip().lower()
        if raw in {"tra", "transverse", "ax", "axial"}:
            return "axial"
        if raw in {"sag", "sagittal"}:
            return "sagittal"
        if raw in {"cor", "coronal"}:
            return "coronal"
        return None

    @staticmethod
    def _infer_orientation_from_dicom(ds: Any) -> tuple[Orientation | None, float]:
        image_orientation = getattr(ds, "ImageOrientationPatient", None)
        if image_orientation and len(image_orientation) >= 6:
            try:
                row = np.asarray([float(v) for v in image_orientation[:3]], dtype=np.float32)
                col = np.asarray([float(v) for v in image_orientation[3:6]], dtype=np.float32)
                normal = np.cross(row, col)
                dominant_axis = int(np.argmax(np.abs(normal)))
                if dominant_axis == 0:
                    return "sagittal", 0.98
                if dominant_axis == 1:
                    return "coronal", 0.98
                return "axial", 0.98
            except Exception:
                pass

        candidates = [
            getattr(ds, "SeriesDescription", None),
            getattr(ds, "ProtocolName", None),
            getattr(ds, "ImageType", None),
        ]
        for candidate in candidates:
            if isinstance(candidate, (list, tuple)):
                for item in candidate:
                    orientation = VolumeMetadataService._normalize_orientation(str(item))
                    if orientation:
                        return orientation, 0.9
            else:
                orientation = VolumeMetadataService._normalize_orientation(str(candidate or ""))
                if orientation:
                    return orientation, 0.9

        return None, 0.0

    @staticmethod
    def _infer_orientation_from_nifti(image: Any) -> tuple[Orientation | None, float]:
        try:
            import nibabel as nib  # type: ignore

            axcodes = nib.aff2axcodes(image.affine)
            if len(axcodes) >= 3:
                slice_axis = str(axcodes[2]).upper()
                if slice_axis in {"S", "I"}:
                    return "axial", 0.96
                if slice_axis in {"A", "P"}:
                    return "coronal", 0.96
                if slice_axis in {"L", "R"}:
                    return "sagittal", 0.96
        except Exception:
            pass

        return None, 0.0

    @staticmethod
    def _infer_orientation_from_pixels(path: Path) -> tuple[Orientation | None, float]:
        try:
            from PIL import Image  # type: ignore
            from skimage.filters import threshold_otsu  # type: ignore
            from skimage.measure import label, regionprops  # type: ignore

            image = Image.open(path).convert("L")
            arr = np.asarray(image, dtype=np.float32)
            if arr.size == 0:
                return None, 0.0

            arr = (arr - float(arr.min())) / max(1e-6, float(arr.max() - arr.min()))
            threshold = float(threshold_otsu(arr))
            mask = arr > max(threshold * 0.7, 0.12)

            labels = label(mask)
            props = sorted(regionprops(labels), key=lambda prop: prop.area, reverse=True)
            if not props:
                return None, 0.0

            min_row, min_col, max_row, max_col = props[0].bbox
            crop = arr[min_row:max_row, min_col:max_col]
            crop_mask = mask[min_row:max_row, min_col:max_col]
            height, width = crop.shape
            if height < 32 or width < 32:
                return None, 0.0

            even_width = (width // 2) * 2
            left = crop[:, : even_width // 2]
            right = np.fliplr(crop[:, even_width - (even_width // 2): even_width])
            symmetry_score = 1.0 - float(np.mean(np.abs(left - right))) if even_width >= 2 else 0.0

            left_area = float(crop_mask[:, : width // 2].sum())
            right_area = float(crop_mask[:, width // 2:].sum())
            asymmetry_score = abs(left_area - right_area) / max(1.0, left_area + right_area)

            bottom_band = crop_mask[int(height * 0.8):, :]
            center_band = bottom_band[:, int(width * 0.35): int(width * 0.65)]
            bottom_fill = float(bottom_band.mean()) if bottom_band.size else 0.0
            center_fill = float(center_band.mean()) if center_band.size else 0.0
            bottom_center_ratio = center_fill / max(bottom_fill, 1e-6)

            upper_band = crop_mask[: max(4, int(height * 0.28)), :]
            upper_left_region = upper_band[:, int(width * 0.16): int(width * 0.38)]
            upper_center_region = upper_band[:, int(width * 0.42): int(width * 0.58)]
            upper_right_region = upper_band[:, int(width * 0.62): int(width * 0.84)]
            upper_left_ratio = float(upper_left_region.mean()) if upper_left_region.size else 0.0
            upper_center_ratio = float(upper_center_region.mean()) if upper_center_region.size else 0.0
            upper_right_ratio = float(upper_right_region.mean()) if upper_right_region.size else 0.0
            orbital_pair_score = min(upper_left_ratio, upper_right_ratio) / max(upper_center_ratio, 1e-6)

            if orbital_pair_score >= 1.08 and symmetry_score >= 0.78:
                confidence = 0.74 + min(0.16, (orbital_pair_score - 1.08) * 0.18)
                return "axial", round(confidence, 3)

            if asymmetry_score >= 0.11 and symmetry_score <= 0.82 and orbital_pair_score < 1.02:
                confidence = 0.72 + min(0.18, (asymmetry_score - 0.11) * 1.9)
                return "sagittal", round(confidence, 3)

            if bottom_center_ratio >= 1.35 and symmetry_score >= 0.86:
                confidence = 0.7 + min(0.22, (bottom_center_ratio - 1.35) * 0.28)
                return "axial", round(confidence, 3)

            if symmetry_score >= 0.84:
                confidence = 0.68 + min(0.18, max(0.0, 1.22 - bottom_center_ratio) * 0.35)
                return "coronal", round(confidence, 3)
        except Exception:
            return None, 0.0

        return None, 0.0

    def parse(self, scan_path: str) -> dict[str, Any]:
        path = Path(scan_path)
        orientation, confidence = self._from_filename(path)
        orientation_method = "filename" if orientation else "unknown"
        spacing_xyz = [1.0, 1.0, 1.0]
        origin_xyz = [0.0, 0.0, 0.0]
        volume_shape = None
        slice_index = None

        suffix = path.suffix.lower()
        if suffix == ".dcm":
            try:
                import pydicom  # type: ignore

                ds = pydicom.dcmread(str(path), stop_before_pixels=True)
                dicom_orientation, dicom_confidence = self._infer_orientation_from_dicom(ds)
                if dicom_orientation:
                    orientation = dicom_orientation
                    confidence = max(confidence, dicom_confidence)
                    orientation_method = "dicom_metadata"
                spacing_raw = getattr(ds, "PixelSpacing", None)
                if spacing_raw and len(spacing_raw) >= 2:
                    spacing_xyz = [float(spacing_raw[0]), float(spacing_raw[1]), 1.0]
                position = getattr(ds, "ImagePositionPatient", None)
                if position and len(position) >= 3:
                    origin_xyz = [float(position[0]), float(position[1]), float(position[2])]
                rows = int(getattr(ds, "Rows", 0) or 0)
                cols = int(getattr(ds, "Columns", 0) or 0)
                if rows and cols:
                    volume_shape = [cols, rows, 1]
                    slice_index = 0
            except Exception:
                pass
        elif suffix in {".nii", ".nii.gz"}:
            try:
                import nibabel as nib  # type: ignore

                image = nib.load(str(path))
                nifti_orientation, nifti_confidence = self._infer_orientation_from_nifti(image)
                if nifti_orientation:
                    orientation = nifti_orientation
                    confidence = max(confidence, nifti_confidence)
                    orientation_method = "nifti_affine"
                shape = image.shape
                if len(shape) >= 3:
                    volume_shape = [int(shape[0]), int(shape[1]), int(shape[2])]
                    slice_index = int(shape[2] // 2)
                zooms = image.header.get_zooms()
                if len(zooms) >= 3:
                    spacing_xyz = [float(zooms[0]), float(zooms[1]), float(zooms[2])]
            except Exception:
                pass
        elif suffix in {".jpg", ".jpeg", ".png", ".bmp", ".tif", ".tiff"}:
            classifier_prediction = orientation_classifier_service.predict(path)
            if classifier_prediction.orientation and classifier_prediction.confidence >= confidence:
                orientation = classifier_prediction.orientation
                confidence = classifier_prediction.confidence
                orientation_method = classifier_prediction.source

            pixel_orientation, pixel_confidence = self._infer_orientation_from_pixels(path)
            if pixel_orientation and pixel_confidence >= confidence:
                orientation = pixel_orientation
                confidence = pixel_confidence
                orientation_method = "pixel_heuristic"

            if (
                classifier_prediction.orientation
                and classifier_prediction.orientation == pixel_orientation
                and pixel_confidence > 0
            ):
                orientation = classifier_prediction.orientation
                confidence = round(min(0.985, max(confidence, pixel_confidence, classifier_prediction.confidence) + 0.08), 3)
                orientation_method = "classifier_heuristic_agreement"

        if orientation is None:
            orientation = "axial"
            confidence = max(confidence, 0.45)
            orientation_method = "default_fallback"

        return {
            "orientation": orientation,
            "orientation_confidence": round(confidence, 3),
            "orientation_certain": confidence >= 0.65,
            "orientation_method": orientation_method,
            "metadata_ready": volume_shape is not None,
            "spacing_xyz": spacing_xyz,
            "origin_xyz": origin_xyz,
            "volume_shape": volume_shape,
            "slice_index": slice_index,
        }


volume_metadata_service = VolumeMetadataService()
