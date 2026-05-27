# NeuroScan FastAPI Backend

This backend is scaffolded from `API_DOCUMENTATION.md` and intentionally excludes endpoints for:
- Training
- Datasets
- Models / Evaluation Metrics

## Included Router Groups
- `auth`
- `dashboard`
- `scans` (with YOLO detection using `best.pt`)
- `reports`
- `users`
- `patients`
- `notifications`
- `settings`

## Run Locally

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

## YOLO Model

The detection service loads model weights from:
- `backend/best.pt`

You can change this path via `.env` with `YOLO_MODEL_PATH`.

Detection speed can also be tuned in `.env`:
- `YOLO_IMAGE_SIZE=640` keeps inference bounded; lower values are faster, higher values may improve small-region sensitivity.
- `YOLO_DEVICE=` lets Ultralytics auto-select. Set `0` for the first CUDA GPU when available.
- `YOLO_HALF_PRECISION=false` can be set to `true` on compatible CUDA GPUs.
- `YOLO_WARMUP_ENABLED=true` performs a small startup inference so the first real scan avoids model cold-start.
- `EXPLAINABILITY_MAX_DIMENSION=768` caps attribution-map rendering work after detection.
