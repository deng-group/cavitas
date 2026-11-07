"""shapes=: solids placed by hand, each with a label if given (cavitas/studio/shapes.py, spec/figure/shapes.md)."""

import numpy as np
import pytest

from cavitas.studio.codec_blocks import _values
from cavitas.studio.shapes import SOLIDS, shape_specs


def corners(spec):
    return (_values(spec["positions"], tuple(spec["positions"]["shape"])).reshape(-1, 3),
            _values(spec["normals"], tuple(spec["normals"]["shape"])).reshape(-1, 3))


@pytest.mark.parametrize("shape", SOLIDS)
def test_each_solid_stands_at_its_centre_within_its_size_with_normals_outward(shape):
    centre = np.array([1.0, -2.0, 3.5])
    (spec,) = shape_specs({"at": centre, "shape": shape, "size": 0.4, "text": "I"})
    points, normals = corners(spec)
    assert len(points) % 3 == 0 and len(points) == len(normals)
    reach = np.linalg.norm(points - centre, axis=1)
    assert reach.max() == pytest.approx(0.4, abs=1e-6) and spec["radius"] == pytest.approx(0.4, abs=1e-6)
    faces = (points - centre).reshape(-1, 3, 3).mean(1)
    assert (np.einsum("ij,ij->i", normals.reshape(-1, 3, 3)[:, 0], faces) > 0).all()
    assert spec["text"] == "I" and spec["runs"][0]["text"] == "I"


def test_a_sphere_is_round_and_a_mesh_is_the_callers_triangles():
    (sphere,) = shape_specs({"at": (0, 0, 0), "size": 0.3})
    points, _ = corners(sphere)
    assert np.linalg.norm(points, axis=1) == pytest.approx(0.3, abs=1e-6)
    assert "text" not in sphere
    (mesh,) = shape_specs({"at": (5, 5, 5), "shape": "mesh", "vertices": [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]],
                           "faces": [[0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3]], "text": "$\\alpha$"})
    points, _ = corners(mesh)
    assert len(points) == 12 and points.min() == pytest.approx(5)


def test_every_bad_entry_is_refused_by_name():
    for entry, words in [({"shape": "cube"}, "needs at="), ({"at": (0, 0)}, "three numbers"), ({"at": (0, 0, 0), "size": 0}, "circumradius"),
                         ({"at": (0, 0, 0), "shape": "star"}, "shape= is one of"), ({"at": (0, 0, 0), "shape": "mesh"}, "needs vertices"),
                         ({"at": (0, 0, 0), "colour": "red"}, "takes at"), ({"at": (0, 0, 0), "opacity": 2}, "opacity="),
                         ({"at": (0, 0, 0), "shape": "mesh", "vertices": [[0, 0, 0]], "faces": [[0, 1, 2]]}, "names corners")]:
        with pytest.raises(ValueError, match=words):
            shape_specs(entry)


def test_a_line_is_closed_rods_between_its_ends_dashed_or_not():
    start, stop = np.array([1.0, 2.0, 3.0]), np.array([1.0, 2.0, 5.5])
    (solid,) = shape_specs({"shape": "line", "from": start, "to": stop, "width": 0.1, "label": "C···F contact"})
    (dashed,) = shape_specs({"shape": "line", "from": start, "to": stop, "style": "dashed", "dash": 0.2, "gap": 0.15})
    assert solid["line"]["pieces"] == 1 and dashed["line"]["pieces"] == round((2.5 + 0.15) / 0.35)
    assert solid["label"] == "C···F contact" and "label" not in dashed
    assert solid["center"] == pytest.approx((start + stop) / 2) and solid["radius"] == pytest.approx(1.25 + 0.05)
    for spec, width in ((solid, 0.1), (dashed, 0.1)):
        points, normals = corners(spec)
        assert len(points) == spec["line"]["pieces"] * 48 * 3
        along = points[:, 2] - start[2]
        assert along.min() == pytest.approx(0, abs=1e-5) and along.max() == pytest.approx(2.5, abs=1e-5)
        assert np.linalg.norm(points[:, :2] - start[:2], axis=1).max() == pytest.approx(width / 2, abs=1e-5)
        triangles = points.reshape(-1, 3, 3)
        faces = np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
        assert (np.einsum("ij,ij->i", faces, normals.reshape(-1, 3, 3).mean(1)) > 0).all()
    heights = np.unique(np.round(corners(dashed)[0][:, 2] - start[2], 4))
    steps = np.diff(heights)
    gaps = steps[1::2]
    assert len(heights) == 2 * dashed["line"]["pieces"] and gaps == pytest.approx(np.full(len(gaps), gaps[0]), abs=1e-4)


def test_every_bad_line_is_refused_by_name():
    line = {"shape": "line", "from": (0, 0, 0), "to": (1, 0, 0)}
    for entry, words in [({**line, "at": (0, 0, 0)}, "takes no at"), ({"shape": "line", "from": (0, 0, 0)}, "needs to="),
                         ({**line, "to": (0, 0, 0)}, "one point"), ({**line, "to": (1, 0)}, "to= is three numbers"),
                         ({**line, "style": "dotted"}, "style= is one of"), ({**line, "width": 0}, "width= is Å above 0"),
                         ({**line, "gap": "x"}, "gap= is Å above 0"), ({**line, "label": ""}, "label="),
                         ({**line, "label": r"C$\cdots$F"}, r"shapes\[0\] label=: label math \\cdots"),
                         ({"at": (0, 0, 0), "style": "dashed"}, "style belong to shape='line'"),
                         ({**line, "size": 0.3}, "takes no size")]:
        with pytest.raises(ValueError, match=words):
            shape_specs(entry)


TETRAHEDRON = {"at": (5, 5, 5), "shape": "mesh", "vertices": [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]],
               "faces": [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]]}


def test_a_mesh_keeps_the_callers_winding_is_drawn_on_both_sides_and_is_smooth_unless_asked_flat():
    (smooth,) = shape_specs(TETRAHEDRON)
    (flat,) = shape_specs({**TETRAHEDRON, "shading": "flat"})
    assert smooth["sides"] == "both" and flat["sides"] == "both" and "colors" not in smooth
    points, normals = corners(smooth)
    given = np.asarray(TETRAHEDRON["vertices"], float)[np.asarray(TETRAHEDRON["faces"]).reshape(-1)] + 5
    assert points == pytest.approx(given)
    at_origin = normals[np.all(np.isclose(points, 5), axis=1)]
    assert at_origin == pytest.approx(np.tile(at_origin[0], (len(at_origin), 1)))
    assert np.linalg.norm(normals, axis=1) == pytest.approx(1)
    _, flat_normals = corners(flat)
    assert len(np.unique(np.round(flat_normals, 6), axis=0)) == 4
    (solid,) = shape_specs({"at": (0, 0, 0), "shape": "cube"})
    assert "sides" not in solid


def test_vertex_colours_become_a_colour_a_corner_from_rgb_or_hex():
    rgb = [[0, 0, 1], [1, 0, 0], [0, 1, 0], [1, 1, 1]]
    (mesh,) = shape_specs({**TETRAHEDRON, "vertex_colors": rgb})
    colors = _values(mesh["colors"], tuple(mesh["colors"]["shape"]))
    assert colors == pytest.approx(np.asarray(rgb, float)[np.asarray(TETRAHEDRON["faces"]).reshape(-1)])
    (hexed,) = shape_specs({**TETRAHEDRON, "vertex_colors": ["#0000ff", "#f00", "#00FF00", "#ffffff"]})
    assert _values(hexed["colors"], tuple(hexed["colors"]["shape"])) == pytest.approx(colors)


def test_every_bad_mesh_key_is_refused_by_name():
    for entry, words in [({**TETRAHEDRON, "shading": "gouraud"}, "shading= is one of"),
                         ({**TETRAHEDRON, "vertex_colors": [[0, 0, 1]] * 3}, "one colour a vertex: 4 of them, not 3"),
                         ({**TETRAHEDRON, "vertex_colors": [[0, 0, 1, 1]] * 4}, "drop the alpha column"),
                         ({**TETRAHEDRON, "vertex_colors": [[0, 0, 2]] * 4}, "RGB values are in 0–1"),
                         ({**TETRAHEDRON, "vertex_colors": ["red"] * 4}, "'#rgb' or '#rrggbb'"),
                         ({**TETRAHEDRON, "vertex_colors": [[0, 0, 1]] * 4, "label": "IGM"}, "needs color="),
                         ({"at": (0, 0, 0), "shading": "flat"}, "shading belong to shape='mesh'"),
                         ({"shape": "line", "from": (0, 0, 0), "to": (1, 0, 0), "vertex_colors": []}, "takes no vertex_colors")]:
        with pytest.raises(ValueError, match=words):
            shape_specs(entry)
    (keyed,) = shape_specs({**TETRAHEDRON, "vertex_colors": [[0, 0, 1]] * 4, "label": "IGM", "color": "#2fb344"})
    assert keyed["label"] == "IGM" and keyed["color"] == "#2fb344"
