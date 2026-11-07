"""A mesh placed by hand, as pictures draw it: both sides, back to front when translucent, smooth, coloured per vertex.

Counted in pixels (spec/figure/shapes.md). The scene is a folded sheet in front of an opaque red ball: a lower square
6 Å across and, 1 Å above it, a square over its right two thirds, joined along their right edges, so the left third of
the picture crosses one layer and the right two thirds cross two.
"""

import io

import numpy as np
import pytest

GREEN = "#2fb344"
SIZE = 240


def _square(x0, x1, y0, y1, z, steps):
    xs = np.linspace(x0, x1, steps + 1)
    ys = np.linspace(y0, y1, steps + 1)
    points = np.array([[x, y, z] for y in ys for x in xs])
    faces = []
    for row in range(steps):
        for column in range(steps):
            corner = row * (steps + 1) + column
            faces.append([corner, corner + 1, corner + steps + 2])
            faces.append([corner, corner + steps + 2, corner + steps + 1])
    return points, np.array(faces)


def folded_sheet():
    """Two squares 1 Å apart and the strip that folds one into the other, as one mesh."""
    lower, lower_faces = _square(2, 8, 2, 8, 5, 12)
    upper, upper_faces = _square(4, 8, 2, 8, 6, 8)
    fold = np.array([[8, 2, 5], [8, 8, 5], [8, 8, 6], [8, 2, 6]], float)
    points = np.vstack([lower, upper, fold])
    faces = np.vstack([lower_faces, upper_faces[:, ::-1] + len(lower), np.array([[0, 1, 2], [0, 2, 3]]) + len(lower) + len(upper)])
    return points, faces


def picture(shapes, angles=(0, 0, 0)):
    import cavitas
    from ase import Atoms
    from PIL import Image

    # Two atoms at opposite corners of the cell frame every picture alike, whichever shapes it holds.
    host = Atoms("H2", positions=[[0, 0, 0], [10, 10, 10]], cell=np.eye(3) * 10, pbc=False)
    with cavitas.stills(host, size=(SIZE, SIZE), cavities=[], shapes=shapes, camera_angles=angles, camera_zoom=1,
                        background_color="#ffffff", show_unit_cell=False) as page:
        png = page.still(density=1, axes=False, transparent=False, crop=False)
    return np.asarray(Image.open(io.BytesIO(png)).convert("RGB"), dtype=float)


def mesh(points, faces, **keys):
    """A mesh shape whose corners stand at ``points`` (cartesian Å), placed at their middle so the picture frames it."""
    middle = (points.min(axis=0) + points.max(axis=0)) / 2
    return {"shape": "mesh", "at": tuple(middle), "vertices": (points - middle).tolist(), "faces": faces.tolist(), **keys}


BALL = {"at": (5, 5, 3), "size": 1.2, "color": "#d1495b"}
FAINT = {"color": "#ffffff", "opacity": 0.001}
PARTS = ("ball", "sheet", "lower", "upper")


def scene(drawn, faces_reversed=False):
    """The ball, the sheet and each square alone, every picture holding all four so that all are framed alike: those
    not named in ``drawn`` at an opacity no pixel can show."""
    points, faces = folded_sheet()
    sheet = faces[::-1] if faces_reversed else faces
    parts = {"ball": BALL, "sheet": mesh(points, sheet), "lower": mesh(points, faces[:288]), "upper": mesh(points, faces[288:288 + 128])}
    shapes = []
    for name in PARTS:
        shapes.append({**parts[name], **drawn.get(name, FAINT)})
    return shapes


def masks(angles):
    """Where each part stands on the picture: the pixels it darkens, drawn opaque black alone."""
    empty = (picture(scene({}), angles) < 200).any(axis=2)
    drawn = {}
    for name in PARTS:
        drawn[name] = (picture(scene({name: {"color": "#000000", "opacity": 1}}), angles) < 200).any(axis=2) & ~empty
    return drawn


def counts(angles, faces_reversed=False):
    sheet = {"color": GREEN, "opacity": 0.5}
    seen = picture(scene({"ball": BALL, "sheet": sheet}, faces_reversed), angles)
    alone = picture(scene({"sheet": sheet}, faces_reversed), angles)
    where = masks(angles)
    blank = (seen > 250).all(axis=2) & where["sheet"]
    green = seen[..., 1] - np.maximum(seen[..., 0], seen[..., 2])
    single = where["lower"] & ~where["upper"] & ~where["ball"]
    double = where["lower"] & where["upper"] & ~where["ball"]
    under = where["ball"] & where["lower"] & where["upper"]
    return {"blank in sheet": int(blank.sum()), "sheet": int(where["sheet"].sum()),
            "green one layer": float(green[single].mean()), "green two layers": float(green[double].mean()),
            "ball under two layers": float(np.abs(seen - alone).sum(axis=2)[under].mean()) if under.any() else 0.0,
            "picture": seen}


@pytest.mark.heavy
@pytest.mark.parametrize("angles", [(0, 0, 0), (180, 0, 0)])
def test_a_translucent_folded_sheet_is_whole_layered_and_shows_what_is_behind_from_either_side(chromium, angles):
    seen = counts(angles)
    assert seen["sheet"] > 2000
    assert seen["blank in sheet"] == 0
    assert seen["green two layers"] > seen["green one layer"] + 5
    if angles == (0, 0, 0):
        assert seen["ball under two layers"] > 30


@pytest.mark.heavy
@pytest.mark.parametrize("angles", [(0, 0, 0), (180, 0, 0), (60, 30, 0)])
def test_the_order_the_faces_are_given_in_does_not_change_the_picture(chromium, angles):
    given = counts(angles)
    turned = counts(angles, faces_reversed=True)
    differing = (np.abs(given["picture"] - turned["picture"]).max(axis=2) > 2).sum()
    # Only along the fold, where two triangles meet edge on and the middle of each is as near as the other's.
    assert differing < 0.01 * given["sheet"]


def _sphere(steps=12):
    theta = np.linspace(0, np.pi, steps + 1)
    phi = np.linspace(0, 2 * np.pi, 2 * steps, endpoint=False)
    points = [[0, 0, 1]]
    for t in theta[1:-1]:
        for p in phi:
            points.append([np.sin(t) * np.cos(p), np.sin(t) * np.sin(p), np.cos(t)])
    points.append([0, 0, -1])
    ring = len(phi)
    faces = []
    for k in range(ring):
        faces.append([0, 1 + k, 1 + (k + 1) % ring])
    for band in range(steps - 2):
        for k in range(ring):
            a = 1 + band * ring + k
            b = 1 + band * ring + (k + 1) % ring
            faces.append([a, a + ring, b + ring])
            faces.append([a, b + ring, b])
    last = len(points) - 1
    for k in range(ring):
        faces.append([last, last - ring + (k + 1) % ring, last - ring + k])
    return 3 * np.array(points) + 5, np.array(faces)


def _steps_across(seen):
    """The largest jump in brightness between neighbouring pixels inside the ball, away from its rim."""
    shade = seen.sum(axis=2)
    inside = (seen < 250).any(axis=2)
    core = inside.copy()
    for shift in (-3, 3):
        core &= np.roll(inside, shift, axis=0) & np.roll(inside, shift, axis=1)
    jumps = np.abs(np.diff(shade, axis=1))[core[:, 1:] & core[:, :-1]]
    return float(np.percentile(jumps, 99))


@pytest.mark.heavy
def test_a_smooth_mesh_shows_no_step_at_its_edges_and_a_flat_one_does(chromium):
    points, faces = _sphere()
    smooth = _steps_across(picture([mesh(points, faces, color="#8899aa")]))
    flat = _steps_across(picture([mesh(points, faces, color="#8899aa", shading="flat")]))
    assert 2 * smooth < flat


@pytest.mark.heavy
def test_vertex_colours_blend_across_each_triangle(chromium):
    points, faces = _square(2, 8, 2, 8, 5, 1)
    seen = picture([mesh(points, faces, vertex_colors=[[0, 0, 1], [1, 0, 0], [0, 0, 1], [1, 0, 0]])])
    sheet = seen.max(axis=2) - seen.min(axis=2) > 60
    rows = np.where(sheet.any(axis=1))[0]
    middle_row = (rows[0] + rows[-1]) // 2
    columns = np.where(sheet[middle_row])[0][3:-3]
    row = seen[middle_row]
    red_share = row[columns, 0] / np.maximum(row[columns, 0] + row[columns, 2], 1)
    assert red_share[0] < 0.2 and red_share[-1] > 0.8 or red_share[0] > 0.8 and red_share[-1] < 0.2
    assert np.abs(np.diff(red_share)).max() < 0.05
    middle = red_share[len(red_share) // 2]
    assert 0.35 < middle < 0.65
