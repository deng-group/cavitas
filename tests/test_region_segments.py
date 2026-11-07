import numpy as np

from cavitas.cavity.regions import Region, RegionMap
from cavitas.studio.document_regions import AREA_POINTS, region_segments


def _map(labels):
    return RegionMap(labels=labels, matrix=np.diag([10.0, 10.0, 10.0]), regions=(Region("A1", ("A1",), 1.0, 1.0),),
                     probe=0.3)


def test_a_region_cut_by_a_face_has_a_badge_and_a_footprint_for_each_piece():
    labels = np.zeros((20, 20, 20), np.uint8)
    labels[2:18, 2:18, :3] = 1
    labels[2:18, 2:18, 17:] = 1
    segments, areas = region_segments([], _map(labels))
    assert len(segments["A1"]) == 2
    assert [len(area["points"]) <= AREA_POINTS for area in areas["A1"]] == [True, True]
    near, far = areas["A1"]
    assert max(point[2] for point in near["points"]) < 2 and min(point[2] for point in far["points"]) > 8
    covered = np.array(near["points"])[:, :2]
    assert covered.min(0)[0] < 2 and covered.max(0)[0] > 8, "the footprint spans the piece, not only its badge point"


def test_a_footprint_reaches_its_neighbours():
    labels = np.zeros((40, 40, 40), np.uint8)
    labels[:, :, :20] = 1
    _segments, areas = region_segments([], _map(labels))
    (area,) = areas["A1"]
    points = np.array(area["points"])
    gaps = np.linalg.norm(points[:, None] - points[None], axis=2)
    np.fill_diagonal(gaps, np.inf)
    assert gaps.min(1).max() <= 2 * area["radius"]
