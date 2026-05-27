"""Tumor mesh generation from 2D detection results.

Generates organic, deformed tumor shapes based on 2D bounding box coordinates.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from scipy import ndimage as ndi


class TumorMeshService:
    """Generates deformed ellipsoid tumor mesh from 2D detection coordinates.
    
    Workflow:
    1. Convert 2D bbox (image space) → normalized coordinates (0-1)
    2. Map normalized coords → 3D brain space (-1 to 1)
    3. Generate ellipsoid at 3D position
    4. Apply organic deformation (simplex noise pattern)
    5. Smooth and decimate mesh
    """

    @staticmethod
    def _normalize_2d_coords(
        bbox: dict[str, Any],
        img_width: int,
        img_height: int,
    ) -> tuple[float, float]:
        """Convert 2D bounding box center to normalized image coordinates (0-1).
        
        Args:
            bbox: {'x': int, 'y': int, 'width': int, 'height': int}
            img_width: Image width in pixels
            img_height: Image height in pixels
        
        Returns:
            (norm_x, norm_y) in range [0, 1]
        """
        x = float(bbox.get("x", 0))
        y = float(bbox.get("y", 0))
        width = float(bbox.get("width", img_width))
        height = float(bbox.get("height", img_height))
        
        center_x = (x + width / 2.0) / max(1, img_width)
        center_y = (y + height / 2.0) / max(1, img_height)
        
        return (
            np.clip(float(center_x), 0.0, 1.0),
            np.clip(float(center_y), 0.0, 1.0),
        )

    @staticmethod
    def _map_to_3d_brain_space(
        norm_x: float,
        norm_y: float,
        brain_bounds: dict[str, list[float]],
    ) -> tuple[float, float, float]:
        """Map normalized 2D image coordinates to 3D brain space.
        
        Mapping strategy:
        - norm_x (0-1) → X brain coord (left-right hemisphere)
        - norm_y (0-1) → Z brain coord (superior-inferior)
        - Y brain coord (anterior-posterior) → fixed at slight variation
        
        Args:
            norm_x: Normalized X in image space (0-1)
            norm_y: Normalized Y in image space (0-1)
            brain_bounds: {'x': [min, max], 'y': [...], 'z': [...]}
        
        Returns:
            (brain_x, brain_y, brain_z) in brain coordinate space
        """
        x_min, x_max = brain_bounds.get("x", [-0.95, 0.95])
        y_min, y_max = brain_bounds.get("y", [-1.1, 1.1])
        z_min, z_max = brain_bounds.get("z", [-0.95, 0.95])
        
        # Keep mapped center away from extreme shell so tumors land inside brain volume.
        x_margin = 0.18 * (x_max - x_min)
        y_margin = 0.22 * (y_max - y_min)
        z_margin = 0.18 * (z_max - z_min)

        x0, x1 = x_min + x_margin, x_max - x_margin
        y0, y1 = y_min + y_margin, y_max - y_margin
        z0, z1 = z_min + z_margin, z_max - z_margin

        # X: left/right hemisphere
        brain_x = x0 + norm_x * (x1 - x0)

        # Y: anterior/posterior heuristic using image Y (top slice tends superior/anterior)
        # Flip keeps image-top mapping toward higher 3D Y.
        brain_y = y1 - norm_y * (y1 - y0)

        # Z: depth heuristic with mild lateral variation to avoid all tumors on one plane.
        depth = 0.52 + 0.18 * np.sin(np.pi * (norm_x - 0.5))
        depth = float(np.clip(depth, 0.28, 0.76))
        brain_z = z0 + depth * (z1 - z0)
        
        return float(brain_x), float(brain_y), float(brain_z)

    @staticmethod
    def _create_ellipsoid(
        center: tuple[float, float, float],
        radii: tuple[float, float, float],
        subdivisions: int = 3,
    ) -> tuple[np.ndarray, np.ndarray]:
        """Create a smooth ellipsoid mesh.
        
        Args:
            center: (cx, cy, cz) in brain coordinate space
            radii: (rx, ry, rz) ellipsoid radii
            subdivisions: Icosphere subdivision level
        
        Returns:
            vertices: (N, 3) array
            faces: (M, 3) array of indices
        """
        # Create base icosphere
        phi = (1.0 + np.sqrt(5.0)) / 2.0
        verts = np.array([
            [-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0],
            [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
            [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1],
        ], dtype=np.float32)
        
        verts = verts / np.linalg.norm(verts, axis=1, keepdims=True)
        
        faces_list = [
            [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
            [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
            [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
            [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
        ]
        faces = np.array(faces_list, dtype=np.int32)
        
        # Subdivide
        for _ in range(max(0, subdivisions)):
            vertex_list: list[np.ndarray] = [v.copy() for v in verts]
            new_faces: list[list[int]] = []
            edge_dict: dict[tuple[int, int], int] = {}

            def mid(i: int, j: int) -> int:
                key = (min(i, j), max(i, j))
                if key in edge_dict:
                    return edge_dict[key]

                mp = (verts[i] + verts[j]) / 2.0
                mp = mp / np.linalg.norm(mp)
                idx = len(vertex_list)
                vertex_list.append(mp.astype(np.float32))
                edge_dict[key] = idx
                return idx

            for tri in faces:
                a, b, c = int(tri[0]), int(tri[1]), int(tri[2])
                ab = mid(a, b)
                bc = mid(b, c)
                ca = mid(c, a)
                new_faces.extend([[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]])

            verts = np.array(vertex_list, dtype=np.float32)
            faces = np.array(new_faces, dtype=np.int32)
        
        # Scale by radii (apply ellipsoid shape)
        verts[:, 0] *= float(radii[0])
        verts[:, 1] *= float(radii[1])
        verts[:, 2] *= float(radii[2])
        
        # Translate to center
        verts = verts + np.array([center[0], center[1], center[2]], dtype=np.float32)
        
        return verts.astype(np.float32), faces.astype(np.int32)

    @staticmethod
    def _apply_organic_deformation(
        vertices: np.ndarray,
        center: tuple[float, float, float],
        amplitude: float = 0.15,
        seed: int = 42,
    ) -> np.ndarray:
        """Apply organic noise deformation to tumor surface.
        
        Creates bumpy, irregular surface mimicking real tumor morphology.
        
        Args:
            vertices: (N, 3) vertex positions
            center: Ellipsoid center (used for radial deformation)
            amplitude: Deformation strength (0-1)
            seed: Random seed for reproducibility
        
        Returns:
            deformed vertices
        """
        np.random.seed(seed)
        deformed = vertices.copy()
        
        # Compute vector from center to each vertex (for radial deformation)
        relative = vertices - np.array(center, dtype=np.float32)
        distances = np.linalg.norm(relative, axis=1, keepdims=True)
        distances = np.maximum(distances, 1e-6)
        directions = relative / distances
        
        # Create layered noise-like deformation
        # Combine multiple frequencies for natural appearance
        noise = np.zeros(len(vertices))
        
        # Layer 1: Large-scale bumps
        params1 = 2.0 * np.pi * vertices / 0.5
        noise += 0.6 * np.sin(params1[:, 0]) * np.cos(params1[:, 1]) * np.sin(params1[:, 2])
        
        # Layer 2: Medium-scale ridges
        params2 = 3.0 * np.pi * vertices / 0.3
        noise += 0.3 * np.sin(params2[:, 0]) * np.cos(params2[:, 2])
        
        # Layer 3: Small-scale roughness
        params3 = 5.0 * np.pi * vertices / 0.2
        noise += 0.1 * np.sin(params3.sum(axis=1))
        
        # Normalize noise
        noise = noise - np.mean(noise)
        if np.std(noise) > 0:
            noise = noise / np.std(noise)
        
        # Apply noise as radial perturbation
        deformation = amplitude * noise
        deformed = vertices + directions * deformation[:, np.newaxis]
        
        return deformed.astype(np.float32)

    @staticmethod
    def _laplacian_smooth(
        vertices: np.ndarray,
        faces: np.ndarray,
        iterations: int = 2,
        alpha: float = 0.5,
    ) -> np.ndarray:
        """Smooth mesh using Laplacian smoothing.
        
        Args:
            vertices: (N, 3) vertex positions
            faces: (M, 3) face indices
            iterations: Number of smoothing iterations
            alpha: Smoothing factor (0-1)
        
        Returns:
            smoothed vertices
        """
        neighbors: list[set[int]] = [set() for _ in range(len(vertices))]
        
        for face in faces:
            a, b, c = int(face[0]), int(face[1]), int(face[2])
            neighbors[a].update([b, c])
            neighbors[b].update([a, c])
            neighbors[c].update([a, b])
        
        smoothed = vertices.copy()
        
        for _ in range(iterations):
            next_verts = smoothed.copy()
            for idx, neighbor_set in enumerate(neighbors):
                if neighbor_set:
                    avg = np.mean(smoothed[list(neighbor_set)], axis=0)
                    next_verts[idx] = smoothed[idx] + alpha * (avg - smoothed[idx])
            smoothed = next_verts
        
        return smoothed.astype(np.float32)

    @classmethod
    def generate_tumor_mesh(
        cls,
        bbox: dict[str, Any],
        img_width: int,
        img_height: int,
        brain_bounds: dict[str, list[float]],
        tumor_size_factor: float = 1.0,
    ) -> tuple[np.ndarray, np.ndarray]:
        """Generate a complete tumor mesh from 2D detection.
        
        Args:
            bbox: {'x', 'y', 'width', 'height'} in pixel space
            img_width: Image width
            img_height: Image height
            brain_bounds: Brain coordinate system bounds
            tumor_size_factor: Scale factor for tumor size (1.0 = standard)
        
        Returns:
            vertices: (N, 3) array
            faces: (M, 3) array
        """
        # Step 1: Normalize 2D coordinates
        norm_x, norm_y = cls._normalize_2d_coords(bbox, img_width, img_height)
        
        # Step 2: Map to 3D brain space
        brain_x, brain_y, brain_z = cls._map_to_3d_brain_space(
            norm_x, norm_y, brain_bounds
        )
        center_3d = (brain_x, brain_y, brain_z)
        
        # Step 3: Compute tumor size from bbox dimensions
        bbox_width = float(bbox.get("width", 100))
        bbox_height = float(bbox.get("height", 100))
        bbox_size = np.sqrt(bbox_width * bbox_height)
        
        # Map bbox size to 3D radii (smaller tumor)
        base_radius = 0.048 * tumor_size_factor
        size_scale = np.clip(bbox_size / 260.0, 0.35, 1.10)
        radius_3d = base_radius * size_scale
        
        # Create slightly elongated ellipsoid (more realistic)
        radii = (radius_3d * 1.06, radius_3d * 0.94, radius_3d)
        
        # Clamp tumor center inside brain bounds based on estimated radius.
        x_min, x_max = brain_bounds.get("x", [-0.95, 0.95])
        y_min, y_max = brain_bounds.get("y", [-1.1, 1.1])
        z_min, z_max = brain_bounds.get("z", [-0.95, 0.95])
        pad = radius_3d * 1.3
        center_3d = (
            float(np.clip(center_3d[0], x_min + pad, x_max - pad)),
            float(np.clip(center_3d[1], y_min + pad, y_max - pad)),
            float(np.clip(center_3d[2], z_min + pad, z_max - pad)),
        )

        # Step 4: Generate ellipsoid mesh
        vertices, faces = cls._create_ellipsoid(center_3d, radii, subdivisions=3)
        
        # Step 5: Apply organic deformation
        vertices = cls._apply_organic_deformation(vertices, center_3d, amplitude=0.09, seed=42)
        
        # Step 6: Smooth
        vertices = cls._laplacian_smooth(vertices, faces, iterations=4, alpha=0.32)
        
        return vertices.astype(np.float32), faces.astype(np.int32)


tumor_mesh_service = TumorMeshService()
