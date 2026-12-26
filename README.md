# NeuroScan AI

NeuroScan AI is a web application for reviewing brain MRI scans and documenting model findings. Users can upload scans, inspect regions flagged by a YOLO tumor detection model, and generate PDF reports. The dashboard tracks scan volume, detection categories, and pending reviews.

> **Intended use**
> Treat model predictions and visualizations as aids for review. They do not establish a diagnosis. Use de-identified sample data for local development.

## Scan review workflow

1. **Upload a scan.** Submit an MRI image and check its orientation.
2. **Review detections.** Inspect the annotated image, bounding boxes, predicted tumor types, and confidence scores. Explore the available explanation images and 3D views.
3. **Document findings.** Generate a PDF report, preview it in the dashboard, and download a copy.

## Local setup

Use Node.js 22.13 or later, npm, and Python 3.12. The following commands use PowerShell. Open two terminals at the project root, one for each service. The setup commands preserve existing environment files.

### 1. Start the API

```powershell
Set-Location backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

Open [the API root](http://localhost:8000/) to confirm that the server is running. The [interactive API documentation](http://localhost:8000/docs) lists endpoints, request schemas, and response examples.

### 2. Start the web application

In the second terminal, run the following commands from the project root.

```powershell
npm ci
if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }
npm run dev
```

Open [the sign-in page](http://localhost:5173/login). To try the scan review workflow, use the local radiologist account with `radiologist@neuroscan.ai` and password `radio123`.

If the API is unavailable, the frontend can use [mock accounts](src/data/mockData.ts) for interface testing. A mock session cannot authorize API requests. Once the API is running, sign out and sign back in.

## Dashboard access

All three roles can view the dashboard, scan logs, reports, and their own profile. Additional pages depend on the signed-in user's role.

| Role | Additional pages |
| --- | --- |
| Radiologist | Scan upload |
| Researcher | Evaluation metrics |
| Super administrator | Scan upload, evaluation metrics, training, datasets, patient records, user management, and system settings |

## Configuration

The frontend reads `.env.local` at the project root. The API reads `backend/.env`. See the [frontend template](.env.example) and [backend template](backend/.env.example) for all available settings. Restart the affected service after editing its environment file.

| Setting | Purpose |
| --- | --- |
| `VITE_API_BASE_URL` | Frontend API address. Defaults to `http://localhost:8000/api/v1`. |
| `API_PREFIX` | Backend route prefix. Keep the default `/api/v1` in sync with the frontend address. |
| `JWT_SECRET_KEY` | Secret used to sign authentication tokens. Replace the template value with a private, randomly generated secret. |
| `YOLO_MODEL_PATH` | Path to the detection weights. The default `best.pt` resolves to `backend/best.pt`. |
| `YOLO_CONFIDENCE_THRESHOLD` | Minimum confidence for detections. Defaults to `0.25`. |
| `SEGMENTATION_MODEL_PATH` | Path to the 3D segmentation weights. Defaults to `models/segmentation_3d.pt` relative to `backend/`. |
| `GEMINI_API_KEY` | Optional server-side key for report narrative assistance. |

Keep secrets in the backend environment. Vite exposes variables prefixed with `VITE_` to the browser.

## Architecture

| Component | Implementation |
| --- | --- |
| [Web application](src/) | React, TypeScript, Vite, and Tailwind CSS |
| [API client](src/api/) | Axios services and TypeScript definitions |
| [API routes](backend/app/routers/) | FastAPI endpoints for authentication, scans, reports, patients, analytics, notifications, and administration |
| [Backend services](backend/app/services/) | Ultralytics YOLO for detection, NumPy and SciPy for image processing, and ReportLab for PDF generation |
| [API schemas](backend/app/schemas/) | Pydantic request and response models |

## Development commands

| Command | Working directory | Purpose |
| --- | --- | --- |
| `npm run build` | Project root | Type-check the frontend and build static assets in `dist/`. |
| `npm run preview` | Project root | Preview the latest frontend build locally. |
| `.\.venv\Scripts\python.exe -m pytest` | `backend/` | Run the backend test suite. |

## Deployment considerations

Serve the contents of `dist/` from a static host configured to route dashboard URLs to `index.html`. Set `VITE_API_BASE_URL` before building so the browser connects to the deployed API.

Before exposing the API, disable debug mode, replace the development credentials and signing secret, and restrict the [CORS configuration](backend/app/main.py) to trusted origins. Configure persistent storage for scans, generated reports, and application records.

## License

NeuroScan AI is distributed under the [MIT License](LICENSE).
