"""An atom as a model primitive: its colour, its drawn radius, and the sphere or cylinder it becomes."""

from __future__ import annotations

from typing import Any

import numpy as np

from ..colors import element_rgb
from ..radii import covalent_radius, element_radius
from .model_files import Cylinder, Sphere
from .export_scene import ExportStyle


def _material_key(color: tuple[int, int, int], alpha: float) -> tuple[int, int, int, int]:
    return (*color, round(255 * alpha))


def _hex_color(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    return tuple(int(value[index : index + 2], 16) for index in (0, 2, 4))


_ELEMENT_COLORS = {
    "H": (189, 199, 209),
    "C": (45, 52, 64),
    "N": (61, 94, 168),
    "O": (213, 78, 65),
    "F": (42, 157, 143),
    "Al": (64, 112, 160),
    "Si": (190, 120, 83),
    "P": (224, 159, 62),
    "S": (221, 170, 51),
    "Cl": (42, 157, 143),
}


def _atom_color(site: Any, palette: Any = None) -> tuple[int, int, int]:
    species, _occupancy = max(site.species.items(), key=lambda item: item[1])
    # A palette handed over by whatever drew the scene outranks both tables: the
    # model is meant to be that picture, not this module's idea of it.
    if palette and species.symbol in palette:
        return _hex_color(palette[species.symbol])
    if species.symbol in _ELEMENT_COLORS:
        return _ELEMENT_COLORS[species.symbol]
    # Everything else falls back to the package's own Jmol table rather than
    # ASE's transcription of it, so a model written for an untabulated element
    # is the colour the viewer drew it. See :mod:`cavitas.colors`.
    return element_rgb(species.symbol)


def _atom_radius(site: Any, guest: bool, style: ExportStyle = ExportStyle()) -> float:
    """How large one atom is exported, at the size the scene drew it.

    The radius comes from cavitas's own tables rather than from ASE, whose van
    der Waals set is Bondi 1964 with a NaN in every gap Bondi left — and the
    gaps are the metals. An exported mesh is the same picture as the live scene,
    so it has to be sized from the same tables, or a zirconium node would come
    out one size on screen and another in the file.

    Which of the two tables is a choice the scene made and this follows, and the
    sphere is never drawn thinner than the stick that ends inside it — the same
    rule as ``web/src/viewer/drawn.ts``, for the same reason: a stick is written
    with no caps, so a sphere scaled under it would leave the cylinder's end
    open, and a scale of zero is how a licorice drawing asks for no spheres at
    all.
    """
    species, _occupancy = max(site.species.items(), key=lambda item: item[1])
    symbol = str(species.symbol)
    radii = style.guest_atom_radii if guest else style.atom_radii
    scale = style.guest_atom_scale if guest else style.atom_scale
    stick = style.guest_stick_radius if guest else style.stick_radius
    drawn = covalent_radius(symbol) if radii == "covalent" else element_radius(symbol)
    return max(drawn * scale, stick)


def _sphere(center: Any, radius: float, color: tuple[int, int, int, int]) -> Sphere:
    return Sphere(tuple(float(value) for value in np.asarray(center, dtype=float)), float(radius), color)


def _cylinder(start: Any, end: Any, radius: float, color: tuple[int, int, int, int]) -> Cylinder:
    return Cylinder(
        tuple(float(value) for value in np.asarray(start, dtype=float)),
        tuple(float(value) for value in np.asarray(end, dtype=float)),
        float(radius),
        color,
    )
