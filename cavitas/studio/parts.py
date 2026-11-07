"""Named sets of atoms and bonds, and how each one is drawn.

A *part* is a name, the sites it holds, the bonds it holds, and how it departs
from the way the rest of the scene is drawn. It exists because the line traced
around every guest and the sizes and opacities given to it were consequences of
which draw bucket an atom happened to fall into. A part makes those questions
askable of any atom:
``parts={"co2": "guest"}`` is the old behaviour said out loud, and
``parts={"nodes": [4, 5, 6]}`` is the thing that could not be said before.

**An atom belongs to at most one part.** That is the whole of the conflict
resolution, and it is a refusal rather than a rule: two parts claiming one atom
raises, instead of the last one quietly winning. Every viewer that allows the
overlap has had to grow a priority system to arbitrate it, and every one of them
resolves it somewhere the caller cannot see -- PyMOL by whichever ``color``
command ran last, NGL and Mol* by the order representations were added. Refusing
the overlap costs a caller one edit and buys a picture whose colours cannot be
explained by the order the call was written in.

**Parts are appearance and never chemistry.** ``guest_indices`` decides which
pairs are contacts rather than bonds, which molecules are reassembled whole, and
which sites a cavity search stands away from. Nothing here reaches any of that.
A part is read when the scene is drawn and at no other moment, so naming one can
change the picture and can never change a number.

Identity
--------

A part names its sites by **index**, because every other reference to an atom in
this codebase is an index -- the bonds, the copies, a guest's own sites, the
positions texture -- and a second way of naming an atom inside one document is a
translation layer that will eventually disagree with itself.

An index is only true of the structure it was taken from, though, and that is
the failure this module is built to make loud. Re-reading a file through a
different parser, sorting the sites, or building a supercell re-points every
index at a different atom, and nothing about the resulting picture looks wrong.
So a part also records a **fingerprint** per site -- the element and where it
sits in the cell -- and a part handed back to a later run is checked against it
before it is drawn. This is OVITO's arrangement, which keeps a persistent
particle identifier beside the ephemeral index, with the defect its own
documentation admits repaired: where OVITO falls back to the index when the
identifier is missing and computes silently wrong displacements, a mismatch here
raises and names the atom it disagreed about.

Three details decide whether such a fingerprint works at all:

* **the coordinate is wrapped before it is rounded.** An atom on a cell face is
  written as 0 by one program and as 1 by the next, and a fingerprint compared
  as text calls those two different atoms.
* **it is compared as a distance, not as a string.** Stored to four decimals and
  matched inside a tolerance, so 0.99997 and 0.00002 are the same atom -- which
  they are.
* **an ambiguous match raises.** Two sites answering to one fingerprint is a
  question this module will not decide on the caller's behalf.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

import numpy as np

# The border's keys and defaults live in part_edge; they are re-exported here
# because callers and tests have always imported them from this module.
from .part_edge import (  # noqa: F401
    DEFAULT_EDGE_COLOR,
    DEFAULT_EDGE_OPACITY,
    DEFAULT_EDGE_THROUGH,
    DEFAULT_EDGE_WIDTH,
    EDGE_COPIES,
    EDGE_KEYS,
    EDGE_THROUGH,
)
from .part_edge import edge_from as _edge
from .part_select import bonded_sites, bonds_from, sites_from

#: How precisely a fingerprint records where an atom sits. Four decimals of a
#: fractional coordinate is a thousandth of an angstrom in a 10 A cell -- finer
#: than any file writes and far finer than the tolerance it is compared under,
#: so the digits are there to survive a round trip through JSON rather than to
#: decide anything.
FINGERPRINT_DIGITS = 4

#: How far two fractional coordinates may sit apart and still be one atom.
#:
#: Wide enough to absorb the last digit of a CIF and the difference between two
#: parsers; far narrower than the gap between two real sites in any structure
#: this is used on. It is a fraction of a cell, so it is a tenth of a picometre
#: in a 10 A cell.
FINGERPRINT_TOLERANCE = 1e-3


#: Selective departures from the style the selected atoms would otherwise inherit.
DRAW_STYLE_KEYS = (
    "opacity",
    "periodic_opacity",
    "fog",
    "atom_radii",
    "atom_scale",
    "stick_radius",
    "color",
    "polyhedra_color",
    "polyhedra",
)

#: The browser spelling of each public Python key. A resolved part stores this
#: compact nested form so it can travel through a scene and back into this
#: function without acquiring a second interpretation.
DRAW_STYLE_DOCUMENT_KEYS = {
    "opacity": "opacity",
    "periodic_opacity": "periodicOpacity",
    "fog": "fog",
    "atom_radii": "atomRadii",
    "atom_scale": "atomScale",
    "stick_radius": "stickRadius",
    "color": "color",
    "polyhedra_color": "polyhedraColor",
    "polyhedra": "polyhedra",
}

#: What a part's mapping may say about what it holds.
MEMBER_KEYS = ("sites", "with_bonded", "bonds", "fingerprints", "style", "stack")


class PartDriftError(ValueError):
    """A part names a site that holds a different atom than when it was recorded."""


def _wrapped(fractional: Any) -> np.ndarray:
    """One fractional coordinate brought into ``[0, 1)`` on every axis."""
    coordinates = np.asarray(fractional, dtype=float)
    return coordinates - np.floor(coordinates)


def fingerprint(symbol: str, fractional: Any) -> str:
    """An atom named by what it is and where it sits, rather than by its index.

    The same reduction the client uses to decide two structures are the same
    structure (`web/src/state/scene-key.ts`), applied to one site. Written as
    text because it travels in JSON and is read back by eye when it disagrees.
    """
    place = "|".join(f"{value:.{FINGERPRINT_DIGITS}f}" for value in _wrapped(fractional))
    return f"{symbol}|{place}"


def _fingerprints(structure: Any) -> list[str]:
    from .document import _symbol

    return [fingerprint(_symbol(site), site.frac_coords) for site in structure]


def _separation(first: str, second: str) -> float | None:
    """How far apart two fingerprints sit, or ``None`` when they are not comparable.

    The comparison is wrap-aware on every axis, so an atom recorded just below a
    cell face and read back just above it is the same atom rather than one a
    whole cell away. Different elements never compare.
    """
    left, right = first.split("|"), second.split("|")
    if len(left) != 4 or len(right) != 4 or left[0] != right[0]:
        return None
    gap = np.abs(np.asarray(left[1:], dtype=float) - np.asarray(right[1:], dtype=float))
    return float(np.max(np.minimum(gap, 1.0 - gap)))


def _verified(
    name: str,
    sites: Sequence[int],
    recorded: Sequence[str],
    present: Sequence[str],
    symbols: Sequence[str],
) -> None:
    """Check a part recorded against one structure against the structure at hand.

    Silent when every site still holds the atom it did. Otherwise it raises and
    names the first disagreement, because the second one is almost always the
    same cause and a list of four hundred is not more informative than one.
    """
    if len(recorded) != len(sites):
        raise PartDriftError(
            f"part {name!r} records {len(recorded)} fingerprints for {len(sites)} sites; "
            "the record is damaged and cannot be checked"
        )
    for index, expected in zip(sites, recorded):
        if _separation(present[index], expected) is not None and (
            (_separation(present[index], expected) or 0.0) <= FINGERPRINT_TOLERANCE
        ):
            continue
        was = expected.split("|")[0]
        raise PartDriftError(
            f"part {name!r} names site {index}, which held {was} where this part was "
            f"recorded and holds {symbols[index]} now; the structure has been reordered "
            "since. Rebuild the part against this structure, or pass verify_parts=False "
            "to draw it at the indices as they stand."
        )


def _matched(recorded: str, present: Sequence[str]) -> list[int]:
    """Every site the fingerprint could be, which should be exactly one."""
    return [
        index
        for index, candidate in enumerate(present)
        if (gap := _separation(candidate, recorded)) is not None
        and gap <= FINGERPRINT_TOLERANCE
    ]


def _hex_color(given: Any, name: str, key: str = "color") -> str:
    """``#rgb`` or ``#rrggbb``, any case, as ``#rrggbb``."""
    text = str(given).strip().lower()
    digits = text[1:] if text.startswith("#") else ""
    if len(digits) == 3:
        digits = "".join(digit * 2 for digit in digits)
    if len(digits) != 6 or any(digit not in "0123456789abcdef" for digit in digits):
        raise ValueError(f"part {name!r} {key} must be '#rgb' or '#rrggbb', not {given!r}")
    return f"#{digits}"


def _draw_style(source: Mapping[str, Any], name: str) -> dict[str, Any] | None:
    """The optional fields this part overrides, validated and browser-named."""
    nested = source.get("style") or {}
    if not isinstance(nested, Mapping):
        raise TypeError(f"part {name!r} has a 'style' that is not a mapping")
    allowed_nested = set(DRAW_STYLE_DOCUMENT_KEYS.values())
    unknown_nested = sorted(set(nested) - allowed_nested)
    if unknown_nested:
        raise ValueError(
            f"part {name!r} style was given {', '.join(repr(key) for key in unknown_nested)}, "
            f"which it does not understand. It takes {', '.join(sorted(allowed_nested))}."
        )

    values = dict(nested)
    for public, document in DRAW_STYLE_DOCUMENT_KEYS.items():
        if public in source:
            values[document] = source[public]
    if not values:
        return None

    for key in ("opacity", "periodicOpacity"):
        if key not in values:
            continue
        value = float(values[key])
        if not 0.0 <= value <= 1.0:
            public = "periodic_opacity" if key == "periodicOpacity" else key
            raise ValueError(f"part {name!r} {public} must be between 0 and 1")
        values[key] = value
    if "fog" in values:
        value = float(values["fog"])
        if value < 0.0:
            raise ValueError(f"part {name!r} fog must be zero or greater")
        values["fog"] = value
    for key in ("atomScale", "stickRadius"):
        if key not in values:
            continue
        value = float(values[key])
        if value < 0.0:
            public = "atom_scale" if key == "atomScale" else "stick_radius"
            raise ValueError(f"part {name!r} {public} must be zero or greater")
        values[key] = value
    if "color" in values:
        values["color"] = _hex_color(values["color"], name)
    if "polyhedraColor" in values:
        values["polyhedraColor"] = _hex_color(values["polyhedraColor"], name, "polyhedra_color")
    if "polyhedra" in values:
        if not isinstance(values["polyhedra"], (bool, np.bool_)):
            raise ValueError(f"part {name!r} polyhedra must be True or False, not {values['polyhedra']!r}")
        values["polyhedra"] = bool(values["polyhedra"])
    if "atomRadii" in values:
        values["atomRadii"] = str(values["atomRadii"])
        if values["atomRadii"] not in {"vdw", "covalent"}:
            raise ValueError(f"part {name!r} atom_radii must be 'vdw' or 'covalent'")
    return values


def _stack(source: Mapping[str, Any], name: str) -> int | None:
    """Where this part sits in the paint order, or ``None`` to be drawn in place.

    A stacked part is still depth-tested against the structure -- a wall it
    stands behind hides it, and what comes out past that wall is what shows --
    but it writes no depth, so stacked parts never occlude one another and the
    paint order decides between them. That is how several positions of one
    molecule become layers a reader can see the shape of rather than a single
    interpenetrating solid. It says nothing about where the atoms are; it says
    what the picture draws first.
    """
    if "stack" not in source:
        return None
    given = source["stack"]
    if given is None or given is False:
        return None
    if isinstance(given, bool) or not isinstance(given, (int, np.integer)):
        raise TypeError(
            f"part {name!r} stack is its place in the paint order, so it is a whole "
            f"number and not {given!r}"
        )
    if given < 0:
        raise ValueError(f"part {name!r} stack counts up from zero, so it cannot be {given}")
    return int(given)


def resolve_parts(
    structure: Any,
    parts: Mapping[str, Any] | None,
    *,
    guest_indices: Sequence[int] = (),
    verify: bool = True,
    bonds: Sequence[tuple[int, int]] = (),
) -> list[dict[str, Any]]:
    """Every named part, resolved against this structure and checked against itself.

    ``with_bonded`` adds to a part's sites their neighbours along ``bonds``, the
    pairs the scene draws as sticks: an element (``"H"``), a list of elements,
    or ``True`` for every neighbour. A stick whose two ends are both in the part
    is the part's, so ``{"sites": [44], "with_bonded": "H"}`` outlines the C, its
    H and the bond between them.

    ``parts`` maps a name to either a selector -- ``"guest"``, ``"framework"``,
    ``"all"``, or a list of site indices -- or to a mapping carrying ``sites``
    and optionally ``bonds`` beside the edge and selective atom-style keys.
    ``opacity``, ``periodic_opacity``, ``fog``, ``atom_radii``, ``atom_scale``
    and ``stick_radius`` override only themselves; every omitted field continues
    to inherit from the atom's guest/framework classification. A part document
    from an earlier run is itself such a mapping, so the output of one run can
    be handed back into the next and is then verified rather than recomputed.
    """
    if not parts:
        return []
    if not isinstance(parts, Mapping):
        raise TypeError("parts is a mapping of name to selector, e.g. parts={'co2': 'guest'}")

    count = len(structure)
    guests = frozenset(int(index) for index in guest_indices)
    present = _fingerprints(structure)
    symbols = [entry.split("|")[0] for entry in present]

    resolved: list[dict[str, Any]] = []
    owner: dict[int, str] = {}

    for name, value in parts.items():
        source: Mapping[str, Any] = value if isinstance(value, Mapping) else {"sites": value}
        understood = set(EDGE_KEYS) | set(DRAW_STYLE_KEYS) | set(MEMBER_KEYS) | {"name"}
        unknown = sorted(set(source) - understood)
        if unknown:
            raise ValueError(
                f"part {name!r} was given {', '.join(repr(key) for key in unknown)}, which "
                f"it does not understand. It takes {', '.join(MEMBER_KEYS)} and "
                f"{', '.join(EDGE_KEYS)} and {', '.join(DRAW_STYLE_KEYS)}."
            )
        if "sites" not in source:
            raise ValueError(f"part {name!r} is a mapping with no 'sites'; say what it holds")

        sites = sites_from(source["sites"], name=name, count=count, guests=guests)
        if source.get("with_bonded") not in (None, False):
            sites += bonded_sites(source["with_bonded"], name=name, sites=sites, symbols=symbols, bonds=bonds)
        outside = sorted({index for index in sites if index < 0 or index >= count})
        if outside:
            raise IndexError(
                f"part {name!r} names sites {outside}, which this structure "
                f"({count} sites) does not have"
            )
        if not sites:
            raise ValueError(
                f"part {name!r} selected no atoms. A part that draws nothing is almost "
                "always a selector that missed; remove it or widen it."
            )

        recorded = source.get("fingerprints")
        if recorded and verify:
            _verified(name, sites, recorded, present, symbols)

        for index in sites:
            held = owner.get(index)
            if held is not None and held != name:
                shared = sorted(set(sites) & {site for site, who in owner.items() if who == held})
                raise ValueError(
                    f"parts {held!r} and {name!r} both claim site"
                    f"{'s' if len(shared) > 1 else ''} {shared if len(shared) > 1 else shared[0]}; "
                    "an atom belongs to one part. Remove it from one of them."
                )
            owner[index] = name

        style = _draw_style(source, str(name))
        stack = _stack(source, str(name))
        resolved.append(
            {
                "name": str(name),
                "sites": sites,
                "bonds": bonds_from(source.get("bonds"), name=name, count=count),
                "fingerprints": [present[index] for index in sites],
                "edge": _edge(source, str(name)),
                **({"style": style} if style is not None else {}),
                **({"stack": stack} if stack is not None else {}),
            }
        )

    return resolved


def rebind_parts(structure: Any, parts: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """Move parts recorded against one structure onto another, by fingerprint.

    The way out of the drift :func:`resolve_parts` refuses to draw through. Each
    site is looked up by what it is and where it sits rather than by where it
    used to be in the list, so a part survives a re-read that sorted the sites.
    A fingerprint matching nothing, or matching more than one site, raises: both
    are questions about what the caller meant and neither has a safe guess.
    """
    present = _fingerprints(structure)
    rebound: list[dict[str, Any]] = []
    for part in parts:
        name = part.get("name", "?")
        sites: list[int] = []
        for recorded in part.get("fingerprints") or ():
            found = _matched(recorded, present)
            if not found:
                raise PartDriftError(
                    f"part {name!r} names {recorded.split('|')[0]} at "
                    f"({', '.join(recorded.split('|')[1:])}), which this structure has no atom at"
                )
            if len(found) > 1:
                raise PartDriftError(
                    f"part {name!r} names an atom that matches sites {found} in this "
                    f"structure; it is not unique here and cannot be moved over"
                )
            sites.append(found[0])
        rebound.append(
            {**part, "sites": sites, "fingerprints": list(part.get("fingerprints") or ())}
        )
    return rebound


def parts_summary(parts: Sequence[Mapping[str, Any]]) -> str:
    """What the call did, in the two lines worth reading.

    The fact that changes what somebody does next is how many atoms each
    selector actually caught -- a selector that meant to name a CO2 and named
    four hundred atoms is the common mistake, and the count is where it shows.
    The defaults are named once at the end rather than repeated per part, and
    only when some part actually took one.
    """
    if not parts:
        return ""
    default = {
        "color": DEFAULT_EDGE_COLOR,
        "width": DEFAULT_EDGE_WIDTH,
        "through": DEFAULT_EDGE_THROUGH,
        "opacity": DEFAULT_EDGE_OPACITY,
    }
    described = []
    took_default = False
    for part in parts:
        edge = part.get("edge")
        count = len(part.get("sites") or ())
        atoms = f"{count} atom{'' if count == 1 else 's'}"
        if edge is None:
            described.append(f"{part['name']} ({atoms}, no border)")
        elif edge == default:
            described.append(f"{part['name']} ({atoms})")
            took_default = True
        else:
            described.append(f"{part['name']} ({atoms}, {edge['color']})")
    lines = [f"parts drawn — {', '.join(described)}."]
    if took_default:
        lines.append(
            f"Unstated borders are {DEFAULT_EDGE_COLOR} at {DEFAULT_EDGE_WIDTH} Å, "
            "drawn through the structure."
        )
    return "\n".join(lines)
