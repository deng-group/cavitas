"""Coordination polyhedra: a framework read as linked nodes rather than atoms.

A metal-organic framework drawn as spheres and sticks is a thicket, and the
thing a cavity is bounded by — the nodes, and how they share corners or edges
with one another — is somewhere inside it. Drawing each node as the solid its
own neighbours enclose is how crystallography has always answered that, and it
is a reading of the same perceived bonds the sticks are already drawn from, not
a second opinion about what is bonded to what.

Only the hull is computed here. Which cells it is repeated into, what colour it
takes and how solid it is drawn are the panel's, because they are all questions
about the picture rather than about the structure.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

import numpy as np

from ..native import native
from ..site_arrays import site_codes
from .records import DeferredPolyhedra, PolyhedronRecords

#: The fewest neighbours that can enclose a solid. Three corners make a
#: triangle and no volume at all, so a node under four is left as its atoms.
MIN_VERTICES = 4


def is_centre_element(symbol: str) -> bool:
    """Whether an element is one polyhedra are conventionally built on.

    Metals and metalloids, which is the set that covers both readings this tool
    is used for: the metal node of a metal-organic framework, and the silicon
    or aluminium tetrahedron of a zeolite. Carbon and the other non-metals are
    left as atoms, because a polyhedron drawn on every carbon of a linker
    would bury the framework rather than reveal it.
    """
    from pymatgen.core import Element

    try:
        element = Element(symbol)
    except (ValueError, KeyError):
        return False
    return bool(element.is_metal or element.is_metalloid)


#: How far past its own cutoff a contact may sit and still give a hull a corner.
#:
#: The same tenth the viewer dashes a declined contact at, and deliberately the
#: same number rather than a second one: a corner drawn from a contact the eye
#: can see marked as declined is a claim somebody can check, and a corner drawn
#: from a contact too far out to be dashed would be a claim with nothing on
#: screen to support it.
POLYHEDRA_BAND = 0.1

#: How a node's corners are chosen. ``contacts`` is the default because it is
#: the one that draws the octahedron a distorted cell still has.
POLYHEDRA_RULES = ("contacts", "bonds", "nearest")

#: How many neighbours ``nearest`` takes when nobody says.
#:
#: Six, because octahedral is by far the commonest coordination among the metal
#: and metalloid sites this draws solids on, and because the alternative --
#: taking ``min_vertices`` of them -- would quietly draw a tetrahedron around
#: every octahedral node and look entirely plausible doing it. A tetrahedral
#: framework asks for four by name.
NEAREST_NEIGHBOURS = 6


#: A hull corner: the site it stands on, and the cell hop from that site's drawn
#: position to the corner. A frame moves the site and the corner follows it.
Corner = tuple[int, tuple[int, int, int]]


def _hop(image: Any, sign: int = 1) -> tuple[int, int, int]:
    return tuple(sign * int(round(float(value))) for value in image)  # type: ignore[return-value]


def _directed(firsts: np.ndarray, seconds: np.ndarray, hops: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Each pair read from both ends, in the pairs' order: the first end reaching the second by ``hops``, then the
    second reaching the first by ``-hops``."""
    centres = np.column_stack([firsts, seconds]).ravel()
    sites = np.column_stack([seconds, firsts]).ravel()
    images = np.stack([hops, -hops], axis=1).reshape(-1, 3)
    return centres.astype(np.int64), sites.astype(np.int64), images.astype(np.int64)


def _neighbourhoods(geometry: Any) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """The atoms bonded to each site, with the cell hop that reaches each one, as directed rows: centre, site, hop.

    A bond needing a cell hop is followed into that cell rather than dropped:
    the node on a cell face is coordinated across it, and a hull built from the
    near half of its neighbours would be a wedge rather than the octahedron it
    is. The hop is applied in whichever direction reaches the neighbour, which
    is why each cross bond is read from both ends. A centre's rows come in the
    order of the bonds, then of the cross bonds.
    """
    plain = geometry.bond_rows
    crossing = geometry.cross_rows
    side = _directed(plain[:, 0], plain[:, 1], np.zeros((len(plain), 3), dtype=np.int64))
    hop = _directed(crossing[:, 0], crossing[:, 1], crossing[:, 2:])
    return tuple(np.concatenate([near, far]) for near, far in zip(side, hop))  # type: ignore[return-value]


def _declined_corners(contacts: Iterable[Mapping[str, Any]], band: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """The atoms a *declined* contact reaches, with the cell hop to each, as directed rows: centre, site, hop."""
    return _directed(*_declined_pairs(contacts, band))


def _declined_pairs(contacts: Iterable[Mapping[str, Any]], band: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """The declined contacts that may give a corner, once each: first, second and the cell hop between them.

    **A cutoff is a cliff.** A bond is perceived when a pair falls inside a sum
    of covalent radii; distort the structure and a metal-oxygen pair lands a few
    thousandths of an angstrom outside it. The bond is not perceived, the centre
    quietly drops a corner, and below four corners the polyhedron comes out as a
    wedge or not at all -- an octahedron that lost an arm reading as a square
    pyramid somebody meant to draw.

    Python already computes those near misses and the viewer already dashes
    them. This is the same list, read for corners.

    **A declined contact is still not a bond.** It joins no component, changes
    no formula, and is never counted as one. It may contribute a *vertex* to a
    hull that says it did, and that is the whole of the licence being granted.
    """
    kept = [
        contact
        for contact in contacts
        if float(contact["cutoff"]) > 0 and float(contact["length"]) <= float(contact["cutoff"]) * (1.0 + band)
    ]
    firsts = np.asarray([int(contact["start"]) for contact in kept], dtype=np.int64)
    seconds = np.asarray([int(contact["end"]) for contact in kept], dtype=np.int64)
    hops = np.asarray([_hop(contact.get("image") or (0, 0, 0)) for contact in kept], dtype=np.int64).reshape(-1, 3)
    return firsts, seconds, hops


def _nearest_corners(
    structure: Any,
    geometry: Any,
    centers: Sequence[int],
    count: int,
) -> dict[int, list[Corner]]:
    """The `count` nearest neighbours of each centre, whatever the bonding says.

    The last resort, for a structure so distorted that even the declined band
    misses. It asserts nothing about bonding at all -- it says "these are the
    nearest atoms" and the panel says so too, because a solid drawn this way is
    a weaker claim than one drawn from bonds and the difference has to be
    readable rather than inferred.
    """
    wanted = list(centers)
    found: dict[int, list[Corner]] = {index: [] for index in wanted}
    shifts = np.asarray(geometry.shifts, dtype=float) if hasattr(geometry, "shifts") else None
    for index in wanted:
        site = structure[index]
        neighbours = sorted(structure.get_neighbors(site, 6.0), key=lambda near: near.nn_distance)
        for near in neighbours[:count]:
            second = int(near.index)
            image = np.asarray(near.image, dtype=float)
            if shifts is not None:
                image = image - (shifts[second] - shifts[index])
            found[index].append((second, _hop(image)))
    return found


def _hull(vertices: np.ndarray) -> Any:
    """The convex hull of a node's corners, or ``None`` when they enclose no volume.

    A node whose neighbours are flat — square planar, or three atoms and a
    centre — encloses no volume, and Qhull says so by refusing. That is an
    answer rather than a failure: there is no solid to draw, and the node is
    left as the atoms it already was.
    """
    from scipy.spatial import ConvexHull, QhullError

    try:
        return ConvexHull(vertices)
    except (QhullError, ValueError):
        return None


def _wound_faces(vertices: np.ndarray, simplices: np.ndarray, planes: np.ndarray) -> np.ndarray:
    """Hull triangles, each wound so its normal points outwards; any number of hulls at once.

    ``simplices`` carries no promised winding, so each triangle is compared
    against the outward normal Qhull reports for its facet (a row of
    ``planes``) and reversed when the two disagree. Doing it here means the
    client can shade a face from its own corners without deciding for itself
    which side of the solid it is on. Every facet of every node is checked in
    one batch, which costs less than one small array operation per node.
    """
    first, second, third = (vertices[simplices[:, column]] for column in range(3))
    u, v = second - first, third - first
    normals = np.stack(
        (
            u[:, 1] * v[:, 2] - u[:, 2] * v[:, 1],
            u[:, 2] * v[:, 0] - u[:, 0] * v[:, 2],
            u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0],
        ),
        axis=1,
    )
    outward = np.einsum("ij,ij->i", normals, planes) < 0
    faces = simplices.copy()
    faces[outward] = faces[outward, ::-1]
    return faces


def coordination_polyhedra(
    structure: Any,
    geometry: Any,
    *,
    symbols: Sequence[str],
    guest_indices: Iterable[int] = (),
    elements: Iterable[str] | None = None,
    min_vertices: int = MIN_VERTICES,
    rule: str = "contacts",
    contacts: Iterable[Mapping[str, Any]] = (),
    band: float = POLYHEDRA_BAND,
    nearest: int = NEAREST_NEIGHBOURS,
    columns: bool = False,
    codes: np.ndarray | None = None,
    deferred: bool = False,
) -> Sequence[dict[str, Any]]:
    """One entry per framework node, carrying the hull its corners enclose.

    ``elements`` names the centres explicitly; without it every metal and
    metalloid site is tried. A guest is never a node, whatever it is made of:
    it is a molecule sitting in a cavity, and drawing a solid around it would
    say the opposite of what the picture is for.

    ``rule`` decides where the corners come from, and every entry says which
    rule built it so the panel can report a weaker claim as a weaker claim:

    ``contacts``
        Perceived bonds, plus the near misses within ``band`` of their own
        cutoff. **The default**, because it is the one that draws the
        octahedron a distorted cell still has.
    ``bonds``
        Perceived bonds only — what this did before — for a picture that must
        not admit anything the bonding rule refused.
    ``nearest``
        The ``nearest`` closest neighbours, whatever the bonding says, for a
        structure so distorted that even the band misses. Six by default, which
        is the commonest coordination among the sites this draws on.

    Vertices are absolute cartesian positions in the same frame the sites are
    drawn in, so a copy in a neighbouring cell is this list plus that cell's
    offset — the arithmetic every repeated atom already goes through.

    ``corners`` says, for each vertex, which site it stands on and the cell hop
    from that site's drawn position: ``[site, i, j, k]``. The hull's corners and
    faces are solved on the reference frame, as the bonds are; a trajectory then
    moves each corner with its site, so the solid follows the atoms it is drawn
    on instead of standing where they were at frame zero.

    ``deferred`` (with ``columns``) finds the corners now and leaves the hulls
    to be solved the first time the polyhedra are read: a
    :class:`~cavitas.studio.records.DeferredPolyhedra`, which then reads as the
    records this would have returned.
    """
    if min_vertices < 4:
        raise ValueError("a polyhedron needs at least four vertices to enclose anything")
    if rule not in POLYHEDRA_RULES:
        raise ValueError(
            f"polyhedra_from is {', '.join(POLYHEDRA_RULES)}, not {rule!r}"
        )
    guests = {int(index) for index in guest_indices}
    chosen = {str(name) for name in elements} if elements is not None else None
    # Classified once per distinct element, not once per site: `is_centre_element`
    # asks pymatgen about a symbol, and a 50,000-site frame has only a handful.
    allowed = chosen if chosen is not None else {
        symbol for symbol in set(symbols) if is_centre_element(symbol)
    }
    names = sorted(set(symbols))
    of_site = site_codes(symbols, names) if codes is None else codes
    wanted = np.asarray([name in allowed for name in names], dtype=bool)[of_site] if names else np.zeros(0, bool)
    wanted[[index for index in guests if 0 <= index < len(symbols)]] = False
    centers = np.flatnonzero(wanted).tolist()
    if not centers:
        return []


    lattice = np.asarray(structure.lattice.matrix, dtype=float)
    centres = np.asarray(centers, dtype=np.int64)
    if rule == "nearest":
        found = _nearest_corners(structure, geometry, centers, max(nearest, min_vertices))
        listed = [found[index] for index in centers]
        starts = np.cumsum([0, *map(len, listed)])
        site = np.asarray([second for corners in listed for second, _hop in corners], dtype=np.int64)
        hop = np.asarray([image for corners in listed for _second, image in corners], dtype=np.int64).reshape(-1, 3)
        bonded_count, declined_count = np.zeros(len(centres), dtype=np.int64), np.diff(starts)
    else:
        declined = _declined_pairs(contacts, band) if rule == "contacts" else _NO_PAIRS
        starts, site, hop, bonded_count, declined_count = (_native_corners if native is not None else _corners)(
            len(symbols), centres, geometry, declined
        )
    coordinates = np.asarray(geometry.coordinates, dtype=float)
    # Each centre's symbol, kept rather than every site's, so a deferred solve holds nothing the size of the scene
    # that the document does not hold already.
    named = [symbols[index] for index in centers]

    def solve() -> Sequence[dict[str, Any]]:
        solved = (_native_solids if native is not None else _solids)(coordinates, lattice, starts, site, hop, min_vertices)
        at, vertex_start, vertices, corners, face_start, faces = solved
        if not len(at):
            return []
        centred = centres[at]
        # What the solid is a claim about. A hull built from anything but perceived bonds says so on its own row,
        # because a corner taken from a contact the bonding rule declined is a weaker statement than one taken from a
        # bond, and the difference has to be readable rather than inferred.
        if columns:
            return PolyhedronRecords(
                centred, [named[centre] for centre in at.tolist()], vertex_start, vertices, corners, face_start, faces,
                rule, bonded_count[at], declined_count[at],
            )
        return [
            {
                "site": int(index),
                "symbol": named[centre],
                "vertices": vertices[vertex_start[row] : vertex_start[row + 1]].tolist(),
                "corners": corners[vertex_start[row] : vertex_start[row + 1]].tolist(),
                "faces": faces[face_start[row] : face_start[row + 1]].tolist(),
                "rule": rule,
                "bonded": int(bonded_count[centre]),
                "declined": int(declined_count[centre]),
            }
            for row, (index, centre) in enumerate(zip(centred.tolist(), at.tolist()))
        ]

    return DeferredPolyhedra(solve) if deferred and columns else solve()


_NO_PAIRS = (np.zeros(0, np.int64), np.zeros(0, np.int64), np.zeros((0, 3), np.int64))

Columns = tuple[np.ndarray, ...]


def _corners(count: int, centres: np.ndarray, geometry: Any, declined: Columns) -> Columns:
    """Each centre's corners: ``starts`` (a centre each, and one past the last), sites, hops, and per centre how many
    came from bonds and how many from declined contacts. The Python oracle of ``_native_corners``."""
    bonded = _neighbourhoods(geometry)
    extra = _directed(*declined)
    wanted = np.zeros(count, dtype=bool)
    wanted[centres] = True
    rows = [tuple(column[wanted[ends[0]]] for column in ends) for ends in (bonded, extra)]
    centre = np.concatenate([rows[0][0], rows[1][0]])
    group = np.concatenate([np.zeros(len(rows[0][0]), np.int8), np.ones(len(rows[1][0]), np.int8)])
    order = np.lexsort((group, centre))
    site = np.concatenate([rows[0][1], rows[1][1]])[order]
    hop = np.concatenate([rows[0][2], rows[1][2]])[order]
    starts = np.searchsorted(centre[order], np.arange(count + 1))
    return (
        np.append(starts[centres], len(site)),
        site,
        hop,
        np.bincount(rows[0][0], minlength=count)[centres],
        np.bincount(rows[1][0], minlength=count)[centres],
    )


def _native_corners(count: int, centres: np.ndarray, geometry: Any, declined: Columns) -> Columns:
    """:func:`_corners` by ``cavitas_native``."""
    firsts, seconds, hops = declined
    return native.geometry.polyhedron_corners(
        count,
        centres,
        np.ascontiguousarray(geometry.bond_rows, dtype=np.int32).reshape(-1, 2),
        np.ascontiguousarray(geometry.cross_rows, dtype=np.int32).reshape(-1, 5),
        np.ascontiguousarray(np.column_stack([firsts, seconds, hops]), dtype=np.int32).reshape(-1, 5),
    )


#: Centres whose hulls are solved and gathered together (:func:`_solids`): each hull is a few small arrays while it
#: waits to be joined, a hundred megabytes at 85,000 hulls, so they are joined a block at a time.
SOLVE_BLOCK = 4096


def _solids(coordinates: np.ndarray, lattice: np.ndarray, starts: np.ndarray, site: np.ndarray, hop: np.ndarray, min_vertices: int) -> Columns:
    """The solid of each centre whose corners enclose a volume: its position among the centres, ``vertex_start``,
    vertices, corners as site and hop, ``face_start`` and faces wound outwards. The Python oracle of
    ``_native_solids``.

    Solved :data:`SOLVE_BLOCK` centres at a time (:func:`_solid_block`), each block joined into flat columns before
    the next, so what is held beside the result is one block's hulls; the columns are those of solving every centre
    at once, value for value and type for type.
    """
    count = len(starts) - 1
    blocks = [_solid_block(coordinates, lattice, starts, site, hop, min_vertices, first, min(first + SOLVE_BLOCK, count))
              for first in range(0, count, SOLVE_BLOCK)]
    blocks = [block for block in blocks if block is not None]
    if not blocks:
        return np.zeros(0, np.int64), *(None,) * 5
    at, points, vertices, corners, triangles, faces = (list(column) for column in zip(*blocks))
    vertex_start = np.cumsum([0, *np.concatenate(points).tolist()])
    face_start = np.cumsum([0, *np.concatenate(triangles).tolist()])
    return (np.concatenate(at), vertex_start, np.concatenate(vertices), np.concatenate(corners), face_start,
            np.concatenate(faces))


def _solid_block(
    coordinates: np.ndarray, lattice: np.ndarray, starts: np.ndarray, site: np.ndarray, hop: np.ndarray,
    min_vertices: int, first: int, last: int,
) -> Columns | None:
    """Centres ``first`` to ``last``'s solids as :func:`_solids` gives them, but with each solid's vertex and face counts
    in place of their starts, and its faces counted from its own first vertex; None where none encloses a volume."""
    nodes, hulls = [], []
    for at in range(first, last):
        low, high = int(starts[at]), int(starts[at + 1])
        if high - low < min_vertices:
            continue
        hops = hop[low:high].astype(float)
        vertices = coordinates[site[low:high]] + hops @ lattice
        hull = _hull(vertices)
        if hull is not None:
            nodes.append((at, low, high, vertices))
            # What is read of the hull, and not Qhull's object, which is large at ten million sites.
            hulls.append((len(hull.points), hull.simplices, hull.equations[:, :3].copy()))
    if not nodes:
        return None
    points = np.asarray([points for points, _simplices, _normals in hulls], dtype=np.int64)
    triangles = np.asarray([len(simplices) for _points, simplices, _normals in hulls], dtype=np.int64)
    vertex_start = np.cumsum([0, *points.tolist()])
    vertices = np.concatenate([vertices for *_held, vertices in nodes])
    faces = _wound_faces(
        vertices,
        np.concatenate([simplices + start for (_points, simplices, _normals), start in zip(hulls, vertex_start.tolist())]),
        np.concatenate([normals for _points, _simplices, normals in hulls]),
    )
    faces -= np.repeat(vertex_start[:-1], triangles)[:, None]
    corners = np.concatenate([np.column_stack([site[low:high], hop[low:high]]) for _at, low, high, _vertices in nodes])
    return np.asarray([at for at, *_held in nodes], dtype=np.int64), points, vertices, corners, triangles, faces


def _native_solids(coordinates: np.ndarray, lattice: np.ndarray, starts: np.ndarray, site: np.ndarray, hop: np.ndarray, min_vertices: int) -> Columns:
    """:func:`_solids` by ``cavitas_native``, with scipy's Qhull compiled in and read as ``ConvexHull`` reads it."""
    return native.geometry.polyhedra(
        np.ascontiguousarray(coordinates, dtype=np.float64),
        np.ascontiguousarray(lattice, dtype=np.float64),
        np.ascontiguousarray(starts, dtype=np.int64),
        np.ascontiguousarray(site, dtype=np.int64),
        np.ascontiguousarray(hop, dtype=np.int64).reshape(-1, 3),
        int(min_vertices),
    )




def validate_elements(elements: Any) -> tuple[str, ...] | None:
    """Check a caller's list of centre elements and return it as plain strings."""
    if elements is None:
        return None
    if isinstance(elements, str) or isinstance(elements, Mapping):
        raise TypeError("polyhedra_elements must be a sequence of element symbols")
    names = tuple(str(name) for name in elements)
    unknown = [name for name in names if not name or not name[0].isupper()]
    if unknown:
        raise ValueError(f"not element symbols: {', '.join(sorted(unknown))}")
    return names
