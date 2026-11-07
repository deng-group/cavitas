from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np
from pymatgen.core import Lattice, Structure
import pytest

from cavitas import Cavity
from cavitas.studio.export import (
    ExportCell,
    ExportMarker,
    ExportScene,
    _atom_color,
    _bonded_pairs,
    _build_meshes,
    _scene_primitives,
    document_scene,
    _unwrapped_geometry,
)
from cavitas import DEFAULT_BONDING
from cavitas.studio.model_files import Cylinder, Sphere, write_model
from cavitas.studio.structure_files import write_structure
from cavitas.studio.web import View


def _viewer(monkeypatch=None) -> object:
    """A viewer over a two-atom cell, for the exporter to be asked about.

    It used to be a hand-written stand-in for a py3Dmol view -- `addModel`,
    `setStyle`, `setBackgroundColor` -- because the exporter was attached to one
    and could not be reached without one. It writes from a scene now, so the
    fixture is the real viewer and the assertions below are about what leaves.
    """
    structure = Structure(Lattice.cubic(8.0), ["C", "O"], [[0.4, 0.5, 0.5], [0.6, 0.5, 0.5]])
    return View(structure, cavities=())


@pytest.mark.heavy
def test_obj_export_also_writes_material_library(monkeypatch, tmp_path) -> None:
    viewer = _viewer(monkeypatch)

    obj_path, material_path = viewer.save_model(tmp_path / "structure.obj")

    assert obj_path.read_text(encoding="utf-8").startswith("mtllib structure.mtl\n")
    assert "usemtl material_" in obj_path.read_text(encoding="utf-8")
    assert "newmtl material_" in material_path.read_text(encoding="utf-8")


def test_glb_export_writes_binary_gltf(monkeypatch, tmp_path) -> None:
    import trimesh

    viewer = _viewer(monkeypatch)

    path = viewer.save_model(tmp_path / "structure.glb")

    assert path.read_bytes()[:4] == b"glTF"
    exported = trimesh.load(path)
    assert isinstance(exported, trimesh.Scene)
    assert exported.geometry
    assert all(geometry.visual.material.metallicFactor == 0.0 for geometry in exported.geometry.values())
    assert all(geometry.visual.material.roughnessFactor == 0.72 for geometry in exported.geometry.values())


def test_html_is_not_a_viewer_export_format(monkeypatch, tmp_path) -> None:
    viewer = _viewer(monkeypatch)
    destination = tmp_path / "structure.html"

    with pytest.raises(ValueError, match="model export format must be one of"):
        viewer.save_model(destination)

    assert not destination.exists()


def test_export_palette_keeps_alf_elements_visually_distinct() -> None:
    structure = Structure(
        Lattice.cubic(10.0),
        ["Al", "C", "O", "H"],
        [[0.1, 0.1, 0.1], [0.3, 0.3, 0.3], [0.5, 0.5, 0.5], [0.7, 0.7, 0.7]],
    )

    assert [_atom_color(site) for site in structure] == [
        (64, 112, 160),
        (45, 52, 64),
        (213, 78, 65),
        (189, 199, 209),
    ]


def test_single_cell_export_unwraps_a_bond_crossing_the_periodic_boundary() -> None:
    structure = Structure(Lattice.cubic(10.0), ["C", "O"], [[0.93, 0.5, 0.5], [0.07, 0.5, 0.5]])
    bonded_pairs = _bonded_pairs(structure, DEFAULT_BONDING, None)

    coordinates, displayed_bonds, _center = _unwrapped_geometry(structure, bonded_pairs)

    assert displayed_bonds == [(0, 1)]
    assert np.linalg.norm(coordinates[1] - coordinates[0]) == pytest.approx(1.4)


@pytest.mark.heavy
def test_single_cell_alf_export_has_no_cell_spanning_bonds() -> None:
    structure = Structure.from_file(Path(__file__).parent / "data" / "Al_0co2_empty.cif")
    bonded_pairs = _bonded_pairs(structure, DEFAULT_BONDING, None)

    coordinates, displayed_bonds, _center = _unwrapped_geometry(structure, bonded_pairs)
    lengths = [np.linalg.norm(coordinates[second] - coordinates[first]) for first, second in displayed_bonds]

    assert max(lengths) < 2.0


def test_exported_cavity_id_is_a_solid_mesh_in_front_of_the_marker() -> None:
    structure = Structure(Lattice.cubic(10.0), ["Al"], [[0.0, 0.0, 0.0]])
    cavity = Cavity((0.5, 0.5, 0.5), (5.0, 5.0, 5.0), 2.5, 0, "A1")
    scene = ExportScene(
        structure=structure,
        cells=(ExportCell((0.0, 0.0, 0.0), 1.0),),
        guest_indices=(),
        markers=(ExportMarker(cavity, "#e63946", (0.0, 0.0, 0.0), 0.5, True),),
        show_unit_cell=False,
        complete_bonds_across_faces=False,
    )

    label = _build_meshes(scene, labels=True)[(32, 36, 42, 255)]

    assert len(label.faces) > 0
    assert label.bounds[0, 2] > cavity.cartesian_coords[2] + cavity.free_radius
    # A tag is text standing in front of a marker, so a model leaves it behind
    # unless the caller asks for it.
    assert (32, 36, 42, 255) not in _build_meshes(scene)


# There were two tests here about saving a PNG from Python. They drove the
# retired renderer's canvas through an IPython `Javascript` call, which is the
# one thing only a live py3Dmol view could do. The panel saves its own PNG from
# the Export tab, where the framing made with the mouse actually exists, and
# `cavitas.save_frames` writes stills headlessly for a figure; both are covered
# by `test_export_views.py`.


def _marker_scene(alpha: float = 0.35, label: bool = True) -> ExportScene:
    structure = Structure(Lattice.cubic(10.0), ["Al"], [[0.0, 0.0, 0.0]])
    cavity = Cavity((0.5, 0.5, 0.5), (5.0, 5.0, 5.0), 2.5, 0, "A1")
    return ExportScene(
        structure=structure,
        cells=(ExportCell((0.0, 0.0, 0.0), 1.0),),
        guest_indices=(),
        markers=(ExportMarker(cavity, "#e63946", (0.0, 0.0, 0.0), alpha, label),),
        show_unit_cell=False,
        complete_bonds_across_faces=False,
    )


def _gltf_document(path: Path) -> dict:
    """The JSON chunk of a GLB, read without going back through trimesh."""
    import json
    import struct

    data = path.read_bytes()
    length = struct.unpack("<I", data[12:16])[0]
    return json.loads(data[20 : 20 + length])


def test_scene_primitives_are_spheres_and_cylinders(monkeypatch) -> None:
    viewer = _viewer(monkeypatch)

    primitives = _scene_primitives(document_scene(viewer.document, viewer.structure))

    assert [type(primitive) for primitive in primitives if isinstance(primitive, Sphere)] == [Sphere, Sphere]
    # One bond drawn as two rods, each half the colour of the atom it leaves.
    rods = [primitive for primitive in primitives if isinstance(primitive, Cylinder)]
    assert len(rods) == 2
    assert rods[0].color != rods[1].color


@pytest.mark.parametrize(
    ("order", "rod_count"),
    ((1, 2), (2, 4), (3, 6), (4, 4)),
)
def test_model_primitives_preserve_visible_bond_order(order: int, rod_count: int) -> None:
    structure = Structure(Lattice.cubic(8.0), ["C", "O"], [[0.4, 0.5, 0.5], [0.6, 0.5, 0.5]])
    scene = ExportScene(
        structure=structure,
        cells=(ExportCell((0.0, 0.0, 0.0), 1.0),),
        guest_indices=(),
        markers=(),
        show_unit_cell=False,
        complete_bonds_across_faces=False,
        bonds=((0, 1, (0, 0, 0)),),
        bond_orders=((0, 1, (0, 0, 0), order),),
    )

    rods = [primitive for primitive in _scene_primitives(scene) if isinstance(primitive, Cylinder)]

    assert len(rods) == rod_count
    if order == 2:
        assert len({round(rod.start[2], 6) for rod in rods}) == 2
    if order == 4:
        assert all(rod.radius == pytest.approx(scene.style.stick_radius / 2.5) for rod in rods)


def test_viewer_model_export_keeps_the_order_overlay(tmp_path) -> None:
    structure = Structure(Lattice.cubic(8.0), ["C", "O"], [[0.4, 0.5, 0.5], [0.6, 0.5, 0.5]])
    viewer = View(
        structure,
        cavities=(),
        bonds=[(0, 1, (0, 0, 0))],
        bond_orders=[(0, 1, (0, 0, 0), 3)],
    )

    path = viewer.save_model(tmp_path / "triple.glb")
    document = _gltf_document(path)

    # Two atom nodes plus six half-cylinder nodes for the three visible lanes.
    assert len(document["nodes"]) >= 8


def test_glb_export_instances_one_body_per_shape_and_colour(monkeypatch, tmp_path) -> None:
    structure = Structure(
        Lattice.cubic(12.0),
        ["C"] * 4,
        [[0.1, 0.1, 0.1], [0.2, 0.1, 0.1], [0.3, 0.1, 0.1], [0.4, 0.1, 0.1]],
    )
    viewer = View(structure, cavities=())

    path = viewer.save_model(tmp_path / "chain.glb")
    document = _gltf_document(path)

    # Four atoms and three bonds of one element: one sphere mesh, one cylinder
    # mesh, and a node for every body placed from them.
    assert len(document["meshes"]) == 2
    assert len(document["nodes"]) >= 10
    assert len(document["materials"]) == 1


def test_glb_export_writes_round_bodies(monkeypatch, tmp_path) -> None:
    import trimesh

    viewer = _viewer(monkeypatch)

    path = viewer.save_model(tmp_path / "structure.glb")
    exported = trimesh.load(path)

    spheres = [mesh for name, mesh in exported.geometry.items() if name.startswith("sphere")]
    cylinders = [mesh for name, mesh in exported.geometry.items() if name.startswith("cylinder")]
    assert spheres and cylinders
    # An icosphere at three subdivisions and a cylinder at 48 sections: the
    # exported bodies read as a sphere and a rod, not as facets.
    assert all(len(mesh.faces) >= 1280 for mesh in spheres)
    assert all(len(mesh.faces) >= 96 for mesh in cylinders)


def test_glb_export_keeps_element_colours(monkeypatch, tmp_path) -> None:
    viewer = _viewer(monkeypatch)

    path = viewer.save_model(tmp_path / "structure.glb")
    document = _gltf_document(path)

    colors = {
        tuple(round(255 * channel) for channel in material["pbrMetallicRoughness"]["baseColorFactor"][:3])
        for material in document["materials"]
    }
    assert {(45, 52, 64), (213, 78, 65)} <= colors


def test_glb_export_recreates_opacity_as_a_blended_material(tmp_path) -> None:
    path = write_model(tmp_path / "cavity.glb", _scene_primitives(_marker_scene(alpha=0.35)))
    materials = _gltf_document(path)["materials"]

    translucent = [material for material in materials if material.get("alphaMode") == "BLEND"]
    assert len(translucent) == 1
    assert translucent[0]["pbrMetallicRoughness"]["baseColorFactor"][3] == pytest.approx(89 / 255, abs=1e-3)
    # Everything solid stays solid rather than being blended along with it.
    assert all(material.get("alphaMode", "OPAQUE") == "OPAQUE" for material in materials if material not in translucent)


def test_model_export_leaves_cavity_tags_out_but_keeps_the_marker(tmp_path) -> None:
    scene = _marker_scene(alpha=0.35)

    untagged = _scene_primitives(scene)
    tagged = _scene_primitives(scene, labels=True)

    assert sum(isinstance(primitive, Sphere) for primitive in untagged) == 2
    assert not [primitive for primitive in untagged if primitive.color == (32, 36, 42, 255)]
    assert [primitive for primitive in tagged if primitive.color == (32, 36, 42, 255)]


def test_model_export_defaults_to_glb(monkeypatch, tmp_path) -> None:
    viewer = _viewer(monkeypatch)

    path = viewer.save_model(tmp_path / "structure")

    assert path == (tmp_path / "structure.glb").resolve()
    assert path.read_bytes()[:4] == b"glTF"


def test_gltf_export_writes_the_document_and_its_buffer(monkeypatch, tmp_path) -> None:
    viewer = _viewer(monkeypatch)

    written = viewer.save_model(tmp_path / "structure.gltf")

    assert written[0] == (tmp_path / "structure.gltf").resolve()
    assert b'"asset"' in written[0].read_bytes()
    assert all(path.exists() for path in written)


@pytest.mark.heavy
def test_structure_export_writes_a_format_ase_knows(monkeypatch, tmp_path) -> None:
    from ase.io import read

    viewer = _viewer(monkeypatch)

    path = write_structure(tmp_path / "structure.xyz", viewer.structure)
    atoms = read(path)

    assert path == (tmp_path / "structure.xyz").resolve()
    assert atoms.get_chemical_symbols() == ["C", "O"]
    assert atoms.get_cell().lengths() == pytest.approx([8.0, 8.0, 8.0])
    assert np.allclose(atoms.get_positions(), [[3.2, 4.0, 4.0], [4.8, 4.0, 4.0]])


def test_structure_export_carries_no_tags(monkeypatch, tmp_path) -> None:
    from ase.io import read

    viewer = _viewer(monkeypatch)

    atoms = read(write_structure(tmp_path / "structure.extxyz", viewer.structure))

    assert list(atoms.get_tags()) == [0, 0]


def test_structure_export_defaults_to_cif(monkeypatch, tmp_path) -> None:
    viewer = _viewer(monkeypatch)

    path = write_structure(tmp_path / "structure.cif", viewer.structure)

    assert path == (tmp_path / "structure.cif").resolve()
    assert "_cell_length_a" in path.read_text(encoding="utf-8")


def test_structure_export_names_the_formats_ase_can_write(monkeypatch, tmp_path) -> None:
    viewer = _viewer(monkeypatch)

    with pytest.raises(ValueError, match="ASE cannot write"):
        write_structure(tmp_path / "structure.zzz", viewer.structure)
