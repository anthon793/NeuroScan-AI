from pathlib import Path

from app.services.orientation_classifier_service import OrientationClassifierService


def test_seed_classifier_predicts_known_sample():
    service = OrientationClassifierService()
    sample = Path(__file__).resolve().parents[1] / "media" / "scans" / "MRI-20260408-1727d2.jpg"

    prediction = service.predict(sample)

    assert prediction.orientation == "sagittal"
    assert prediction.confidence > 0.7


def test_feedback_dataset_export_contains_recorded_sample(tmp_path: Path):
    image_path = Path(__file__).resolve().parents[1] / "media" / "scans" / "MRI-20260408-b79958.jpg"
    service = OrientationClassifierService()
    service._feedback_path = tmp_path / "orientation_feedback.json"

    service.record_feedback(
        scan_id="MRI-TEST-1",
        image_path=str(image_path),
        orientation="coronal",
        reviewed_by="tester",
    )

    exported = service.export_feedback_dataset()

    assert len(exported) == 1
    assert exported[0]["scan_id"] == "MRI-TEST-1"
    assert exported[0]["orientation"] == "coronal"
