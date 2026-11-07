"""The colour every element is drawn in, and that there is only one of it.

This is Jmol's published palette. It is in this package rather than reached for
because it was previously reached for **three different ways**: the browser read
``window.$3Dmol.elementColors.Jmol`` from the renderer it was drawing through,
:mod:`cavitas.studio.palette` read ASE's ``jmol_colors``, and
:mod:`cavitas.studio.export` fell back to ASE again behind an override table of
its own. Three transcriptions of one palette, by three projects, with no test
holding any two of them together — so a figure, the model exported from it and
the legend printed beside it each took somebody else's word for what colour
oxygen is.

They were checked before this module was written: **all 109 entries agree, byte
for byte, between 3Dmol 2.5.2 and ASE.** So this is a consolidation and not a
change, and no figure made before it comes out differently.

``web/src/lib/colors.ts`` carries the same numbers for the browser, and
``tests/test_element_colors.py`` holds the two files to each other — the same
arrangement ``cavitas/radii.py`` and ``web/src/lib/elements.ts`` are held in by
``tests/test_atom_sizes.py``, and for the same reason: a palette that drifts
between the picture and the file written from it is a palette that lies about
the figure.

This is a *drawing* colour and carries no meaning beyond naming the element.
The cavity palette in :mod:`cavitas.studio.palette` is anchored on five of
these hues deliberately, so that cavities span the same wheel the molecules do.
"""

from __future__ import annotations

import json
from functools import lru_cache
from importlib.resources import files

#: What an element the palette has no entry for is drawn in.
#:
#: Jmol stops at meitnerium; everything past it is a handful of atoms that
#: existed for milliseconds in an accelerator, so nothing appearing in a crystal
#: structure is missing. A structure carrying one is still drawn, in the grey
#: the renderer has always used, rather than refused: the scene is a picture and
#: a missing colour is not a reason to refuse to draw one.
UNTABULATED_COLOR = "#909090"


@lru_cache(maxsize=1)
def element_colors() -> dict[str, str]:
    """The whole palette, by element symbol, as ``#rrggbb``."""
    resource = files("cavitas").joinpath("data", "jmol-colors.json")
    payload = json.loads(resource.read_text(encoding="utf-8"))
    return dict(payload["colors"])


def element_color(symbol: str) -> str:
    """One element's colour as ``#rrggbb``, however its symbol is capitalised.

    The table is keyed the way the periodic table writes a symbol and the lookup
    normalises to that, so ``FE``, ``fe`` and ``Fe`` are one element.
    """
    return element_colors().get(str(symbol).capitalize(), UNTABULATED_COLOR)


def element_rgb(symbol: str) -> tuple[int, int, int]:
    """One element's colour as three 0-255 channels, for a writer that wants them."""
    value = element_color(symbol).lstrip("#")
    return tuple(int(value[index : index + 2], 16) for index in (0, 2, 4))  # type: ignore[return-value]
