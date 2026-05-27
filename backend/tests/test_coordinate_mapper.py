from app.services.coordinate_mapper import coordinate_mapper


def test_axial_mapping():
    result = coordinate_mapper.map_bbox_to_world(
        orientation="axial",
        bbox={"x": 10, "y": 20, "width": 20, "height": 10},
        slice_index=5,
        spacing_xyz=[1, 1, 2],
        origin_xyz=[0, 0, 10],
    )
    assert result["tumor_center_3d"] == [20.0, 25.0, 20.0]


def test_sagittal_mapping():
    result = coordinate_mapper.map_bbox_to_world(
        orientation="sagittal",
        bbox={"x": 10, "y": 20, "width": 20, "height": 10},
        slice_index=5,
        spacing_xyz=[2, 1, 1],
        origin_xyz=[10, 0, 0],
    )
    assert result["tumor_center_3d"] == [20.0, 20.0, 25.0]


def test_coronal_mapping():
    result = coordinate_mapper.map_bbox_to_world(
        orientation="coronal",
        bbox={"x": 10, "y": 20, "width": 20, "height": 10},
        slice_index=5,
        spacing_xyz=[1, 2, 1],
        origin_xyz=[0, 10, 0],
    )
    assert result["tumor_center_3d"] == [20.0, 20.0, 25.0]
