"""What a renderer has decided about a scene, as the exporter reads it: the cells, the cavity markers and the style."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from ..bonding import DEFAULT, Bonding
from ..topology import Bond
from .document import PERCEIVE_BOND_ORDERS, BondOrder
from ..cavity.detection import Cavity


@dataclass(frozen=True)
class ExportCell:
    offset: tuple[float, float, float]
    alpha: float
    #: How solid this cell's guests are, when the drawing fades them apart from
    #: the framework they sit in. ``None`` keeps them fully solid, which is what
    #: the notebook viewer draws.
    guest_alpha: float | None = None


@dataclass(frozen=True)
class ExportMarker:
    cavity: Cavity
    color: str
    offset: tuple[float, float, float]
    alpha: float
    label: bool = False


@dataclass(frozen=True)
class ExportStyle:
    """How the scene was drawn, when something other than this module drew it.

    A model has to be the picture that was on the screen, so whoever drew it
    fills these in from what they drew: the panel from its settings and its
    palette, so a colour a slider desaturated or a sphere a slider shrank leaves
    in the file at the size and colour it had, and
    :mod:`cavitas.studio.ppt_models` from the two stick radii it names.

    **The defaults below are nobody's picture, and that is the point.** They used
    to be described as the notebook viewer's own, which was the story rather than
    the code: that viewer built its scene without a style at all and silently took
    these, so it drew 0.12 and wrote 0.105. They are a floor for a caller that has
    not said, and a caller that draws anything is expected to say.
    """

    #: Element symbol to ``#rrggbb``, for the palette the drawing actually used.
    element_colors: Any = None
    #: Which table sizes a sphere: ``"vdw"`` or ``"covalent"``. Van der Waals is
    #: the default because it is what every drawing made before the panel could
    #: choose was sized from, and reading one of those as covalent would shrink
    #: an export nobody had touched.
    atom_radii: str = "vdw"
    guest_atom_radii: str = "vdw"
    atom_scale: float = 1.0
    guest_atom_scale: float = 1.0
    stick_radius: float = 0.105
    guest_stick_radius: float = 0.105
    #: Whether one drawn cell is unwrapped into whole molecules around its
    #: centre. ``None`` keeps the rule this module has always applied.
    unwrap_single_cell: bool | None = None


@dataclass(frozen=True)
class ExportScene:
    structure: Any
    cells: tuple[ExportCell, ...]
    guest_indices: tuple[int, ...]
    markers: tuple[ExportMarker, ...]
    show_unit_cell: bool
    complete_bonds_across_faces: bool
    bonding: Bonding = DEFAULT
    bonds: tuple[Bond, ...] | None = None
    bond_orders: tuple[BondOrder, ...] | str | None = PERCEIVE_BOND_ORDERS
    background: str = "#ffffff"
    whole_molecules: bool = True
    show_boundary_molecule_images: bool = True
    boundary_molecule_tolerance: float = 1.0
    style: ExportStyle = ExportStyle()
