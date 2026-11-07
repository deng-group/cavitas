"""The colour every renderer draws an atom in, and that there is only one of it.

An element's colour is written twice — once in ``cavitas/data/jmol-colors.json``
for the notebook scene, the exported mesh and the printed legend, once in
``web/src/lib/colors.ts`` for the panelled viewer — because the browser cannot
call Python between frames. That is the same arrangement
:mod:`tests.test_atom_sizes` holds the radii in, and for the same reason: two
copies of one quantity is a drift risk, so the two files are pinned to each
other and neither can be edited alone without this failing.

The history matters, because it is what this replaces. The palette used to be
borrowed three separate ways — the browser read it off ``$3Dmol``, the cavity
palette read ASE's ``jmol_colors``, and the mesh exporter read ASE again behind
an override table of its own — so a figure, the model exported from it and the
legend printed beside it each took a different project's word for what colour
oxygen is. They happened to agree. Nothing made them agree.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import cavitas
from cavitas.colors import UNTABULATED_COLOR, element_color, element_colors, element_rgb


#: Hydrogen is cool white rather than Jmol's white, so it stands out on the white background.
DEPARTURES_FROM_JMOL = {"H": "#e6eef7"}


def _typescript_table() -> dict[str, str]:
    """The same table as the browser reads it, parsed out of its module."""
    source = (Path(cavitas.__file__).parents[1] / "web" / "src" / "lib" / "colors.ts").read_text(
        encoding="utf-8"
    )
    body = source.split("ELEMENT_COLORS", 1)[1].split("{", 1)[1].split("};", 1)[0]
    return {
        symbol: f"#{value.lower()}"
        for symbol, value in re.findall(r"([A-Z][a-z]?):\s*0x([0-9a-fA-F]{6})", body)
    }


def _typescript_constant(name: str) -> str:
    source = (Path(cavitas.__file__).parents[1] / "web" / "src" / "lib" / "colors.ts").read_text(
        encoding="utf-8"
    )
    found = re.search(name + r"\s*=\s*0x([0-9a-fA-F]{6})", source)
    return "#" + found.group(1).lower()


def test_the_browser_draws_the_same_colours_as_python() -> None:
    assert _typescript_table() == element_colors()
    assert _typescript_constant("UNTABULATED_COLOR") == UNTABULATED_COLOR


def test_the_table_is_jmol_as_both_transcriptions_of_it_agreed() -> None:
    """Byte equality against the palette the viewer drew before it owned one.

    This is the acceptance the extraction was done under: every element the old
    renderer had a colour for comes out the same colour now, so no figure made
    before this changes. ASE carries the other transcription and is a dependency
    already, so it can stand in for the one that has been removed.
    """
    from ase.data import atomic_numbers
    from ase.data.colors import jmol_colors

    for symbol, color in element_colors().items():
        if symbol in DEPARTURES_FROM_JMOL:
            assert color == DEPARTURES_FROM_JMOL[symbol]
            continue
        number = atomic_numbers[symbol]
        elsewhere = "#" + "".join(f"{round(channel * 255):02x}" for channel in jmol_colors[number])
        assert color == elsewhere, f"{symbol} is {color} here and {elsewhere} in ASE"


def test_the_palette_covers_every_element_a_structure_can_contain() -> None:
    """Up to meitnerium, which is where Jmol stops and where chemistry does too."""
    table = element_colors()

    assert len(table) == 109
    for symbol in ("H", "C", "N", "O", "Al", "Si", "Fe", "Zr", "U", "Mt"):
        assert symbol in table, f"{symbol} has no colour"
    assert all(re.fullmatch(r"#[0-9a-f]{6}", color) for color in table.values())


def test_an_element_nothing_has_heard_of_is_drawn_rather_than_refused() -> None:
    # Grey, and deliberately not white: the background is white, so a white atom
    # is an atom nobody can see, which is the worst answer for the one atom that
    # most needs looking at.
    assert element_color("Og") == UNTABULATED_COLOR
    assert element_color("Xx") == UNTABULATED_COLOR
    assert UNTABULATED_COLOR == "#909090"


def test_a_symbol_is_one_element_however_it_is_capitalised() -> None:
    """3Dmol's lookup was exact-case and it carried 95 duplicate upper-case rows
    to cover for that. Normalising is the same answer for half the table."""
    assert element_color("FE") == element_color("Fe") == element_color("fe")
    assert element_rgb("fe") == (224, 102, 51)


def test_the_shipped_file_says_where_the_numbers_came_from() -> None:
    resource = Path(cavitas.__file__).parent / "data" / "jmol-colors.json"
    payload = json.loads(resource.read_text(encoding="utf-8"))

    assert payload["name"] == "jmol"
    assert "3Dmol" in payload["source"] and "ASE" in payload["source"]
