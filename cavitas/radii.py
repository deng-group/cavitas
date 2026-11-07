"""The sizes cavitas measures a structure with, and draws one at.

Three tables, for three jobs that must not be confused. The first is the kinetic
diameter of a guest molecule, which sizes the cavity search: it answers "is this
cavity large enough to hold that molecule". The second is the van der Waals
radius of an element, which sizes the picture when an atom is drawn whole: it
answers "how much room does this atom keep from one it is not joined to". The
third is the covalent radius, which sizes the picture when an atom is drawn
bonded, and which also decides which pairs are bonded at all: it answers "how
large is this atom while it is joined to its neighbours". Two bonded atoms just
touch at the third and interpenetrate deeply at the second, and neither is more
correct than the other -- they are answers to different questions, and the scene
says which one it is asking.

A bare numerical floor on cavity radius carries no meaning: 0.3 A is a
numerical guard, not a statement about what fits. Deriving the floor from a
named guest makes the returned list mean "cavities large enough to hold this
molecule", which is the only claim a single static structure supports. Whether
the molecule can reach one of them is a question about a moving framework, and
cavitas does not answer it.

Values are kinetic diameters in angstrom, taken from the set tabulated for
aluminium formate by Evans et al., Chem. Mater. 37 (2025) 7102-7114, DOI
10.1021/acs.chemmater.5c01157, and corroborated for O2, N2 and CO2 by the
aluminium formate air-separation study. Excluding candidates below the guest
kinetic diameter follows established screening practice; ODAC23 discards
frameworks whose pore-limiting diameter falls under the 3.30 A CO2 value as
too small to hold the molecule.

Keys match the ASE g2 molecule names that ``insert_guest`` accepts, so the same
string sizes the search and places the molecule.

The tables sit above both packages because both read them: cavity detection
sizes its inclusion floor from the first, and the guest search names its
molecules by the same keys. The viewer reads the other two for the same reason,
and the bonding rule reads the third.
"""

from __future__ import annotations

import json
from functools import lru_cache
from importlib.resources import files


KINETIC_DIAMETERS: dict[str, float] = {
    "He": 2.60,
    "Ne": 2.75,
    "H2": 2.89,
    "C2H2": 3.30,
    "CO2": 3.30,
    "Ar": 3.40,
    "O2": 3.46,
    "N2": 3.64,
}


def guest_probe_radius(guest: str) -> float:
    """Half the kinetic diameter of ``guest``, in angstrom.

    Raises for an unlisted guest rather than guessing, because a wrong radius
    silently changes which cavities are reported.
    """
    try:
        return KINETIC_DIAMETERS[guest] / 2.0
    except KeyError:
        known = ", ".join(sorted(KINETIC_DIAMETERS))
        raise KeyError(
            f"no kinetic diameter is tabulated for {guest!r}; "
            f"known guests are {known}. Pass min_radius explicitly, or add a "
            f"sourced value to KINETIC_DIAMETERS."
        ) from None


#: Van der Waals radius in angstrom, by element symbol.
#:
#: Every atom in the viewer is drawn as a sphere at some fraction of its radius,
#: so this table is the difference between a picture that says something about a
#: structure and a diagram of where its atoms are. It is carried here because
#: every table the renderers reach for by default is wrong for this one:
#: 3Dmol's own is Bondi 1964 as published, fifty-four elements with a flat 1.5 A
#: for everything else, and ASE's is the same set with a NaN in every gap. Bondi
#: never tabulated most metals, so Sc, Ti, V, Cr, Mn, Fe, Co, Y, Zr, Nb, Mo, Ru,
#: Rh, Hf, Ta, W, Re, Os, Ir, every lanthanide and Th all came out at that
#: placeholder — in a viewer whose subject is metal-organic frameworks, where the
#: metal node is the whole structural claim.
#:
#: The values are Alvarez, *A cartography of the van der Waals territories*,
#: Dalton Trans. 42 (2013) 8617-8636, DOI 10.1039/C3DT50599E, which derives a
#: radius for every element up to Cm from the interatomic distances actually
#: observed in the Cambridge and inorganic crystal structure databases. It is
#: used whole rather than patched over Bondi's where Bondi has an entry: the two
#: disagree by a lot on metals — Bondi's Cu is 1.40 A against Alvarez's 2.38 A,
#: because Bondi derived his metal radii from a different quantity entirely — and
#: a picture drawing Ni from one table and Fe from the other would put a made-up
#: size difference between two atoms of the same row.
#:
#: ``web/src/lib/elements.ts`` carries the same numbers for the browser, and
#: ``tests/test_atom_sizes.py`` holds the two files to each other.
#:
#: This is a *drawing* radius, and deliberately not the radius a collision is
#: measured with. That one comes from pymatgen through
#: :func:`cavitas.guest.geometry._element_radius`, and it has to stay there
#: because an insertion search already placed every guest with it; a margin found
#: against a different radius would disagree with the search that reported it.
VAN_DER_WAALS_RADII: dict[str, float] = {
    "H": 1.20, "He": 1.43,
    "Li": 2.12, "Be": 1.98, "B": 1.91, "C": 1.77, "N": 1.66, "O": 1.50, "F": 1.46, "Ne": 1.58,
    "Na": 2.50, "Mg": 2.51, "Al": 2.25, "Si": 2.19, "P": 1.90, "S": 1.89, "Cl": 1.82, "Ar": 1.83,
    "K": 2.73, "Ca": 2.62,
    "Sc": 2.58, "Ti": 2.46, "V": 2.42, "Cr": 2.45, "Mn": 2.45, "Fe": 2.44, "Co": 2.40, "Ni": 2.40,
    "Cu": 2.38, "Zn": 2.39,
    "Ga": 2.32, "Ge": 2.29, "As": 1.88, "Se": 1.82, "Br": 1.86, "Kr": 2.25,
    "Rb": 3.21, "Sr": 2.84,
    "Y": 2.75, "Zr": 2.52, "Nb": 2.56, "Mo": 2.45, "Tc": 2.44, "Ru": 2.46, "Rh": 2.44, "Pd": 2.15,
    "Ag": 2.53, "Cd": 2.49,
    "In": 2.43, "Sn": 2.42, "Sb": 2.47, "Te": 1.99, "I": 2.04, "Xe": 2.06,
    "Cs": 3.48, "Ba": 3.03,
    "La": 2.98, "Ce": 2.88, "Pr": 2.92, "Nd": 2.95, "Sm": 2.90, "Eu": 2.87, "Gd": 2.83,
    "Tb": 2.79, "Dy": 2.87, "Ho": 2.81, "Er": 2.83, "Tm": 2.79, "Yb": 2.80, "Lu": 2.74,
    "Hf": 2.63, "Ta": 2.53, "W": 2.57, "Re": 2.49, "Os": 2.48, "Ir": 2.41, "Pt": 2.29,
    "Au": 2.32, "Hg": 2.45,
    "Tl": 2.47, "Pb": 2.60, "Bi": 2.54, "Po": 2.93, "At": 2.88, "Rn": 2.71,
    "Fr": 3.02, "Ra": 2.84,
    "Ac": 2.47, "Th": 2.40, "Pa": 2.43, "U": 2.41, "Np": 2.43, "Pu": 2.43, "Am": 2.44, "Cm": 2.45,
}

#: What an element with no measured radius is drawn at, in angstrom.
#:
#: Alvarez stops at Cm, and has no entry for Pm, which has no stable isotope and
#: so appears in no crystal structure to measure. Nothing else is missing. A
#: structure containing one of those is drawn rather than refused — the scene is
#: a readout, and losing it entirely over one atom is the larger failure — and
#: 2.0 A is small enough that such an atom cannot dominate the picture.
UNTABULATED_RADIUS = 2.0

#: The symbol a dummy atom carries: a site with no element, such as a TIP4P water's massless charge site (`MW`) or a placeholder in a coarse model. It follows ASE, where ``X`` is atomic number 0, and Biopython, which marks an atom it cannot identify ``X``.
DUMMY_SYMBOL = "X"

#: What a dummy atom is drawn at, in angstrom, bonded or whole: small enough to sit inside the atom it usually stands beside, since it is a point and not an atom.
DUMMY_RADIUS = 0.3


def element_radius(symbol: str) -> float:
    """The radius ``symbol`` is drawn at, in angstrom.

    Unlike :func:`guest_probe_radius` this never raises. A radius that sizes a
    search decides which cavities are reported, so guessing one is a silently
    wrong result; a radius that sizes a sphere decides how that sphere looks, and
    refusing to draw a structure over a single exotic atom is the worse failure.
    """
    if symbol.capitalize() == DUMMY_SYMBOL:
        return DUMMY_RADIUS
    return VAN_DER_WAALS_RADII.get(symbol.capitalize(), UNTABULATED_RADIUS)


#: The radius tables that ship as data, by the name a rule names them under.
#:
#: They are data rather than code because a bonding rule is a stored decision: a
#: corpus keyed on "Cordero x 1.3" has to mean the same thing after this package
#: is edited, and a table written into a module does not survive that. See
#: :mod:`cavitas.bonding`, which chooses between them.
RADII_FILES = {
    "cordero-2008": "cordero-2008.json",
    "pymatgen-atomic": "pymatgen-atomic.json",
}

#: The covalent table, named once so the things that read it cannot drift apart.
#:
#: It sizes the bonds -- it is what decides which pairs are bonded at all -- and
#: it sizes the atoms when the viewer is asked to draw them bonded rather than
#: whole. Those are one claim about how large an atom is while it is joined to
#: its neighbours, so they are one table. The browser does not copy it either:
#: ``web/src/lib/elements.ts`` imports ``data/cordero-2008.json`` outright, which
#: is what makes a drift impossible rather than merely tested for.
COVALENT_TABLE = "cordero-2008"


@lru_cache(maxsize=None)
def radii_table(name: str) -> dict[str, float]:
    """One shipped radius table, by name, as ``{symbol: radius}`` in angstrom."""
    try:
        resource = files("cavitas").joinpath("data", RADII_FILES[name])
    except KeyError as exc:
        choices = ", ".join(sorted(RADII_FILES))
        raise ValueError(f"unknown radii table {name!r}; use one of: {choices}") from exc
    payload = json.loads(resource.read_text(encoding="utf-8"))
    return {str(symbol): float(value) for symbol, value in payload["radii"].items()}


#: What an element with no tabulated covalent radius is drawn at, in angstrom.
#:
#: Cordero reaches Cm and has no gaps below it, so this is for the elements past
#: the end of the table rather than for holes in it. It is well under the
#: smallest metal there, because an atom nobody has measured must not be the
#: largest thing in the picture.
UNTABULATED_COVALENT_RADIUS = 1.6


def covalent_radius(symbol: str) -> float:
    """The radius ``symbol`` is drawn at when atoms are drawn bonded, in angstrom.

    The size an atom has *while joined to its neighbours*, which is smaller than
    the room it keeps from an atom it is not joined to: two bonded atoms at these
    radii just touch, where at their van der Waals radii they interpenetrate
    deeply. It is the right table for reading a structure and the wrong one for
    measuring space, and :func:`element_radius` is the other way round.

    Never raises, for the reason :func:`element_radius` never raises.
    """
    if symbol.capitalize() == DUMMY_SYMBOL:
        return DUMMY_RADIUS
    return radii_table(COVALENT_TABLE).get(symbol.capitalize(), UNTABULATED_COVALENT_RADIUS)
