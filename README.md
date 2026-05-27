# NeuroScan AI

NeuroScan AI is a full-stack brain MRI analysis platform for uploading scans, running tumor detection, reviewing model output, generating reports, and managing clinical dashboard workflows.

The project currently includes a React + TypeScript frontend and a FastAPI backend with YOLO-based MRI detection, explainability output, orientation handling, 3D visualization support, patient records, reports, users, notifications, and system settings.

## Features

- Brain MRI upload and scan review workflow
- YOLO-powered tumor detection using `backend/best.pt`
- Detection confidence, tumor type, bounding box, annotated image, and review recommendations
- Explainability artifacts for detection review
- 3D visualization and reconstruction endpoints for scan/tumor context
- Patient records with scan history and notes
- Report generation and report download endpoints
- Role-based access for Super Admin, Radiologist, and Researcher users
- Dashboard analytics for scan totals, tumor distribution, weekly activity, and pending reviews
- Auth flow with JWT tokens, refresh tokens, protected routes, and mock-login fallback when the API is unavailable
- Admin tools for users and system settings

## Tech Stack

### Frontend

- React 18
- TypeScript
- Vite
- Tailwind CSS
- React Router
- Axios
- Recharts
- React Icons
- Three.js / VTK.js for 3D views
- PDF.js for report previews

### Backend

- FastAPI
- Pydantic / Pydantic Settings
- Uvicorn
- Python Jose / Passlib
- Ultralytics YOLO
- Pillow, NumPy, SciPy, scikit-image
- pydicom and nibabel for medical imaging metadata
- ReportLab for PDF report generation
- Google GenAI integration hooks for optional narrative assistance

## Project Structure

```text
neuroscan-ai/
|-- backend/
|   |-- app/
|   |   |-- core/              # Auth dependencies and security helpers
|   |   |-- routers/           # FastAPI routers
|   |   |-- schemas/           # Pydantic request/response schemas
|   |   |-- services/          # Detection, scan storage, 3D, reports, validation
|   |   |-- config.py          # Backend settings loaded from backend/.env
|   |   `-- main.py            # FastAPI app entry point
|   |-- tests/                 # Backend unit tests
|   |-- best.pt                # YOLO model weights
|   |-- requirements.txt
|   `-- wsgi.py
|-- public/
|   `-- models/                # Static 3D model assets used by the frontend
|-- src/
|   |-- api/                   # Axios client, services, and API types
|   |-- components/            # Auth, layout, and reusable UI components
|   |-- context/               # Auth context
|   |-- data/                  # Mock data and navigation config
|   |-- hooks/                 # API/service hooks
|   |-- pages/                 # Public and dashboard pages
|   |-- types/                 # Shared frontend types
|   `-- utils/                 # Frontend utilities
|-- .env.example               # Frontend environment template
|-- package.json
|-- tailwind.config.js
|-- tsconfig*.json
`-- vite.config.ts
```

## Prerequisites

- Node.js 18 or newer
- npm 9 or newer
- Python 3.12 recommended
- Git

For real detection, keep the YOLO weights file available at `backend/best.pt` or configure `YOLO_MODEL_PATH` in `backend/.env`.

## Frontend Setup

```bash
npm install
copy .env.example .env.local
npm run dev
```

The frontend runs at:

```text
http://localhost:5173
```

The default frontend API base URL is:

```text
http://localhost:8000/api/v1
```

Change it in `.env.local` with:

```env
VITE_API_BASE_URL=http://localhost:8000/api/v1
```

## Backend Setup

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

The backend runs at:

```text
http://localhost:8000
```

Interactive API docs are available at:

```text
http://localhost:8000/docs
```

## Backend Environment Variables

Backend settings are loaded from `backend/.env`. Start from `backend/.env.example`.

Important variables:

```env
APP_ENV=development
DEBUG=true
API_PREFIX=/api/v1
JWT_SECRET_KEY=change-this-secret
YOLO_MODEL_PATH=best.pt
YOLO_CONFIDENCE_THRESHOLD=0.25
YOLO_IMAGE_SIZE=640
YOLO_DEVICE=
YOLO_HALF_PRECISION=false
YOLO_WARMUP_ENABLED=true
EXPLAINABILITY_MAX_DIMENSION=768
SEGMENTATION_MODEL_PATH=models/segmentation_3d.pt
GEMINI_API_KEY=
```

Use a strong `JWT_SECRET_KEY` outside local development. Do not commit real `.env` files or API keys.

## Available Frontend Routes

- `/` - Landing page
- `/login` - Sign in
- `/access-denied` - Authorization fallback
- `/dashboard` - Overview
- `/dashboard/upload` - Upload MRI
- `/dashboard/scan-logs` - Scan history and review
- `/dashboard/training` - Model training page
- `/dashboard/datasets` - Dataset manager
- `/dashboard/metrics` - Evaluation metrics
- `/dashboard/reports` - Reports
- `/dashboard/patients` - Patient records
- `/dashboard/users` - User management
- `/dashboard/settings` - System settings
- `/dashboard/profile` - Profile settings

## Roles

- `super_admin` - Full dashboard, model, user, patient, and settings access
- `radiologist` - Uploads, scan review, reports, and dashboard access
- `researcher` - Dashboard, scan logs, reports, and metrics access

When the backend is unavailable, the frontend can fall back to mock users from `src/data/mockData.ts` for local UI testing.

Example mock credentials:

```text
admin@neuroscan.ai / admin123
radiologist@neuroscan.ai / radio123
researcher@neuroscan.ai / research123
```

## Backend API Areas

All API routes are mounted under `/api/v1` by default.

- `/auth` - login, logout, current user, refresh, password flows
- `/dashboard` - stats, weekly activity, tumor distribution
- `/scans` - upload, list, detection, orientation review, 3D visualization, generated artifacts
- `/reports` - report list, generation, status, download, deletion
- `/patients` - patient records, notes, scan history, export
- `/users` - admin user management
- `/notifications` - notification list, unread count, read state, deletion
- `/settings` - system settings and system info

## Scripts

```bash
npm run dev      # Start Vite development server
npm run build    # Type-check and build frontend
npm run preview  # Preview production frontend build
```

Backend tests:

```bash
cd backend
python -m pytest
```

## GitHub Readiness Notes

The repository should track source code, config templates, package manifests, model/static assets that are intentionally part of the project, and README files.

The following should stay untracked:

- `node_modules/`
- `dist/`
- `.venv/` and other virtual environments
- `.env`, `.env.local`, `backend/.env`
- Python cache files
- pytest cache/temp files
- backend runtime database files
- generated scan media, report files, visualization JSON, and uploaded patient images
- local Codex/tool scratch folders
- non-README Markdown notes, because `.gitignore` is configured to ignore `*.md` except README files

## Deployment Notes

Frontend deployment can target any static host after:

```bash
npm run build
```

Backend deployment should run the FastAPI app with production environment variables, a strong JWT secret, proper CORS restrictions, and persistent storage for any runtime data that should survive restarts.

No GitHub Actions workflows are currently required for this project.

## License

This project is licensed under the MIT License. See `LICENSE` for details.
