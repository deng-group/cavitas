"""The scene as data, for a client that draws it.

The viewer this package used to carry decided everything in Python and then
issued one renderer call per sphere, model and label. That is the right shape
for a picture nobody is going to change, and the wrong one for a panel whose
whole purpose is to change it: repeating the lattice one cell further, or
recolouring a cavity, would have meant rebuilding the page from Python.

So the geometry that is expensive and the geometry that is cheap are separated
here. Molecule reassembly, bond perception, symmetry families and cavity
colouring all run once, in Python, and land in this document. Instancing that
result into cells is arithmetic on a lattice matrix, so it is left to the
client, which can then answer "three cells along b instead of one" without
asking Python anything.

The document is plain JSON: dictionaries, lists, floats and strings. Nothing in
it refers to 3Dmol, and nothing in it holds a pymatgen object.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

import numpy as np

from .cavity_layer import occupied_indices as _occupied_indices
from .contacts import element_radii
from ..bondcheck import check_perceived_bonds
from .declined import DECLINED_ENVELOPE, declined_contacts, declined_reach, within_envelope
from .legend import cavity_group_name, cavity_colors, family_colors
from .molecules import molecule_geometry, stored_geometry
from .polyhedra import coordination_polyhedra, is_centre_element, validate_elements as _validate_polyhedra_elements
from .poses import existing_guest_controls
from ..bonding import Bonding
from ..cavity.detection import Cavity, group_cavities_by_symmetry
from ..guest.insertion import SIGMA_SCALE
from ..guest.occupancy import find_existing_guests
from ..residues import OPENING_STYLE
from ..site_arrays import ArrayStructure, held_coordinates, neighbour_list, site_codes, site_symbols
from ..topology import Bond, guest_components, native_contacts, periodic_topology
from .parts import resolve_parts
from .records import RECORDS_FROM_SITES, SiteRecords
from .scene_bonds import _bond_documents, _sites_of
from .document_cavities import _cavity_document, _grouping_document, _guest_document, _search_document
from .document_regions import cavity_grouping, cavity_leads, region_document, region_segments
from .document_inputs import (
    CAMERA_KEYS,  # noqa: F401 - re-exported for the split module's API
    DEFAULT_REPEAT,  # noqa: F401 - re-exported for the split module's API
    REPEAT_MODES,  # noqa: F401 - re-exported for the split module's API
    _floats,
    _ints,
    _occupancy,
    _symbol,
    repeat_range,  # noqa: F401 - re-exported for the split module's API
    validate_camera,
    validate_repeat,
)
from .scene_bonding import (
    PERCEIVE_BOND_ORDERS,
    BondOrder,
    _bond_order_map,
    _scene_bonding,
    _scene_bonds,
    _stated_orders,  # noqa: F401 - re-exported for the split module's API
)

#: Bumped when a key's meaning changes. Version 2 added ``frames``: one
#: structure's coordinate sequence, which the page plays. Version 3 added
#: ``bonds``: the bonds inside one cell, which the page used to perceive for
#: itself from the atom positions alone and got wrong wherever a bond is longer
#: than a covalent radius sum -- every metal-oxygen bond of a framework. Version
#: 4 made each bond a record carrying its length and strain. Version 5 added
#: ``declined``: the pairs that came within a band of their cutoff and were
#: turned down, which a picture drawing only the bonds cannot distinguish from
#: pairs that were never close. Version 6 added ``parts``: named sets of atoms
#: and bonds, each carrying how it is drawn, which is what made the line traced
#: around every guest a property of the scene rather than of a draw bucket.
#: Version 7 let each part selectively override the atom and bond style it
#: otherwise inherits; guest and framework remain shortcuts into that rule.
#: Version 8 added per-part fog levels to that same selective style. Version 9
#: added ``order`` to every bond record; an older record without it remains a
#: single bond. Version 10 lets a large document carry its sites and bonds as
#: typed columns where it leaves Python as text (``document_codec``).
DOCUMENT_VERSION = 10


def _reference_checked(structure: Any, reference: Any | None, symbols: Sequence[str]) -> Any | None:
    if reference is None:
        return None
    reference_symbols = [_symbol(site) for site in reference]
    if len(reference) != len(structure) or reference_symbols != list(symbols):
        raise ValueError("bond_reference must have the same sites, in the same order, as the drawn structure")
    return reference


def _parts_ask_for_polyhedra(parts: Iterable[Mapping[str, Any]]) -> bool:
    """Whether a part's style says something about its polyhedra (`spec/figure/polyhedra.md`)."""
    return any(key in (part.get("style") or {}) for part in parts for key in ("polyhedra", "polyhedraColor"))


def build_scene_document(
    structure: Any,
    *,
    cavities: Iterable[Cavity] | None = None,
    guest_indices: Iterable[int] = (),
    guest_controls: Iterable[Mapping[str, Any]] = (),
    parts: Mapping[str, Any] | None = None,
    verify_parts: bool = True,
    detect_guests: bool = True,
    guest_cavity_distance: float | None = None,
    title: str | None = None,
    style: Mapping[str, Any] | None = None,
    repeat: Mapping[str, Any] | None = None,
    camera: Mapping[str, Any] | None = None,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    bond_orders: Iterable[BondOrder] | str | None = PERCEIVE_BOND_ORDERS,
    bond_reference: Any | None = None,
    whole_molecules: bool = True,
    show_boundary_molecule_images: bool = True,
    boundary_molecule_tolerance: float = 1.0,
    polyhedra_elements: Iterable[str] | None = None,
    polyhedra_min_vertices: int = 4,
    polyhedra_from: str = "contacts",
    polyhedra_nearest: int = 6,
    cavity_plane: str | None = "xy",
    cavity_plane_position: float = 0.5,
    cavity_color_tolerance: float = 0.05,
    boundary_cavity_tolerance: float = 0.3,
    occupied_cavity_distance: float = 0.5,
    collision_scale: float = SIGMA_SCALE,
    properties: Mapping[str, Any] | None = None,
    arrows: Any = None,
    arrow_legend: Any = None,
    text: Any = None,
    atom_text: Any = None,
    cavity_text: Any = None,
    shapes: Any = None,
    legend: Any = None,
    antialias: bool = True,
) -> dict[str, Any]:
    """Serialize one structure, its cavities and its guests into a scene document.

    ``style`` overrides the client's own defaults; only the keys given are sent,
    so a caller changes what it means to change and inherits the rest.

    ``polyhedra_elements`` names the sites a coordination polyhedron is built
    on; without it every metal and metalloid site is tried, and any that has
    fewer than ``polyhedra_min_vertices`` corners or whose corners are flat is
    left as its atoms. The hulls travel with the scene either way and the panel
    decides whether to draw them, so turning them on costs no round trip to
    Python.

    ``polyhedra_from`` decides where those corners come from. ``contacts``, the
    default, takes the perceived bonds plus the near misses the bonding rule
    declined by a tenth or less -- because a cutoff is a cliff, and a distorted
    cell whose metal-oxygen pair lands a few thousandths of an angstrom outside
    it would otherwise drop a corner and draw its octahedron as a wedge.
    ``bonds`` is the older behaviour, perceived bonds only, for a picture that
    must not admit anything the rule refused. ``nearest`` takes the
    ``polyhedra_nearest`` closest neighbours outright, for a structure so
    distorted that even the band misses.
    Every hull records which rule built it, so the panel can report a weaker
    claim as a weaker claim.

    A supplied ``bonds`` list carries no declined contacts at all, and the
    bonding warning stops naming the rule: both belong to a rule that chose
    none of the sticks. ``polyhedra_from='contacts'`` then has only the
    supplied bonds to build on, which is what that list says the coordination
    is.

    ``bond_orders`` changes only how an existing bond is drawn, never what is
    bonded to what. By default it is ``"perceive"``: every finite molecule's
    multiple bonds are read off the topology by what each atom is missing, so a
    CO2 is drawn with two double bonds and an acetylene with a triple without
    anything being said. Only molecules are read this way -- a metal's
    coordination number is not a valence, so an extended framework keeps single
    sticks -- and anything that does not resolve stays single. See
    :mod:`cavitas.valence`.

    Pass a list to state them instead. Each entry is
    ``(first, second, image, order)``, or ``(first, second, order)`` to take
    whichever image that pair is bonded in, with an order from 1 through 4;
    order 4 is the delocalized/aromatic rendering. The named pair must already
    belong to the perceived or supplied topology, and nothing is inferred
    beside it. Prefer the shorter spelling for anything that moves: a guest bond
    is ``(0, 0, 0)`` in one frame and ``(-1, 0, 0)`` once the molecule crosses a
    face, so a list naming images is a list written for one frame.
    ``bond_orders=None`` draws every bond as a single stick.

    ``camera`` is the view the scene should open at, and is sent apart from the
    style because it is not one: the panel's settings are read on every draw,
    and the camera is read once, when the scene is first framed. Nothing is sent
    at all when no part of it was asked for, so the client keeps its own framing.

    ``detect_guests`` names the molecules a structure arrived with as guests, so
    an occupied CIF opens with its own contents drawn as guests and each one
    editable in the cavity it sits in. It finds the same finite molecules
    ``auto_exclude_guests`` leaves out of a cavity search, adds nothing a caller
    has already named, and finds nothing at all in a structure with no extended
    framework. ``guest_cavity_distance`` overrides how far such a guest's centre
    of mass may sit from a cavity centre and still be that cavity's; the
    cavity's own free radius decides when it is not given.

    ``parts`` names sets of atoms and bonds and says how each is drawn --
    ``parts={"co2": {"sites": "guest", "periodic_opacity": 0.0},
    "nodes": [4, 5, 6]}``. Style fields are selective: anything not stated
    keeps the guest/framework setting that atom already inherited. An atom
    belongs to at most one part, and two parts claiming one atom raises rather
    than letting the later one quietly win. Each part records a fingerprint of
    every site it holds, so a part handed back to a later run is checked against
    the structure before it is drawn and a reordered site raises by name;
    ``verify_parts`` turns that check off for a caller who knows the indices are
    the ones it means. See :mod:`cavitas.studio.parts`.
    """
    from ..native import without_native

    without_native(len(structure))
    bonding, analysis = _scene_bonding(cavities, bonding)
    bonds = _scene_bonds(analysis, bonds)
    supplied_bonds = bonds is not None
    guest_indices = tuple(dict.fromkeys(int(index) for index in guest_indices))
    invalid = [index for index in guest_indices if index < 0 or index >= len(structure)]
    if invalid:
        raise IndexError(f"guest site indices out of range: {sorted(set(invalid))}")
    values = list(cavities) if cavities is not None else []
    symbols = site_symbols(structure)
    large = len(structure) >= RECORDS_FROM_SITES
    # Each site's element as a code, read once: a pass over ten million symbols costs a second.
    elements = sorted(set(symbols)) if large else None
    codes = site_codes(symbols, elements) if large else None
    # One neighbour list, read for the bonds and for the contacts they turned
    # down: the second reaches further, and a pair's distance is the same in both.
    reach = 0.0 if supplied_bonds else declined_reach(bonding, symbols)
    # A large scene's records are columns (`records.py`), and its neighbour list holds only the pairs inside their own
    # pair's envelope, once each: the whole sphere both ways is 29 GB at ten million sites.
    contacts = native_contacts(structure, bonding, symbols, DECLINED_ENVELOPE, codes) if large and reach > 0 else None
    perceived, near_misses = contacts if contacts is not None else (None, None)
    # Without the native search, the list is cut as it is made to the pairs inside their own pair's envelope, the only
    # rows the bonds and the declined contacts read: the whole sphere both ways was 1.1 GB of a million-site build's peak.
    neighbours = (
        neighbour_list(structure, reach, keep=within_envelope(bonding, symbols, codes))
        if reach > 0 and contacts is None else None
    )

    guest_controls = list(guest_controls)
    topology = None
    existing_molecules: tuple[tuple[int, ...], ...] = ()
    if detect_guests:
        # One bond perception pass, handed to the geometry below rather than
        # repeated by it. Naming the guests already placed keeps a guest that
        # reads as bonded to a wall out of the framework's own component.
        topology = periodic_topology(
            structure,
            bonding=bonding,
            bonds=bonds,
            separate_indices=guest_indices,
            neighbours=neighbours,
            rows=perceived,
        )
        placed ={int(site) for control in guest_controls for site in control["sites"]}
        existing_molecules = tuple(
            molecule for molecule in guest_components(topology) if not placed.intersection(molecule)
        )
        guest_indices = tuple(
            dict.fromkeys((*guest_indices, *(index for molecule in existing_molecules for index in molecule)))
        )

    geometry = (
        molecule_geometry(
            structure,
            guest_indices=guest_indices,
            boundary_tolerance=boundary_molecule_tolerance,
            topology=topology,
            bonding=bonding,
            bonds=bonds,
        )
        if whole_molecules
        else stored_geometry(
            structure,
            guest_indices=guest_indices,
            topology=topology,
            bonding=bonding,
            bonds=bonds,
        )
    )
    if topology is None:
        topology = periodic_topology(
            structure, bonding=bonding, bonds=bonds, separate_indices=guest_indices, neighbours=neighbours, rows=perceived
        )
    if existing_molecules:
        # Described at the coordinates the scene draws, not the ones the file
        # stores: a molecule folded back across a cell face is reassembled
        # above, and a body frame built on the stored halves would turn about a
        # centre no atom is near.
        guest_controls += existing_guest_controls(
            find_existing_guests(
                structure,
                values,
                coordinates=geometry.coordinates,
                molecules=existing_molecules,
                cavity_distance=guest_cavity_distance,
            )
        )
    mixed_sites = {} if isinstance(structure, ArrayStructure) and structure.arrays_current else {
        str(index): occupancy
        for index, site in enumerate(structure)
        if (occupancy := _occupancy(site)) is not None
    }
    bond_reference = _reference_checked(structure, bond_reference, symbols)
    order_map = _bond_order_map(structure, bond_orders, topology, symbols)
    bond_documents, cross_bond_documents = _bond_documents(
        structure, geometry, topology, symbols, bond_reference, order_map, columns=large, codes=codes
    )
    # Resolved here rather than earlier because `detect_guests` widens
    # `guest_indices` above, and a part asking for "guest" means every guest the
    # scene is about to draw -- not only the ones the caller happened to name;
    # and after the bonds, which `with_bonded` follows.
    part_documents = resolve_parts(
        structure,
        parts,
        guest_indices=guest_indices,
        verify=verify_parts,
        bonds=[(bond["start"], bond["end"]) for bond in (*bond_documents, *cross_bond_documents)] if parts else (),
    )
    # Solved once and read twice: the viewer dashes these, and a coordination
    # polyhedron may take a corner from one. A second search for the same pairs
    # would be the same answer at the same cost.
    #
    # A declined contact is one rule's own refusal, and it has nothing to say
    # about a picture whose sticks that rule did not choose. Dashes from the
    # default rule beside bonds from a supplied list would split one clash into
    # two marks over a tenth of an angstrom and credit neither chemistry.
    declined = (
        []
        if supplied_bonds
        else declined_contacts(
            structure,
            topology=topology,
            shifts=geometry.shifts,
            symbols=symbols,
            bonding=bonding,
            guest_indices=guest_indices,
            neighbours=near_misses or neighbours,
            codes=codes,
        )
    )
    # The bond table, the components and the near misses have been read for the last time: at ten million sites
    # they are a gigabyte the polyhedra would otherwise be built beside.
    del neighbours, near_misses, contacts, perceived, topology
    # Said once, here, because this is the one place that holds the rule, the
    # bonds it accepted and the contacts it refused at the same moment. Every
    # path that shows a structure builds a scene document, so the reading
    # reaches the command line, the notebook and the panel alike, and it is
    # silent unless there is something to say. See `cavitas/bondcheck.py`.
    # silent for a chain, whose C-O single and double bonds and lone waters are no sign of a wrong rule.
    residues = getattr(structure, "residues", None)
    if residues is None:
        check_perceived_bonds(
            symbols,
            bond_documents,
            cross_bond_documents,
            declined,
            guest_indices=guest_indices,
            description=bonding.description,
            supplied=supplied_bonds,
        )
    colors, size_groups = cavity_colors(values, cavity_color_tolerance, symbols)
    families = (
        [[index for index, cavity in enumerate(values) if cavity.tag == tag]
         for tag in dict.fromkeys(cavity.tag for cavity in values)]
        if values and all(getattr(cavity, "tag", "") for cavity in values)
        else group_cavities_by_symmetry(structure, values, excluded_indices=guest_indices)
        if values and any(not cavity.label for cavity in values)
        else [
            [index for index, cavity in enumerate(values) if cavity_group_name(cavity) == name]
            for name in dict.fromkeys(cavity_group_name(cavity) for cavity in values)
        ]
    )
    # A cavity's name, its colour and its symmetry family are one property: the colour is the family's.
    colors = family_colors(families, len(values), symbols)
    occupied = _occupied_indices(structure, values, guest_indices, occupied_cavity_distance)
    groups, region_found, region_reason = cavity_grouping(
        structure, analysis if analysis is not None else values, guest_indices,
        (_search_document(analysis) or {}).get("probeRadius", 0.3), getattr(analysis, "settings", None))
    cavity_of, leading = cavity_leads(values, groups)
    segments, segment_areas = region_segments(values, region_found)

    opening_camera = validate_camera(camera or {})
    centre_elements = {symbol for symbol in set(symbols) if is_centre_element(symbol)}

    lattice = np.asarray(structure.lattice.matrix, dtype=float)
    document = {
        "version": DOCUMENT_VERSION,
        "title": title or "",
        "lattice": {
            "matrix": [_floats(row) for row in lattice],
            "inverse": [_floats(row) for row in np.asarray(structure.lattice.inv_matrix, dtype=float)],
            "lengths": _floats(structure.lattice.abc),
            "angles": _floats(structure.lattice.angles),
            "volume": float(structure.lattice.volume),
        },
        "sites": SiteRecords.of(symbols, geometry.coordinates, held_coordinates(structure)[1], (elements, codes)) if large else [
            {"symbol": symbol, "cartesian": cartesian, "fractional": fractional}
            for symbol, cartesian, fractional in zip(
                symbols, np.asarray(geometry.coordinates, dtype=float).tolist(), structure.frac_coords.tolist()
            )
        ],
        **({"mixedSites": mixed_sites} if mixed_sites else {}),
        "guestIndices": list(guest_indices),
        # Perceived here, not in the browser. The page draws whatever it is
        # handed, and what it would otherwise work out for itself is a covalent
        # radius sum: right for C-O and H-C, and short of every Al-O and Ni-O in
        # a metal framework, whose octahedra then lose half their sticks.
        "bonds": bond_documents,
        "crossBonds": cross_bond_documents,
        # Where a linker drawn whole beyond a cell face stops: the metal and
        # metalloid sites, the same set polyhedra are built on.
        "metalSites": _sites_of(symbols, centre_elements, codes),
        # The same rule's refusals, so a cutoff missed by a hundredth of an
        # angstrom reads as a refusal rather than as empty space. These are not
        # bonds and nothing else in the scene is built from them.
        "declined": declined,
        "declinedEnvelope": DECLINED_ENVELOPE - 1.0,
        "bonding": {
            **bonding.to_dict(),
            "sha256": bonding.sha256,
            "description": bonding.description,
            "strainReference": "structure" if bond_reference is not None else "pair median in this frame",
        },
        "copies": (
            [{"sites": _ints(indices), "image": _ints(image)} for indices, image in geometry.copies]
            if show_boundary_molecule_images
            else []
        ),
        "search": _search_document(analysis),
        "grouping": _grouping_document(structure, values, guest_indices, analysis),
        "cavities": [
            {**entry, "cavity": cavity_of[index], "lead": leading[index], "tag": values[index].tag or entry["label"],
             **({"segments": segments[entry["label"]], "segmentAreas": segment_areas[entry["label"]]}
                if entry["label"] in segments else {})}
            for index, entry in enumerate(_cavity_document(
                structure,
                values,
                families,
                colors,
                size_groups,
                occupied,
                cavity_plane,
                cavity_plane_position,
                boundary_cavity_tolerance,
            ))
        ],
        "cavityRegions": region_document(values, colors, region_found, region_reason),
        # The nodes of the framework as solids, from the same perceived bonds
        # the sticks are drawn from. They are geometry rather than style, so
        # they are solved once here and instanced into cells by the client.
        "polyhedra": coordination_polyhedra(
            structure,
            geometry,
            symbols=symbols,
            guest_indices=guest_indices,
            elements=_validate_polyhedra_elements(polyhedra_elements),
            min_vertices=int(polyhedra_min_vertices),
            rule=str(polyhedra_from),
            contacts=declined,
            nearest=int(polyhedra_nearest),
            columns=large,
            codes=codes,
            # A large scene's hulls are solved when first read (`records.DeferredPolyhedra`), unless a part asks
            # for polyhedra of its own (`spec/rendering/scene-document.md`).
            deferred=large and not _parts_ask_for_polyhedra(part_documents),
        ),
        "guests": _guest_document(guest_controls),
        # Named sets of atoms and bonds, each carrying how it is drawn.
        # Appearance only: nothing here reached the bonding, the cavity search
        # or the geometry above, and nothing downstream may read it as chemistry.
        "parts": part_documents,
        # The two things a browser cannot derive about a contact: which radius
        # each element contributes, and the factor that turns a radius sum into
        # a collision diameter. With them the panel measures a pose as it is
        # typed; see `viewer/contacts.py` for the reduction both sides perform.
        "contacts": {"scale": float(collision_scale), "radii": element_radii(symbols)},
        "repeat": validate_repeat(repeat or {}),
        "style": dict(style or {}),
    }
    if opening_camera:
        document["camera"] = opening_camera
    # What the calculation said about the frame, as `viewer/properties.py` wrote it.
    if properties:
        document["properties"] = dict(properties)
    if arrows is not None:
        from .arrows import arrow_specs

        document["arrows"] = arrow_specs(arrows, document)
    if arrow_legend is not None:
        from .arrows import arrow_legend as legend_of

        arrows_key = legend_of(arrow_legend)
        if arrows_key is not None:
            document["arrowLegend"] = arrows_key
    if text is not None:
        from .labels import label_specs

        document["text"] = label_specs(text, document)
    if atom_text is not None:
        from .atom_text import atom_text_specs

        document["atomText"] = atom_text_specs(atom_text, document)
    if cavity_text is not None:
        from .cavity_text import cavity_text_specs

        document["cavityText"] = cavity_text_specs(cavity_text, document)
    if shapes is not None:
        from .shapes import shape_specs

        document["shapes"] = shape_specs(shapes)
    if legend is not None:
        from .picture_legend import legend_spec, refuse_two_keys

        document.pop("legend", None)
        resolved = legend_spec(legend, document)
        if resolved is not None:
            refuse_two_keys(document)
            document["legend"] = resolved
    if not isinstance(antialias, bool):
        raise ValueError(f"antialias= is True or False; not {antialias!r}")
    if not antialias:
        document["antialias"] = False
    if residues is not None and len(residues.of) == len(structure):
        document["residues"] = residues.document()
        document["style"] = {**OPENING_STYLE, **document["style"]}
    return document
