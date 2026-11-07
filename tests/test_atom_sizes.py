"""The table every renderer draws an atom from, and that there is only one of it.

An atom's size is written twice — once in :mod:`cavitas.radii` for the notebook
scene and the exported mesh, once in ``web/src/lib/elements.ts`` for the panelled
viewer — because the browser cannot call Python between frames. Two copies of one
quantity is a drift risk, and the answer here is the same as everywhere else in
this package: the two files are pinned to each other, and neither can be edited
alone without this failing.

The other claim is coverage. The whole reason the table exists is that every
table the renderers reach for by default runs out: 3Dmol's is Bondi 1964 as
published and ASE's is the same set with a NaN in each gap, and Bondi's gaps are
the transition metals — which in a metal-organic framework is the node.
"""

from __future__ import annotations

import re
from pathlib import Path

import cavitas
from cavitas.radii import UNTABULATED_RADIUS, VAN_DER_WAALS_RADII, element_radius


def _typescript_table() -> dict[str, float]:
    """The same table as the browser reads it, parsed out of its module."""
    source = (Path(cavitas.__file__).parents[1] / "web" / "src" / "lib" / "elements.ts").read_text(
        encoding="utf-8"
    )
    body = source.split("VAN_DER_WAALS_RADII", 1)[1].split("{", 1)[1].split("};", 1)[0]
    return {symbol: float(value) for symbol, value in re.findall(r"([A-Z][a-z]?):\s*([\d.]+)", body)}


def _typescript_constant(name: str) -> float:
    source = (Path(cavitas.__file__).parents[1] / "web" / "src" / "lib" / "elements.ts").read_text(
        encoding="utf-8"
    )
    return float(re.search(rf"{name}\s*=\s*([\d.]+)", source).group(1))


#: Every element up to curium, which is where measured van der Waals data ends.
PERIODIC_TABLE = """
H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn
Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La
Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po
At Rn Fr Ra Ac Th Pa U Np Pu Am Cm
""".split()


def test_the_browser_reads_the_same_radii_as_python() -> None:
    assert _typescript_table() == VAN_DER_WAALS_RADII
    assert _typescript_constant("UNTABULATED_RADIUS") == UNTABULATED_RADIUS


def test_every_measurable_element_up_to_curium_is_tabulated() -> None:
    # Promethium has no stable isotope, so it sits in no crystal structure to
    # measure and no measured table carries it. It is the one gap.
    missing = [element for element in PERIODIC_TABLE if element not in VAN_DER_WAALS_RADII]
    assert missing == ["Pm"]


def test_the_metals_bondi_never_tabulated_are_here_and_are_not_placeholders() -> None:
    """These are the atoms 3Dmol and ASE hand back 1.5 A or a NaN for."""
    nodes = ["Sc", "Ti", "V", "Cr", "Mn", "Fe", "Co", "Y", "Zr", "Nb", "Mo", "Hf", "Ta", "W", "La", "Th"]
    assert all(element_radius(element) > 2.0 for element in nodes)


def test_every_radius_is_a_plausible_van_der_waals_radius() -> None:
    assert all(1.0 < radius < 4.0 for radius in VAN_DER_WAALS_RADII.values())
    assert min(VAN_DER_WAALS_RADII, key=VAN_DER_WAALS_RADII.get) == "H"


def test_an_element_with_no_measured_radius_is_drawn_rather_than_refused() -> None:
    assert element_radius("Pm") == UNTABULATED_RADIUS
    assert element_radius("Og") == UNTABULATED_RADIUS


def test_a_symbol_in_any_casing_finds_its_element() -> None:
    assert element_radius("fe") == VAN_DER_WAALS_RADII["Fe"]
    assert element_radius("SI") == VAN_DER_WAALS_RADII["Si"]
