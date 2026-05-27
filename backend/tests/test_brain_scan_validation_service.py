from pathlib import Path

import numpy as np
from PIL import Image

from app.services.brain_scan_validation_service import brain_scan_validation_service


def test_rejects_colorful_non_brain_image(tmp_path: Path):
    width, height = 220, 180
    arr = np.zeros((height, width, 3), dtype=np.uint8)
    arr[:, : width // 2, 0] = 255
    arr[:, width // 2 :, 2] = 255
    path = tmp_path / "photo_like.png"
    Image.fromarray(arr).save(path)

    result = brain_scan_validation_service.validate(str(path))

    assert result.is_brain_scan is False
    assert "brain mri scan" in result.reason.lower() or "brain scan" in result.reason.lower()


def test_accepts_brain_like_grayscale_slice(tmp_path: Path):
    height, width = 256, 256
    yy, xx = np.mgrid[0:height, 0:width]
    cx, cy = width / 2, height / 2
    ellipse = (((xx - cx) / 78.0) ** 2 + ((yy - cy) / 96.0) ** 2) <= 1.0
    core = (((xx - cx) / 56.0) ** 2 + ((yy - cy) / 70.0) ** 2) <= 1.0
    arr = np.full((height, width), 12, dtype=np.uint8)
    arr[ellipse] = 118
    arr[core] = 182
    arr[:, width // 2 - 2: width // 2 + 2] = np.maximum(arr[:, width // 2 - 2: width // 2 + 2], 160)
    path = tmp_path / "brain_like.png"
    Image.fromarray(arr).save(path)

    result = brain_scan_validation_service.validate(str(path))

    assert result.is_brain_scan is True
    assert result.metrics["brain_score"] >= 0.4


def test_accepts_brain_slice_with_large_dark_background_and_asymmetry(tmp_path: Path):
    height, width = 320, 320
    yy, xx = np.mgrid[0:height, 0:width]
    cx, cy = width / 2, height / 2

    skull = (((xx - cx) / 70.0) ** 2 + ((yy - cy) / 102.0) ** 2) <= 1.0
    brain = (((xx - cx) / 58.0) ** 2 + ((yy - cy) / 88.0) ** 2) <= 1.0
    lesion = (((xx - (cx - 12.0)) / 18.0) ** 2 + ((yy - (cy - 60.0)) / 14.0) ** 2) <= 1.0

    arr = np.full((height, width), 4, dtype=np.uint8)
    arr[skull] = 160
    arr[brain] = 110
    arr[lesion] = 245
    arr[:, :28] = 0
    arr[:, width - 28 :] = 0

    path = tmp_path / "brain_dark_frame.png"
    Image.fromarray(arr).save(path)

    result = brain_scan_validation_service.validate(str(path))

    assert result.is_brain_scan is True
    assert result.metrics["rescued_mri_like"] in {0.0, 1.0}


def test_accepts_axial_slice_with_orbits_and_large_lesion(tmp_path: Path):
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

    path = tmp_path / "brain_orbits_axial.png"
    Image.fromarray(arr).save(path)

    result = brain_scan_validation_service.validate(str(path))

    assert result.is_brain_scan is True
    assert result.metrics["orbital_pair_score"] > 0.0


def test_accepts_brain_slice_that_nearly_fills_frame(tmp_path: Path):
    height, width = 256, 256
    yy, xx = np.mgrid[0:height, 0:width]
    cx, cy = width / 2, height / 2

    skull = (((xx - cx) / 118.0) ** 2 + ((yy - cy) / 122.0) ** 2) <= 1.0
    brain = (((xx - cx) / 108.0) ** 2 + ((yy - cy) / 112.0) ** 2) <= 1.0
    ventricle = (((xx - cx) / 10.0) ** 2 + ((yy - cy) / 46.0) ** 2) <= 1.0
    lesion = (((xx - (cx + 28.0)) / 20.0) ** 2 + ((yy - (cy + 18.0)) / 24.0) ** 2) <= 1.0

    arr = np.full((height, width), 6, dtype=np.uint8)
    arr[skull] = 162
    arr[brain] = 102
    arr[ventricle] = 44
    arr[lesion] = 238

    path = tmp_path / "brain_full_frame.png"
    Image.fromarray(arr).save(path)

    result = brain_scan_validation_service.validate(str(path))

    assert result.is_brain_scan is True
    assert result.metrics["bbox_area_ratio"] > 0.9


def test_rejects_grayscale_noise_image(tmp_path: Path):
    rng = np.random.default_rng(7)
    arr = rng.integers(0, 255, size=(256, 256), dtype=np.uint8)
    path = tmp_path / "noise_like.png"
    Image.fromarray(arr).save(path)

    result = brain_scan_validation_service.validate(str(path))

    assert result.is_brain_scan is False
    assert "brain" in result.reason.lower() or "mri" in result.reason.lower()
