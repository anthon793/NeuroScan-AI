"""Brain model generation and management.

Provides utilities to create and cache a realistic 3D brain mesh.
The brain model is generated programmatically and cached for efficient reuse.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
from skimage import measure


class BrainModelService:
    """Generates and manages a realistic 3D brain model.
    
    The brain model is:
    - Anatomically inspired (basic lobes, hemispheres, sulci)
    - Optimized for web rendering (moderate triangle count)
    - Normalized to (-1, 1) coordinate space for easy mapping
    - Cached after first generation
    """

    def __init__(self) -> None:
        self._cache_dir = Path(__file__).resolve().parents[2] / "media" / "models"
        self._cache_dir.mkdir(parents=True, exist_ok=True)
        self._model_cache: dict[str, Any] | None = None

    def _brain_cache_path(self) -> Path:
        return self._cache_dir / "brain_model.json"

    def _brain_obj_path(self) -> Path:
        return self._cache_dir / "brain_model.obj"

    @staticmethod
    def _normalize_vertices(vertices: np.ndarray) -> np.ndarray:
        centered = vertices - np.mean(vertices, axis=0, keepdims=True)
        scale = float(np.max(np.abs(centered)))
        if scale <= 1e-6:
            return centered.astype(np.float32)
        return (centered / scale).astype(np.float32)

    @staticmethod
    def _load_obj_mesh(obj_path: Path) -> tuple[np.ndarray, np.ndarray]:
        verts: list[list[float]] = []
        faces: list[list[int]] = []

        for raw_line in obj_path.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue

            if line.startswith("v "):
                parts = line.split()
                if len(parts) >= 4:
                    verts.append([float(parts[1]), float(parts[2]), float(parts[3])])
            elif line.startswith("f "):
                parts = line.split()[1:]
                idx: list[int] = []
                for part in parts:
                    # Supports formats like: f 1 2 3 or f 1/1/1 2/2/2 3/3/3
                    token = part.split("/")[0]
                    if not token:
                        continue
                    raw_idx = int(token)
                    vertex_idx = raw_idx - 1 if raw_idx > 0 else len(verts) + raw_idx
                    idx.append(vertex_idx)

                if len(idx) < 3:
                    continue

                # Triangulate n-gons as a fan.
                for i in range(1, len(idx) - 1):
                    faces.append([idx[0], idx[i], idx[i + 1]])

        if not verts or not faces:
            raise ValueError("OBJ mesh has no vertices/faces")

        v_arr = BrainModelService._normalize_vertices(np.array(verts, dtype=np.float32))
        f_arr = np.array(faces, dtype=np.int32)

        # Keep mesh performant in browser for larger source assets.
        if len(f_arr) > 90000:
            f_arr = f_arr[::2]

        return v_arr, f_arr

    @staticmethod
    def _generate_brain_model() -> tuple[np.ndarray, np.ndarray]:
        """Generate an atlas-inspired anatomical brain mesh from an implicit field.

        The mesh is created from bilateral hemisphere volumes + cerebellum + brainstem,
        then surfaced with marching cubes to produce a more realistic silhouette.
        """
        n = 112
        x = np.linspace(-1.1, 1.1, n, dtype=np.float32)
        y = np.linspace(-1.25, 0.95, n, dtype=np.float32)
        z = np.linspace(-1.1, 1.1, n, dtype=np.float32)
        xx, yy, zz = np.meshgrid(x, y, z, indexing="ij")

        # Bilateral cerebrum with slight asymmetry and realistic proportions.
        left = ((xx + 0.28) / 0.62) ** 2 + ((yy + 0.08) / 0.78) ** 2 + (zz / 0.72) ** 2 - 1.0
        right = ((xx - 0.26) / 0.64) ** 2 + ((yy + 0.07) / 0.77) ** 2 + (zz / 0.73) ** 2 - 1.0
        cerebrum = np.minimum(left, right)

        # Longitudinal fissure: carve top-midline split so hemispheres read clearly.
        fissure = np.exp(-((xx / 0.06) ** 2 + ((yy + 0.22) / 0.52) ** 2 + (zz / 0.9) ** 2))
        cerebrum = cerebrum + 0.28 * fissure

        # Frontal-temporal-occipital shaping.
        frontal = 0.06 * np.exp(-((yy - 0.05) / 0.25) ** 2) * np.exp(-(zz / 0.85) ** 2)
        occipital = 0.08 * np.exp(-((yy + 0.55) / 0.22) ** 2) * np.exp(-((zz - 0.15) / 0.75) ** 2)
        temporal = 0.10 * np.exp(-((np.abs(xx) - 0.55) / 0.18) ** 2) * np.exp(-((yy + 0.05) / 0.38) ** 2)
        cerebrum = cerebrum + temporal - frontal + occipital

        # Cortical folds concentrated on outer cerebrum surface.
        cortex_band = np.exp(-((np.sqrt(xx**2 + zz**2) - 0.75) / 0.25) ** 2) * np.exp(-((yy + 0.05) / 0.85) ** 2)
        folds = (
            0.045 * np.sin(11.0 * xx + 7.0 * zz)
            + 0.030 * np.sin(14.0 * yy - 5.0 * zz)
            + 0.020 * np.cos(18.0 * xx * yy)
        )
        cerebrum = cerebrum + folds * cortex_band

        # Cerebellum and brainstem additions.
        cerebellum = ((xx) / 0.42) ** 2 + ((yy + 0.82) / 0.24) ** 2 + ((zz + 0.05) / 0.42) ** 2 - 1.0
        brainstem = ((xx) / 0.16) ** 2 + ((yy + 1.00) / 0.30) ** 2 + ((zz + 0.02) / 0.16) ** 2 - 1.0

        field = np.minimum(cerebrum, np.minimum(cerebellum, brainstem))

        # Marching cubes surface extraction.
        verts, faces, _, _ = measure.marching_cubes(
            field.astype(np.float32),
            level=0.0,
            spacing=(x[1] - x[0], y[1] - y[0], z[1] - z[0]),
        )

        # Shift from grid coordinates into centered world coordinates.
        verts[:, 0] += x[0]
        verts[:, 1] += y[0]
        verts[:, 2] += z[0]

        # Normalize to viewer-friendly space and orient superior direction.
        verts[:, 1] *= 1.05
        scale = float(np.max(np.abs(verts)))
        verts = verts / max(scale, 1e-6)

        # Light decimation for browser performance while preserving anatomy.
        if len(faces) > 42000:
            faces = faces[::2]

        return verts.astype(np.float32), faces.astype(np.int32)

    def get_brain_model(self, force_regenerate: bool = False) -> dict[str, Any]:
        """Get the brain model, generating if necessary.
        
        Args:
            force_regenerate: Force regeneration even if cached
        
        Returns:
            Dictionary with 'vertices' and 'faces' (as lists)
        """
        cache_path = self._brain_cache_path()
        
        obj_path = self._brain_obj_path()
        expected_source = "external-obj-mesh" if obj_path.exists() else "implicit-atlas-inspired-mesh"

        # Try loading from cache
        if not force_regenerate and cache_path.exists():
            try:
                cached = json.loads(cache_path.read_text(encoding="utf-8"))
                source = (cached.get("metadata") or {}).get("source")
                if "vertices" in cached and "faces" in cached and source == expected_source:
                    return cached
            except Exception:
                pass

        # Prefer high-quality external OBJ mesh when available.
        source = "implicit-atlas-inspired-mesh"
        model_type = "anatomical-brain-surface"
        if obj_path.exists():
            try:
                vertices, faces = self._load_obj_mesh(obj_path)
                source = "external-obj-mesh"
                model_type = "anatomical-brain-surface-obj"
            except Exception:
                vertices, faces = self._generate_brain_model()
        else:
            vertices, faces = self._generate_brain_model()
        
        payload = {
            "format": "indexed-triangles",
            "vertices": vertices.round(6).tolist(),
            "faces": faces.tolist(),
            "metadata": {
                "type": model_type,
                "coordinate_system": "normalized",
                "source": source,
                "bounds": {
                    "x": [-0.95, 0.95],
                    "y": [-1.1, 1.1],
                    "z": [-0.95, 0.95],
                },
            },
        }
        
        # Cache for future use
        cache_path.write_text(json.dumps(payload), encoding="utf-8")
        
        return payload


brain_model_service = BrainModelService()
