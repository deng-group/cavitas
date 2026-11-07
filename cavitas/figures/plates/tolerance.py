r"""What the symmetry tolerance does to the labels: the groups it finds, per tolerance.

One panel, because there is one question: how many symmetry families do my
material's cavities fall into at each tolerance, and where does that answer stop
changing. The tolerance runs along the axis and the family count up it, so the
shape of the answer -- a fall, then a plateau -- is the shape of the line.

The tolerance axis is logarithmic, which is the one measured axis in this package
that is: a ladder of tolerances is geometric and spans four decades, and every tick
on it is a value somebody chose to scan rather than a point on a continuum. Nothing
is drawn between the ticks except the line that joins them, and the marker on each
one says where the scan actually looked.

The line is the median over the structures scanned and the two bands behind it are
where they sit: the narrower is the middle half, the wider p5 to p95. A scan of one
structure has no spread, both bands collapse onto the line, and nothing is drawn
behind it.

Where each structure settles, how many agree with the loosest reading, and how many
are read as P1 throughout are numbers rather than panels -- they are in
``tolerance.json`` and in the table beside the plate.

**The orange row is the tolerance this package ships.** That is furniture about the
setting rather than a finding in the data: a reader needs to know where the default
sits relative to their own material's plateau, and a plate that made them look it up
would be a plate they read wrong.

A framework the space-group determination reads as P1 has one cavity per family
whatever the tolerance, and this plate says so plainly: the family count stays at
the cavity count all the way along. That is not a failure of the scan. It is what a
thermally distorted cell is, and it is the fact that makes a label's letter a
ranking by size rather than a symmetry class.
"""

from __future__ import annotations

import numpy as np

from .. import presentation as palette
from .. import style
from ..plots import band

NAME = "tolerance"
COLUMNS = ("locator", "symprec", "spacegroup", "operations", "cavities", "families",
           "signature", "labels", "settles_at")
#: The one panel. A key rather than a bare name because every plate's presentation
#: keys are addressed the same way.
PANEL = "groups"
#: The canvas, in millimetres. Taller than the bar plates it replaced: the x ticks
#: carry a space group under the tolerance, and the legend under them wraps to two
#: rows on a canvas this wide, so the data needs the room back.
HEIGHT = 76.0


def keys(by=(), rows: int = 8) -> dict:
    """Every presentation key this plate reads, at its built-in value."""
    return {
        "titles": {f"{NAME}.{PANEL}": "cavity groups the tolerance finds",
                   f"{NAME}.default": "default tolerance",
                   f"{NAME}.median": "median over the structures scanned",
                   f"{NAME}.inner": "middle half of them",
                   f"{NAME}.outer": "p5 to p95 of them"},
        "units": {f"{NAME}.{PANEL}": "symmetry families of cavities",
                  f"{NAME}.axis": r"symmetry tolerance / $\mathrm{\AA}$"},
        "sizes": {NAME: HEIGHT},
        "points": {f"{NAME}.curve": band.WIDTH, f"{NAME}.marker": band.MARKER},
    }


def build(data: dict, presentation) -> dict:
    """The one view of the ladder, its table, and the plate over it."""
    ladder = list(data["tolerances"])
    look = style.Look(presentation, keys((), len(ladder)))
    held = _held(data["rows"])
    settled = data["settles"]
    structures = data["structures"]

    families = {value: [row["families"] for row in held_at(held, value)]
                for value in ladder}
    spread = {value: _spread(families[value]) for value in ladder}
    agreement = {value: _pct(sum(
        row["signature"] == held[row["locator"]][max(ladder)]["signature"]
        for row in held_at(held, value)), structures) for value in ladder}
    shades = _shades(ladder, data["default"], presentation)
    names = _labels(held, ladder, look)

    rows = [{**row, "settles_at": settled.get(row["locator"], 0.0)}
            for row in data["rows"]]
    return {
        "rows": rows,
        "plates": {NAME: _plate(look, ladder, spread, shades, names,
                                data["default"], structures)},
        "omitted_labels": [], "keys": keys((), len(ladder)),
        "totals": {
            "structures": structures, "tolerances": ladder,
            "shipped_default": data["default"],
            "families": {f"{value:g}": _median(families[value])
                         for value in ladder},
            "agreement_with_the_loosest_reading": {f"{value:g}": agreement[value]
                                                   for value in ladder},
            "agreement_at_the_default": agreement.get(data["default"], 0.0),
            "families_at_the_default": _median(families.get(data["default"], [])),
            "settles_at_or_below_the_default": sum(
                1 for edge in settled.values() if edge <= data["default"]),
            "read_as_p1_throughout": sum(
                1 for locator, found in held.items()
                if all(row["families"] == row["cavities"] for row in found.values())),
        },
        "rules": {
            "scan_rule": "one cavity search per structure, then the symmetry "
                         "grouping recomputed at every tolerance on the ladder. The "
                         "tolerance changes nothing about the search, so the "
                         "cavities and their radii are the same in every row",
            "family_rule": "a family is an orbit of the framework's symmetry "
                           "operations: the cavities one operation carries onto "
                           "another, within the position tolerance. The letter of a "
                           "cavity label is the family and the number is the member",
            "axis_rule": "the tolerance axis is logarithmic because the ladder is "
                         "geometric, and every tick on it is a value that was "
                         "scanned. Nothing is drawn between two ticks except the "
                         "line joining them, and the marker on each says where the "
                         "scan looked",
            "mark_rule": "the line is the median number of families over the "
                         "structures scanned; the narrower band is p25 to p75 and "
                         "the wider p5 to p95. A scan of one structure has no "
                         "spread and neither band is drawn. Every structure's own "
                         "count is in the table beside the plate",
            "spacegroup_rule": "a tick carries a space group symbol where every "
                               "structure scanned agrees on it at that tolerance; "
                               "where they disagree the symbol is left off and the "
                               "table carries each one",
            "settles_rule": "a structure settles at the smallest tolerance whose "
                            "answer holds all the way to the loosest one scanned, "
                            "which is the settles_at column and the settles block "
                            "of this document. A structure whose answer never stops "
                            "changing settles at the loosest value scanned",
            "p1_rule": "a framework read as P1 has one family per cavity at every "
                       "tolerance, and read_as_p1_throughout counts those "
                       "structures. Their labels are well formed and their letters "
                       "rank the cavities by free radius rather than grouping them",
            "default_rule": "the orange marker and the dashed line are the "
                            "label_symprec this version of cavitas ships. They mark "
                            "the setting, say nothing about whether it suits this "
                            "material, and a presentation setting show.default to "
                            "false leaves them off. The value is in this document "
                            "either way, as shipped_default",
            "loose_end_caveat": "the loosest tolerances on the ladder are not a "
                                "recommendation. A tolerance far above the "
                                "displacements in a cell will find symmetry that "
                                "the atoms do not have, which is why the plate shows "
                                "the whole ladder rather than an answer",
        }}


def held_at(held: dict, value: float) -> list:
    """Every structure's row at one tolerance."""
    return [found[value] for found in held.values() if value in found]


def _held(rows) -> dict:
    """``locator -> tolerance -> row``."""
    out: dict = {}
    for row in rows:
        out.setdefault(row["locator"], {})[float(row["symprec"])] = row
    return out


def _labels(held: dict, ladder: list, look) -> dict:
    """What each tick is called: its tolerance, and the space group where all agree.

    A scan of one structure is the common case and its space group is the whole
    finding, so it goes under the tick. Where a corpus disagrees the symbol is left
    off rather than one structure's being printed for all of them; the table has
    every one.
    """
    out = {}
    for value in ladder:
        symbols = {row["spacegroup"] for row in held_at(held, value)}
        said = f"{value:g}"
        out[value] = f"{said}\n{symbols.pop()}" if len(symbols) == 1 else said
    return out


def _spread(values) -> dict:
    """The median and the two quantile bands of one tolerance's family counts."""
    if not len(values):
        return {"median": 0.0, "inner": (0.0, 0.0), "outer": (0.0, 0.0)}
    low, first, middle, third, high = np.percentile(values, (5, 25, 50, 75, 95))
    return {"median": float(middle), "inner": (float(first), float(third)),
            "outer": (float(low), float(high))}


def _shades(ladder: list, default: float, presentation) -> dict:
    """The one line's colour, and whether the shipped default is marked in the accent.

    Not :meth:`Presentation.shades`: that assigns the ladder by group size, and this
    plate has one series over a scale rather than groups of them.
    """
    return {"line": palette.RAMP[0],
            "default": palette.ACCENT if presentation.shows("accent") else ""}


def _range(values) -> str:
    """What the structures found: one number, or the two they disagree between."""
    if not len(values):
        return "0"
    low, high = min(values), max(values)
    return f"{low:,.0f}" if low == high else f"{low:,.0f}–{high:,.0f}"


def _median(values) -> float:
    import numpy as np

    return round(float(np.median(values)), 3) if len(values) else 0.0


def _pct(part: int, whole: int) -> float:
    return round(100 * part / whole, 4) if whole else 0.0


def _plate(look, ladder, spread, shades, names, default: float, structures: int):
    fig, axes = style.figure(1, look.height(NAME), width_mm=1.45 * 89)
    ax = axes[0][0]
    fig.subplots_adjust(left=style.fraction(fig, 17.0), right=0.985,
                        top=1.0 - style.fraction(fig, 7.0, "y"),
                        bottom=style.fraction(fig, style.BOTTOM_MM + 3.0, "y"))
    entries = _legend(look, shades, spread, structures)
    band.draw(ax, ladder, [spread[value]["median"] for value in ladder],
              inner=_edges(ladder, spread, "inner"),
              outer=_edges(ladder, spread, "outer"), colour=shades["line"],
              width=look.points(f"{NAME}.curve"),
              marker=look.points(f"{NAME}.marker"))
    style.log_axis(ax, "x", ladder)
    ax.set_xticklabels([names.get(value, f"{value:g}") for value in ladder])
    ax.set_ylim(0, max(spread[value]["outer"][1] for value in ladder) * 1.18)
    _integers(ax)
    # The mark on the shipped default is furniture, and furniture is switchable:
    # somebody drawing this for a paper is describing their own material and has no
    # reason to publish which value this version of the package happens to ship.
    if default in spread and look.shows("default"):
        # The legend names it where there is one, so the plot does not say it twice.
        style.guide(ax, default,
                    "" if entries else look.title(f"{NAME}.default"))
        if shades["default"]:
            band.mark(ax, default, spread[default]["median"], shades["default"],
                      look.points(f"{NAME}.marker"))
    ax.set_xlabel(look.unit(f"{NAME}.axis"), fontsize=style.AXIS_LABEL)
    ax.set_ylabel(look.unit(f"{NAME}.{PANEL}"), fontsize=style.AXIS_LABEL)
    style.title(ax, look.title(f"{NAME}.{PANEL}"))
    style.footer(fig, entries, "keyed", "")
    if entries:
        fig.subplots_adjust(bottom=style.bottom(
            fig, style.fraction(fig, style.BOTTOM_MM + 4.0, "y"),
            [text for text, _, _ in entries]))
    style.fit(fig)
    return fig


def _legend(look, shades, spread, structures: int) -> list:
    """What each mark means, for the row under the figure box.

    A scan of one structure has no median and no spread -- the line is the answer --
    so the only mark worth naming there is the one on the shipped default. Naming the
    others anyway would put two entries under the plate for bands that are not on it.
    """
    if not look.shows("legend"):
        return []
    entries = []
    if structures > 1:
        entries.append((look.title(f"{NAME}.median"), "line", shades["line"]))
        for key, fill in zip(("inner", "outer"), reversed(band.FILLS)):
            if any(value[key][0] != value[key][1] for value in spread.values()):
                entries.append((look.title(f"{NAME}.{key}"), "band", fill))
    if shades["default"] and look.shows("default"):
        entries.append((look.title(f"{NAME}.default"), "marker", shades["default"]))
    return entries


def _edges(ladder: list, spread: dict, which: str) -> tuple:
    return ([spread[value][which][0] for value in ladder],
            [spread[value][which][1] for value in ladder])


def _integers(ax) -> None:
    """Whole numbers on the count axis: there is no half of a symmetry family."""
    from matplotlib import ticker

    ax.yaxis.set_major_locator(ticker.MaxNLocator(integer=True, nbins=6))
