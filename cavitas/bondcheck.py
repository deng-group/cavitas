"""Whether the bonding a picture is about to be drawn from looks right.

A viewer draws the bonds it is handed, and the bonds it is handed come out of a
rule with a number in it: two atoms are bonded when they sit within
``scale × (r₁ + r₂) + offset``. That rule is a cliff. A pair a hundredth of an
angstrom past its cutoff is drawn as empty space, exactly like a pair that was
never near; a metal whose sixth oxygen falls outside draws its octahedron as a
square pyramid, and nothing on the screen says the difference between "not
bonded" and "not bonded *by this rule*".

So the rule's own misgivings are reported rather than left to be noticed. Three
things are worth saying and each one is a different mistake:

* a bond drawn much longer than the others of its kind, which is usually a
  disordered site or a structure the rule is too generous for;
* a contact that came within a hair of its cutoff and was refused, which is the
  cliff and is what silently costs a coordination sphere an arm;
* a framework atom left with no bond at all, which is a ball floating in the
  picture and is almost never what the file meant.

The same three readings are worth making when the bonds were supplied through
``bonds=`` rather than perceived, and ``supplied=True`` says so. A stick is too
long and an atom has none whoever chose them; what changes is that the rule is
not named for a picture it did not draw, and that a caller who already wrote the
list out by hand is not told to write it out by hand.

Nothing here changes what is drawn. It is a warning, it names the remedy, and
it is silent on a structure that has none of the three -- which is the common
case, and is why it can be on by default.
"""

from __future__ import annotations

import warnings
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any

import numpy as np

#: How far past the median length of its own element pair a bond is drawn grey.
#:
#: The same 0.15 the viewer greys at (``stretchedBondThreshold`` in
#: ``web/src/state/defaults.ts``), so what is warned about here and what is
#: drawn differently there are the same set rather than two opinions.
STRETCHED = 0.15

#: How far past its cutoff a refused contact has to be before it stops being
#: a near miss worth mentioning. The viewer's ``declinedBondThreshold``.
NEAR_MISS = 0.1

#: The most individual pairs a message names before it stops listing them.
NAMED = 3


class BondingWarning(UserWarning):
    """Raised when the perceived bonding has something in it worth looking at."""


def _stretched_and_bonded(
    bonds: Sequence[dict[str, Any]], cross_bonds: Sequence[dict[str, Any]], count: int
) -> tuple[list[dict[str, Any]], np.ndarray]:
    """The bonds drawn stretched, most first, and whether each site has a bond: read off the columns a large scene
    holds (``cavitas/studio/records.py``) rather than off a record a bond."""
    bonded = np.zeros(count, dtype=bool)
    if all(hasattr(held, "strain") for held in (bonds, cross_bonds)):
        inside = len(bonds)
        found = np.concatenate([
            np.flatnonzero(bonds.strain > STRETCHED), inside + np.flatnonzero(cross_bonds.strain > STRETCHED)  # type: ignore[attr-defined]
        ])
        strain = np.concatenate([bonds.strain[found[found < inside]], cross_bonds.strain[found[found >= inside] - inside]])  # type: ignore[attr-defined]
        found = found[np.argsort(-strain, kind="stable")]
        stretched = [bonds[at] if at < inside else cross_bonds[at - inside] for at in found.tolist()]
        for held in (bonds, cross_bonds):
            bonded[held.ends.ravel()] = True  # type: ignore[attr-defined]
        return stretched, bonded
    drawn = [*bonds, *cross_bonds]
    stretched = sorted(
        (bond for bond in drawn if float(bond.get("strain", 0.0)) > STRETCHED),
        key=lambda bond: -float(bond["strain"]),
    )
    ends = [int(bond[end]) for bond in drawn for end in ("start", "end")]
    bonded[[end for end in ends if 0 <= end < count]] = True
    return stretched, bonded


def _named(entries: Sequence[str]) -> str:
    listed = ", ".join(entries[:NAMED])
    return listed if len(entries) <= NAMED else f"{listed} and {len(entries) - NAMED} more"


def _pair(symbols: Sequence[str], entry: dict[str, Any]) -> str:
    """One pair named the way a chemist would, either way round."""
    first, second = symbols[entry["start"]], symbols[entry["end"]]
    return f"{first}\u2013{second}" if first <= second else f"{second}\u2013{first}"


def _grouped(
    symbols: Sequence[str],
    entries: Sequence[dict[str, Any]],
    say: Any,
) -> str:
    """Element pairs rather than individual bonds, because a lattice repeats.

    Forty-eight identical Al-O contacts are one fact about the rule and not
    forty-eight facts, and a message that lists the first three of them three
    times says less than one that says how many there are.
    """
    families: dict[str, list[dict[str, Any]]] = {}
    for entry in entries:
        families.setdefault(_pair(symbols, entry), []).append(entry)
    return _named([say(pair, found) for pair, found in families.items()])


def check_perceived_bonds(
    symbols: Sequence[str],
    bonds: Sequence[dict[str, Any]],
    cross_bonds: Sequence[dict[str, Any]],
    declined: Sequence[dict[str, Any]],
    *,
    guest_indices: Sequence[int] = (),
    description: str = "",
    supplied: bool = False,
) -> str:
    """Say what is odd about this bonding, or nothing at all.

    Returns the message it warned with, so a caller that would rather print it
    than raise a warning has it, and so a test can assert on the words rather
    than on whether a warning happened to be filtered.

    ``supplied`` says the bonds came from the caller rather than from a rule.
    The findings are the same either way -- a stick is too long or an atom has
    none whoever chose it -- but the rule must not be named for a decision it
    did not make, and a caller who has already written the list out by hand
    must not be told to write it out by hand.
    """
    guests = set(int(index) for index in guest_indices)
    notes: list[str] = []

    stretched, bonded = _stretched_and_bonded(bonds, cross_bonds, len(symbols))
    if stretched:
        named = _grouped(
            symbols,
            stretched,
            lambda pair, found: (
                f"{len(found)}\u00d7 {pair} up to {max(float(b['length']) for b in found):.3f} \u00c5 "
                f"({max(float(b['strain']) for b in found) * 100:+.0f}%)"
            ),
        )
        notes.append(
            f"{len(stretched)} bond{'s' if len(stretched) != 1 else ''} drawn more than "
            f"{STRETCHED:.0%} longer than the median of its own element pair: {named}. "
            "Those are drawn grey. A disordered or partly occupied site does this, and "
            "so does a rule that is too generous for the structure."
        )

    misses = sorted(
        (
            contact
            for contact in declined
            if float(contact.get("cutoff", 0.0)) > 0
            and float(contact["length"]) / float(contact["cutoff"]) - 1.0 <= NEAR_MISS
        ),
        key=lambda contact: float(contact["length"]) / float(contact["cutoff"]),
    )
    if misses:
        named = _grouped(
            symbols,
            misses,
            lambda pair, found: (
                f"{len(found)}\u00d7 {pair}, nearest "
                f"{min(float(c['length']) for c in found):.3f} \u00c5 against a cutoff of "
                f"{min(float(c['cutoff']) for c in found):.3f} \u00c5"
            ),
        )
        notes.append(
            f"{len(misses)} contact{'s' if len(misses) != 1 else ''} came within "
            f"{NEAR_MISS:.0%} of the cutoff and were refused: {named}. A cutoff is a cliff "
            "and these fell just past it; the viewer dashes them, and "
            "polyhedra_from='contacts' lets a solid take a corner from one."
        )

    unbonded = ~bonded
    unbonded[[index for index in guests if 0 <= index < len(symbols)]] = False
    alone = np.flatnonzero(unbonded).tolist()
    if alone:
        counts: dict[str, int] = {}
        for index in alone:
            counts[symbols[index]] = counts.get(symbols[index], 0) + 1
        named = _named([f"{count}× {symbol}" for symbol, count in sorted(counts.items())])
        notes.append(
            f"{len(alone)} framework atom{'s' if len(alone) != 1 else ''} ended with no "
            f"bond at all: {named}. Those are drawn as bare spheres."
        )

    if not notes:
        return ""
    rule = f" under {description}" if description and not supplied else ""
    source = "the bonds supplied for this picture leave" if supplied else f"the bonding{rule} leaves"
    remedy = (
        "Those bonds were drawn as given and none of them was perceived, so the "
        "remedy is in the list itself."
        if supplied
        else "Pass bonding= a cavitas.Bonding to change the rule — scale= moves every "
        "cutoff, pairs={'Al-O': 2.2} moves one — or bonds= an explicit list to state "
        "them outright."
    )
    message = (
        f"{source} something worth looking at before you read this picture. "
        + " ".join(notes)
        + " "
        + remedy
    )
    held = _held.get()
    if held is None:
        warnings.warn(message, BondingWarning, stacklevel=3)
    else:
        held.append(message)
    return message


_held: ContextVar[list[str] | None] = ContextVar("held", default=None)


@contextmanager
def once_for(count: int) -> Iterator[None]:
    """Say what is found in the ``count`` structures drawn meanwhile once, by the first it is found in."""
    held: list[str] = []
    token = _held.set(held)
    try:
        yield
    finally:
        _held.reset(token)
        if held:
            more = f" The same goes for {len(held) - 1} more of the {count} structures, in numbers of their own." if len(held) > 1 else ""
            warnings.warn(held[0] + more, BondingWarning, stacklevel=4)
