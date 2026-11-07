"""Writing a drawn scene out as a model or as a structure.

An :class:`ExportScene` is what a renderer has already decided: which atoms
stand where, in what colour, at what opacity, with which markers beside them.
It is built from the panel's own report (:mod:`cavitas.studio.panel_export`)
and written from here, so what leaves is what was on screen rather than a
second opinion about the same structure.

The extension decides what leaves:

``.glb`` (the default), ``.gltf``, ``.obj``
    the scene as a model — spheres as spheres and cylinders as cylinders, in
    their own colours, at their own opacity. See
    :mod:`cavitas.studio.model_files`.
anything ASE writes
    the structure as a structure — ``.cif``, ``.xyz``, ``.pdb``, ``.vasp`` and
    the rest of ASE's table. See :mod:`cavitas.studio.structure_files`.

Cavity ID tags are not part of a model. They are text held in front of a marker
so a reader can name it on screen, and a file that has to carry them says so
(``labels=True``); what a model does carry out of the drawn scene is opacity,
which is the part a viewer cannot recover for itself.

A picture is not written from here. The panel holds the live canvas and saves
its own PNG through the Export tab, which is the only place the framing made
with the mouse actually exists; :func:`cavitas.save_frames` writes stills
headlessly for a figure.
"""

from __future__ import annotations

from pathlib import Path
from collections.abc import Mapping
from typing import Any

import numpy as np

from ..bonding import DEFAULT
from ..topology import periodic_topology
from .model_files import (
    DEFAULT_MODEL_SUFFIX,  # noqa: F401 - re-exported for the split module's API
    MODEL_SUFFIXES,  # noqa: F401 - re-exported for the split module's API
    Primitive,
    meshes_by_material,
    write_model,  # noqa: F401 - re-exported for the split module's API
)
from .document import PERCEIVE_BOND_ORDERS, _bond_order_map, _stated_orders
from .export_bonds import (
    GUIDE_OFF_AXIS,  # noqa: F401 - re-exported for the split module's API
    _bond_adjacency,
    _bonded_pairs,  # noqa: F401 - re-exported for the split module's API
    _display_bond_primitives,
    _unwrapped_geometry,  # noqa: F401 - re-exported for the split module's API
    _unwrapped_geometry_details,
)
from .export_labels import _label_primitives
from .export_primitives import _atom_color, _atom_radius, _cylinder, _hex_color, _material_key, _sphere
from .export_scene import ExportCell, ExportMarker, ExportScene, ExportStyle
from .molecules import molecule_geometry, stored_geometry
from .structure_files import DEFAULT_STRUCTURE_SUFFIX, write_structure  # noqa: F401 - re-exported for the split module's API
from ..cavity.detection import Cavity


def _prepared(path: Path, default_suffix: str) -> Path:
    """The path the file is actually written to, with its directory in place."""
    if not path.suffix:
        path = path.with_suffix(default_suffix)
    path = path.expanduser().resolve()
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def _cell_edges(lattice: Any, offset: np.ndarray) -> list[tuple[np.ndarray, np.ndarray]]:
    a, b, c = lattice.matrix
    corners = (
        offset,
        offset + a,
        offset + b,
        offset + c,
        offset + a + b,
        offset + a + c,
        offset + b + c,
        offset + a + b + c,
    )
    indices = ((0, 1), (0, 2), (0, 3), (1, 4), (1, 5), (2, 4), (2, 6), (3, 5), (3, 6), (4, 7), (5, 7), (6, 7))
    return [(corners[first], corners[second]) for first, second in indices]


def _scene_primitives(scene: ExportScene, *, labels: bool = False) -> list[Primitive]:
    """Every sphere and cylinder the scene draws, in the colour it draws it.

    This is the picture, not the structure: periodic copies are separate bodies,
    each cell carries its own opacity, and a half-bond takes the colour of the
    atom it leaves. Cavity ID tags are text rather than geometry, so they are
    built only when a caller asks for them.
    """
    structure = scene.structure
    style = scene.style
    guest_indices = set(scene.guest_indices)
    atom_colors = [_atom_color(site, style.element_colors) for site in structure]
    primitives: list[Primitive] = []
    lattice = np.asarray(structure.lattice.matrix)
    topology = periodic_topology(
        structure,
        bonding=scene.bonding,
        bonds=scene.bonds,
        separate_indices=scene.guest_indices,
    )
    orders = _bond_order_map(structure, scene.bond_orders, topology)
    adjacency = _bond_adjacency(topology, orders)
    unwrap_single_cell = (
        len(scene.cells) == 1 and not scene.show_unit_cell
        if style.unwrap_single_cell is None
        else style.unwrap_single_cell
    )
    if unwrap_single_cell:
        bonded_pairs = [
            (first, second, np.asarray(image, dtype=int))
            for first, second, image in topology.bonds
            if first != second
        ]
        site_coordinates, displayed_bonds, display_center, shifts = _unwrapped_geometry_details(
            structure, bonded_pairs
        )
        geometry, copies = None, ()
    else:
        geometry = (
            molecule_geometry(
                structure,
                guest_indices=scene.guest_indices,
                boundary_tolerance=scene.boundary_molecule_tolerance,
                topology=topology,
            )
            if scene.whole_molecules
            else stored_geometry(
                structure,
                guest_indices=scene.guest_indices,
                topology=topology,
            )
        )
        site_coordinates, displayed_bonds, display_center = geometry.coordinates, list(geometry.bonds), None
        shifts = geometry.shifts
        copies = geometry.copies if scene.show_boundary_molecule_images else ()
    cells = {
        tuple(np.rint(np.linalg.solve(structure.lattice.matrix.T, cell.offset)).astype(int)): cell
        for cell in scene.cells
    }
    for cell_index, cell in cells.items():
        offset = np.asarray(cell.offset)
        # Each drawn cell carries its own molecules plus a copy of every
        # molecule reaching past one of its faces, unless the cell on the far
        # side of that face is drawn too and already shows it.
        drawn_copies = [
            (indices, np.asarray(image, dtype=int), offset + np.asarray(image) @ lattice)
            for indices, image in copies
            if tuple(cell_index[axis] + image[axis] for axis in range(3)) not in cells
        ]
        guest_alpha = 1.0 if cell.guest_alpha is None else cell.guest_alpha
        for index, site in enumerate(structure):
            guest = index in guest_indices
            alpha = guest_alpha if guest else cell.alpha
            key = _material_key(atom_colors[index], alpha)
            radius = _atom_radius(site, guest, style)
            # A scene that asked for no spheres and no sticks draws nothing, and
            # writes nothing: a zero-radius sphere is a mesh with no surface.
            if radius <= 0:
                continue
            for atom_offset in [
                offset,
                *(copy for indices, _image, copy in drawn_copies if index in indices),
            ]:
                primitives.append(_sphere(site_coordinates[index] + atom_offset, radius, key))
        for first, second in displayed_bonds:
            guest_bond = first in guest_indices and second in guest_indices
            alpha = guest_alpha if guest_bond else cell.alpha
            radius = style.guest_stick_radius if guest_bond else style.stick_radius
            # The sticks turned off, which is what a space-filling drawing is.
            if radius <= 0:
                continue
            bond_instances = [
                (offset, np.asarray(cell_index, dtype=int)),
                *(
                    (copy, np.asarray(cell_index, dtype=int) + image)
                    for indices, image, copy in drawn_copies
                    if first in indices
                ),
            ]
            for bond_offset, instance_image in bond_instances:
                first_image = shifts[first] + instance_image
                second_image = shifts[second] + instance_image
                primitives.extend(
                    _display_bond_primitives(
                        structure,
                        adjacency,
                        orders,
                        first,
                        second,
                        first_image,
                        second_image,
                        site_coordinates[first] + bond_offset,
                        site_coordinates[second] + bond_offset,
                        atom_colors[first],
                        atom_colors[second],
                        alpha,
                        radius,
                    )
                )
        if scene.show_unit_cell:
            edge_color = _material_key((85, 91, 102), cell.alpha)
            for start, end in _cell_edges(structure.lattice, offset):
                primitives.append(_cylinder(start, end, 0.025, edge_color))
    if scene.complete_bonds_across_faces and geometry is not None:
        completed_atoms: set[tuple[int, tuple[float, float, float]]] = set()
        for first, second, image in geometry.cross_bonds:
            for cell_index, cell in cells.items():
                end_index = tuple(cell_index[axis] + image[axis] for axis in range(3))
                if end_index in cells:
                    end_cell = cells[end_index]
                    if style.stick_radius > 0:
                        first_image = shifts[first] + np.asarray(cell_index, dtype=int)
                        second_image = shifts[second] + np.asarray(end_index, dtype=int)
                        primitives.extend(
                            _display_bond_primitives(
                                structure,
                                adjacency,
                                orders,
                                first,
                                second,
                                first_image,
                                second_image,
                                site_coordinates[first] + np.asarray(cell.offset),
                                site_coordinates[second] + np.asarray(end_cell.offset),
                                atom_colors[first],
                                atom_colors[second],
                                min(cell.alpha, end_cell.alpha),
                                style.stick_radius,
                            )
                        )
                    continue
                # Neither neighbouring image is drawn: complete the bond on
                # both faces, with only the atom and bond that reach that face.
                for anchor, site, shift in (
                    (first, second, np.asarray(image, dtype=int)),
                    (second, first, -np.asarray(image, dtype=int)),
                ):
                    target = tuple(cell_index[axis] + int(shift[axis]) for axis in range(3))
                    if target in cells:
                        continue
                    atom_offset = np.asarray(cell.offset) + shift @ lattice
                    atom_key = (site, tuple(float(value) for value in np.round(atom_offset, 8)))
                    guest = site in guest_indices
                    drawn = _atom_radius(structure[site], guest, style)
                    if atom_key not in completed_atoms and drawn > 0:
                        primitives.append(
                            _sphere(
                                site_coordinates[site] + atom_offset,
                                drawn,
                                _material_key(atom_colors[site], cell.alpha),
                            )
                        )
                        completed_atoms.add(atom_key)
                    stick = style.guest_stick_radius if guest else style.stick_radius
                    if stick > 0:
                        first_image = shifts[anchor] + np.asarray(cell_index, dtype=int)
                        second_image = shifts[site] + np.asarray(cell_index, dtype=int) + shift
                        primitives.extend(
                            _display_bond_primitives(
                                structure,
                                adjacency,
                                orders,
                                anchor,
                                site,
                                first_image,
                                second_image,
                                site_coordinates[anchor] + np.asarray(cell.offset),
                                site_coordinates[site] + atom_offset,
                                atom_colors[anchor],
                                atom_colors[site],
                                cell.alpha,
                                stick,
                            )
                        )
    for marker in scene.markers:
        center = np.asarray(marker.cavity.cartesian_coords) + np.asarray(marker.offset)
        if display_center is not None:
            fractional = np.asarray(structure.lattice.get_fractional_coords(center))
            center += np.rint(display_center - fractional) @ np.asarray(structure.lattice.matrix)
        primitives.append(
            _sphere(center, marker.cavity.free_radius, _material_key(_hex_color(marker.color), marker.alpha))
        )
        if labels and marker.label and marker.cavity.label:
            primitives.extend(
                _label_primitives(marker.cavity.label, center, marker.cavity.free_radius, (32, 36, 42, 255))
            )
    return primitives


def _build_meshes(scene: ExportScene, *, labels: bool = False) -> dict[tuple[int, int, int, int], Any]:
    """The same scene baked down to one mesh per colour, for formats without nodes."""
    return meshes_by_material(_scene_primitives(scene, labels=labels))


def document_scene(
    document: Mapping[str, Any],
    structure: Any,
    *,
    style: ExportStyle | None = None,
    geometry: Mapping[str, Any] | None = None,
) -> ExportScene:
    """The scene a document opens on, as something the model exporter can write.

    :func:`cavitas.studio.panel_export.panel_scene` is the same idea told by the
    browser: it takes the panel's report of what is on screen, which is the only
    honest answer once somebody has moved a slider. This one is for the picture
    nobody has touched yet, so that a model can be written from Python with no
    browser in the loop -- which is what `viewer.save_model(...)` used to mean
    when the notebook viewer was the one drawing, and what it still means.

    Only the opening state: the cells the document repeats to, every cavity it
    carries at the colour it carries, and the style it was built with.
    """
    from .document import repeat_range

    repeat = document.get("repeat") or {}
    lattice = document["lattice"]["matrix"]
    axes = [
        repeat_range(int(repeat.get(axis, {}).get("count", 1)), str(repeat.get(axis, {}).get("mode", "both")))
        for axis in ("a", "b", "c")
    ]
    cells = tuple(
        ExportCell(
            tuple(
                float(i * lattice[0][k] + j * lattice[1][k] + l * lattice[2][k]) for k in range(3)
            ),
            1.0,
        )
        for i in axes[0]
        for j in axes[1]
        for l in axes[2]
    )
    markers = tuple(
        ExportMarker(
            _cavity_of(entry),
            str(entry.get("color", "#888888")),
            tuple(float(value) for value in entry.get("planeOffset", (0.0, 0.0, 0.0))),
            1.0,
        )
        for entry in document.get("cavities", ())
    )
    geometry = geometry or {}
    return ExportScene(
        structure=structure,
        cells=cells,
        guest_indices=tuple(int(index) for index in document.get("guestIndices", ())),
        markers=markers,
        show_unit_cell=False,
        complete_bonds_across_faces=True,
        bonding=geometry.get("bonding", DEFAULT),
        bonds=geometry.get("bonds"),
        bond_orders=_stated_orders(geometry.get("bond_orders", PERCEIVE_BOND_ORDERS)),
        whole_molecules=bool(geometry.get("whole_molecules", True)),
        show_boundary_molecule_images=bool(geometry.get("show_boundary_molecule_images", True)),
        boundary_molecule_tolerance=float(geometry.get("boundary_molecule_tolerance", 1.0)),
        style=style or ExportStyle(),
    )


def _cavity_of(entry: Mapping[str, Any]) -> Cavity:
    """The cavity a document entry is describing.

    The document spells a cavity for the browser -- `fractional`, `cartesian`,
    `radius` -- and the dataclass spells it for Python. This is that rename, in
    one place, and it is the same one `panel_export._markers` makes from the
    other direction.
    """
    return Cavity(
        tuple(float(value) for value in entry["fractional"]),
        tuple(float(value) for value in entry["cartesian"]),
        float(entry["radius"]),
        0,
        str(entry.get("label", "")),
    )
