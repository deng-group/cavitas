"""The keywords of :class:`cavitas.View` that set no panel control: how the scene is built rather than drawn.

:class:`ViewOptions` is every keyword ``View(**options)`` takes. The panel's are generated into
:mod:`cavitas.studio.view_options`; these are written here, and ``tests/test_python_parameters.py`` fails when a builder
gains a keyword this list does not name.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any, TypedDict

from .view_options import PanelOptions


class BuildOptions(TypedDict, total=False):
    """How the scene document is built: bonding, guests, polyhedra, annotations, cavity search and extra layers."""

    bonding: Any
    """A :class:`cavitas.Bonding`, or a rule name, deciding which atoms are bonded."""

    bonds: Any
    """An explicit list of bonds, in place of a bonding rule."""

    bond_orders: Any
    """Bond orders to draw, or the rule that perceives them."""

    bond_reference: Any
    """The reference bond lengths a stretched bond is measured against."""

    verify_parts: bool
    """Refuse parts whose atoms no longer match this structure."""

    detect_guests: bool
    """Draw finite molecules as guests; False draws them as framework."""

    guest_cavity_distance: float | None
    """How far from a cavity centre a guest may sit and still be that cavity's, in ångström."""

    whole_molecules: bool
    """Draw a molecule cut by a cell face whole."""

    show_boundary_molecule_images: bool
    """Draw the images of molecules that cross a cell face."""

    boundary_molecule_tolerance: float
    """How far past a face a molecule may reach before its image is drawn, in ångström."""

    polyhedra_elements: Iterable[str] | None
    """The elements polyhedra are built around."""

    polyhedra_min_vertices: int
    """The fewest corners a polyhedron is built with."""

    polyhedra_from: str
    """What a polyhedron's corners are taken from."""

    polyhedra_nearest: int
    """How many nearest neighbours a polyhedron may take."""

    cavity_plane: str | None
    """The plane cavity positions are measured in."""

    cavity_plane_position: float
    """Where that plane stands, as a fraction of the cell."""

    cavity_color_tolerance: float
    """How close two cavity radii are to share a colour, in ångström."""

    boundary_cavity_tolerance: float
    """How far past a face a cavity may reach before its image is drawn, in ångström."""

    occupied_cavity_distance: float
    """How near a guest must sit to a cavity centre for the cavity to count as occupied, in ångström."""

    collision_scale: float
    """The fraction of the summed atomic radii two atoms may approach before they collide."""

    properties: Any
    """Per-frame properties (energy, forces, stress) to read out and plot."""

    arrows: Any
    """Arrows drawn on sites."""

    arrow_legend: Any
    """The legend the arrows are explained in."""

    text: Any
    """Labels laid over the picture."""

    atom_text: Any
    """Text drawn on atoms."""

    cavity_text: Any
    """Text drawn on cavities."""

    shapes: Any
    """Shapes drawn in the scene."""

    legend: Any
    """A legend drawn over the picture."""

    antialias: bool
    """Smooth edges in the drawing."""

    cavity_narrowing: Any
    """What one cavity is, for every search this view runs (:class:`cavitas.cavity.analysis.CavitySearchSettings`)."""

    cavity_region_probe: Any
    """The probe a cavity's region is measured with."""

    cavity_radii: Any
    """The atomic radii cavities are measured against."""

    cavity_depth: Any
    """How deep a space must be below its rise to be its own cavity."""

    cavity_separation: Any
    """How far apart two cavities must be to be two."""

    cavity_event_frames: int | None
    """How many frames a split, a merge or a closing must last to count."""

    trail: Any
    """Copies of the moving molecule after every frame's atoms."""

    volume: Any
    """A probability density over the cell, drawn as a cloud or surfaces."""

    volume_style: Any
    """How that density is drawn."""

    vectors: Any
    """A vector at every site, drawn as an arrow from its atom (:mod:`cavitas.studio.vectors`)."""

    playback_mode: str
    """What a sequence does at its ends: "loop" (the default), "once" or "ping-pong"."""

    loop_rest: float | tuple[float, float] | None
    """Seconds a looped sequence holds its first and last frame each pass: one number for both, or (first, last)."""

    loop_fade: float | None
    """Seconds the guests, their edges and the cavity display fade out at the end of each pass and in at the start."""

    loop_ease: bool
    """Cross the frames of each pass as one glide eased at both ends, rather than at the constant rate."""

    loop_cycle: Iterable[Mapping[str, Any]] | None
    """Settings applied one a pass while faded, such as [{"show_cavities": False}, {"show_cavities": True, "cavity_mode": "regions"}]."""

    feature_settings: Mapping[str, Mapping[str, Any]] | None
    """Where the settings of features stand as the page opens, by a feature's id and a setting's name: {"cavitas.bio": {"color": "structure"}}. Each is a keyword of its own too, cavitas_bio_color="structure"."""

    panel_place: str | None
    """The page the settings panel opens on, over the one it was last left at: "home", "cavities", "structure", "selection", "summary", "properties", "scene", "export", "settings", "preferences", "interaction", "cache" or "widgets". It opens the panel."""


    center_on: Any
    """A site to centre the lattice box on (the older spelling of box=)."""


class ViewOptions(PanelOptions, BuildOptions, total=False):
    """Every keyword ``cavitas.View(target, **options)`` takes."""

    length_scale: float | str
    """Canvas pixels one ångström is drawn across as the scene opens, a number or "40px", in place of camera_zoom: one scale whatever the structure and the canvas. A picture call also takes a printed length, "2mm" with dpi=."""
