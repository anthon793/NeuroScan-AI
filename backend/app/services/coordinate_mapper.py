from __future__ import annotations

from typing import Any


class CoordinateMapper:
    @staticmethod
    def _safe_bbox_center(bbox: dict[str, Any]) -> tuple[float, float]:
        x = float(bbox.get("x", 0.0))
        y = float(bbox.get("y", 0.0))
        w = float(bbox.get("width", 0.0))
        h = float(bbox.get("height", 0.0))
        return x + (w / 2.0), y + (h / 2.0)

    def map_bbox_to_world(
        self,
        *,
        orientation: str,
        bbox: dict[str, Any],
        slice_index: int | None,
        spacing_xyz: list[float] | tuple[float, float, float] | None,
        origin_xyz: list[float] | tuple[float, float, float] | None,
        volume_shape: list[int] | tuple[int, int, int] | None = None,
        image_size: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        spacing = spacing_xyz or [1.0, 1.0, 1.0]
        origin = origin_xyz or [0.0, 0.0, 0.0]
        shape = list(volume_shape or [0, 0, 0])
        cx, cy = self._safe_bbox_center(bbox)
        img_w = float((image_size or {}).get("width") or 0.0)
        img_h = float((image_size or {}).get("height") or 0.0)

        if shape[0] <= 0:
            shape[0] = int(img_w) if img_w > 0 else 256
        if shape[1] <= 0:
            shape[1] = int(img_h) if img_h > 0 else 256
        if shape[2] <= 0:
            shape[2] = 128

        sidx = float(slice_index if slice_index is not None else shape[2] // 2)

        if img_w > 0:
            cx = (cx / img_w) * shape[0]
        if img_h > 0:
            cy = (cy / img_h) * shape[1]

        if orientation == "sagittal":
            voxel = [sidx, cx, cy]
        elif orientation == "coronal":
            voxel = [cx, sidx, cy]
        else:
            voxel = [cx, cy, sidx]

        voxel = [
            max(0.0, min(voxel[0], float(shape[0] - 1))),
            max(0.0, min(voxel[1], float(shape[1] - 1))),
            max(0.0, min(voxel[2], float(shape[2] - 1))),
        ]

        world = [
            float(origin[0]) + (voxel[0] * float(spacing[0])),
            float(origin[1]) + (voxel[1] * float(spacing[1])),
            float(origin[2]) + (voxel[2] * float(spacing[2])),
        ]
        return {
            "tumor_center_3d": world,
            "tumor_points_3d": [world],
            "volume_shape": shape,
        }


coordinate_mapper = CoordinateMapper()
