from pathlib import Path

import numpy as np
from PIL import Image

from app.services.volume_metadata_service import volume_metadata_service


def test_orientation_detected_from_filename_axial():
    metadata = volume_metadata_service.parse("C:/tmp/patient_axial_slice.png")
    assert metadata["orientation"] == "axial"
    assert metadata["orientation_confidence"] >= 0.7


def test_orientation_detected_from_filename_sagittal():
    metadata = volume_metadata_service.parse("C:/tmp/case_sagittal_101.jpg")
    assert metadata["orientation"] == "sagittal"
    assert metadata["orientation_confidence"] >= 0.7


def test_orientation_default_when_unknown():
    metadata = volume_metadata_service.parse("C:/tmp/scan_unknown.png")
    assert metadata["orientation"] == "axial"
    assert metadata["orientation_certain"] is False


def test_orientation_detected_from_real_axial_sample():
    sample = Path(__file__).resolve().parents[1] / "media" / "scans" / "MRI-20260408-158096.jpg"
    metadata = volume_metadata_service.parse(str(sample))
    assert metadata["orientation"] == "axial"
    assert metadata["orientation_confidence"] >= 0.65


def test_orientation_detected_from_real_sagittal_sample():
    sample = Path(__file__).resolve().parents[1] / "media" / "scans" / "MRI-20260408-1727d2.jpg"
    metadata = volume_metadata_service.parse(str(sample))
    assert metadata["orientation"] == "sagittal"
    assert metadata["orientation_confidence"] >= 0.65


def test_orientation_detected_from_real_coronal_sample():
    sample = Path(__file__).resolve().parents[1] / "media" / "scans" / "MRI-20260408-b79958.jpg"
    metadata = volume_metadata_service.parse(str(sample))
    assert metadata["orientation"] == "coronal"
    assert metadata["orientation_confidence"] >= 0.65


def test_orientation_detected_for_axial_slice_with_orbits_and_lesion(tmp_path: Path):
    height, width = 320, 240
    yy, xx = np.mgrid[0:height, 0:width]
    cx, cy = width / 2, height / 2 + 16

    skull = (((xx - cx) / 78.0) ** 2 + ((yy - cy) / 110.0) ** 2) <= 1.0
    brain = (((xx - cx) / 68.0) ** 2 + ((yy - cy) / 96.0) ** 2) <= 1.0
    left_orbit = (((xx - (cx - 34.0)) / 18.0) ** 2 + ((yy - 44.0) / 14.0) ** 2) <= 1.0
    right_orbit = (((xx - (cx + 34.0)) / 18.0) ** 2 + ((yy - 44.0) / 14.0) ** 2) <= 1.0
    ventricle = (((xx - cx) / 9.0) ** 2 + ((yy - 122.0) / 48.0) ** 2) <= 1.0
    lesion = (((xx - (cx + 28.0)) / 24.0) ** 2 + ((yy - 214.0) / 34.0) ** 2) <= 1.0

    arr = np.full((height, width), 5, dtype=np.uint8)
    arr[skull] = 158
    arr[brain] = 98
    arr[left_orbit | right_orbit] = 226
    arr[ventricle] = 40
    arr[lesion] = 245
    arr[:16, :] = 0
    arr[:, :10] = 0
    arr[:, width - 10 :] = 0

    path = tmp_path / "axial_orbit_slice.png"
    Image.fromarray(arr).save(path)

    metadata = volume_metadata_service.parse(str(path))

    assert metadata["orientation"] == "axial"
    assert metadata["orientation_confidence"] >= 0.7
