"""Bond order read off the bonds themselves: what each atom has, against what it takes.

An atom of a molecule holds a known number of bonds -- carbon four, nitrogen
three, oxygen two -- and a perceived topology says how many it was given. The
difference is what is missing, and a bond whose two ends are both missing
something is the bond that carries it: a CO2 carbon is two short and each of
its oxygens one, so both C-O bonds take a second stroke; an acetylene carbon is
two short with one partner to spend it on, so the C-C takes two more and is
drawn as a triple.

Two rules bound this, and both are about refusing rather than guessing.

**Only finite molecules.** A metal's coordination number is not a valence --
an aluminium with six oxygens around it is missing nothing and has exceeded
nothing, it is simply not this kind of atom -- so an extended framework is left
alone entirely and its sticks stay single. What is inferred here is inferred
about guests, which are molecules, and about nothing else.

**What does not resolve stays single.** A radical, a charged fragment, a
hypervalent sulphur, a structure whose hydrogens were never placed: each leaves
a deficiency that no pairing spends, and the answer is a single bond and a
count of what was left rather than a double bond placed to balance the books.

Aromatic rings are the one pattern read as a whole rather than pair by pair. A
five- or six-membered ring whose every atom is exactly one short has no
Kekule structure the geometry prefers, so every bond in it is delocalized --
order 4, which the viewer draws as PyMOL does -- instead of alternating single
and double on an arbitrary phase.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Iterable, Mapping, Sequence

from .topology import Bond

#: How many bonds an atom of each element holds in a neutral molecule. An
#: element absent from this table takes no inferred order: silence is what
#: "this rule does not know" looks like, and it leaves the bond single.
VALENCE = {
    "H": 1,
    "B": 3,
    "C": 4,
    "N": 3,
    "O": 2,
    "F": 1,
    "Si": 4,
    "P": 3,
    "S": 2,
    "Cl": 1,
    "Se": 2,
    "Br": 1,
    "I": 1,
}

#: Ring sizes read as delocalized when every atom in them is one bond short.
AROMATIC_RING_SIZES = (5, 6)

#: The order a delocalized bond carries. Not a bond and a half: the viewer draws
#: it as a full stick with broken strokes beside it, which is a statement that
#: the ring is delocalized rather than a claim about which pair took the double.
AROMATIC = 4


def _degrees(bonds: Sequence[Bond]) -> dict[int, int]:
    found: dict[int, int] = defaultdict(int)
    for first, second, _image in bonds:
        found[first] += 1
        found[second] += 1
    return found


def _neighbours(bonds: Sequence[Bond]) -> dict[int, set[int]]:
    found: dict[int, set[int]] = defaultdict(set)
    for first, second, _image in bonds:
        found[first].add(second)
        found[second].add(first)
    return found


def _rings(short: set[int], neighbours: Mapping[int, set[int]]) -> list[set[int]]:
    """Connected runs of one-short atoms that are a plain ring and nothing else.

    Every atom of the run has exactly two neighbours inside it, and the run is
    one of the sizes a delocalized ring comes in. A fused system fails this --
    its shared atoms have three -- and falls through to the pairing below, which
    gives it a Kekule structure rather than calling the whole thing aromatic.
    """
    found: list[set[int]] = []
    seen: set[int] = set()
    for atom in sorted(short):
        if atom in seen:
            continue
        run = {atom}
        edge = [atom]
        while edge:
            here = edge.pop()
            for other in sorted(neighbours[here] & short):
                if other not in run:
                    run.add(other)
                    edge.append(other)
        seen |= run
        if len(run) in AROMATIC_RING_SIZES and all(
            len(neighbours[member] & run) == 2 for member in run
        ):
            found.append(run)
    return found


def _molecule_orders(
    symbols: Sequence[str],
    unit: Sequence[int],
    drawn: Sequence[Bond],
) -> dict[Bond, int]:
    """One molecule's multiple bonds, or nothing at all if they do not balance."""
    if any(symbols[atom] not in VALENCE for atom in unit):
        return {}
    degrees = _degrees(drawn)
    neighbours = _neighbours(drawn)
    missing = {atom: VALENCE[symbols[atom]] - degrees[atom] for atom in unit}
    if any(short < 0 for short in missing.values()):
        return {}
    orders: dict[Bond, int] = {}

    for ring in _rings({atom for atom, short in missing.items() if short == 1}, neighbours):
        for first, second, image in drawn:
            if first in ring and second in ring:
                orders[(first, second, image)] = AROMATIC
        for atom in ring:
            missing[atom] = 0

    # The forced pairs first: an atom with one deficient partner has no choice,
    # and spending those before the free ones keeps the result independent of
    # the order the bonds arrived in.
    while any(missing.values()):
        candidates = [
            bond
            for bond in drawn
            if missing[bond[0]] > 0 and missing[bond[1]] > 0 and orders.get(bond, 1) < 3
        ]
        if not candidates:
            # Something is short and nothing it is bonded to can carry it: a
            # radical, an ion, or a molecule read from a structure whose
            # hydrogens were never placed. Drawing a double bond somewhere to
            # balance the books would be inventing the one fact this rule is
            # supposed to be reading, so the molecule keeps single sticks.
            return {}
        forced = [
            bond
            for bond in candidates
            if sum(1 for other in candidates if bond[0] in other[:2]) == 1
            or sum(1 for other in candidates if bond[1] in other[:2]) == 1
        ]
        first, second, image = min(forced or candidates)
        orders[(first, second, image)] = orders.get((first, second, image), 1) + 1
        missing[first] -= 1
        missing[second] -= 1
    return orders


def perceive_bond_orders(
    symbols: Sequence[str],
    bonds: Iterable[Bond],
    units: Iterable[Sequence[int]],
) -> dict[Bond, int]:
    """The multiple bonds of each finite molecule, by what its atoms are missing.

    ``units`` are the finite molecules of the topology; bonds outside them are
    not considered at all. The result names only the bonds that carry an order
    above one, so an empty result means everything drawn is a single bond.

    A molecule is read all at once and kept only if every one of its atoms ends
    with nothing missing. Half an answer is not a smaller answer here: a carbon
    left two bonds short after a double bond was placed means the rule was
    reading something it does not understand, and the bond it already placed is
    as likely to be wrong as the ones it could not.
    """
    members = [set(unit) for unit in units]
    holding: dict[int, list[int]] = {}
    for at, unit in enumerate(members):
        for site in unit:
            holding.setdefault(site, []).append(at)
    drawn: list[list[Bond]] = [[] for _unit in members]
    for first, second, image in bonds:
        if first != second:
            for at in holding.get(first, ()):
                if second in members[at]:
                    drawn[at].append((first, second, image))
    orders: dict[Bond, int] = {}
    for unit, inside in zip(members, drawn):
        if inside:
            orders.update(_molecule_orders(symbols, tuple(unit), inside))
    return orders
