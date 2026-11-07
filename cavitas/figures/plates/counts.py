"""How many guests a structure holds, and how many cavities it was found to have.

Two distributions of one integer each, over the structures rather than over the
poses: a structure is one entry on both panels whatever it holds, which is the only
counting under which "most cells hold one guest" is a statement about cells.

One series each, so one shade each. The grey ladder carries groups, and there are no
groups here -- a structure's guest count is not a property one of its guests has.

The two are not the same question and the plate does not divide them: how many
cavities a search reported is what the host offers, and how many guests a frame holds
is what somebody put in it. Their ratio is in ``describe.json`` as a count, not drawn
as an occupancy, because a cavity that holds no guest and a cavity nobody tried are
the same row in this store.
"""

from __future__ import annotations

from .. import presentation as palette
from .. import style
from ..plots import barh

NAME = "counts"
COLUMNS = ("quantity", "count", "structures", "pct_of_structures")
#: The two panels, and the per-structure scalar each counts.
PANELS = (("guests", "guest_count"), ("cavities", "cavity_count"))


def keys(by, rows: int = 8) -> dict:
    """Every presentation key this plate reads, at its built-in value.

    ``rows`` is how many distinct counts the store carries, because the height is
    the one default that depends on the data.
    """
    return {
        "titles": {f"{NAME}.guests": "guests per structure",
                   f"{NAME}.cavities": "cavities per structure"},
        "units": {f"{NAME}.guests": "structures", f"{NAME}.cavities": "structures",
                  f"{NAME}.guests_row": "guests", f"{NAME}.cavities_row": "cavities"},
        "sizes": {NAME: style.rows_height(rows)},
        "points": {f"{NAME}.bar": barh.BAR, f"{NAME}.value": style.TICK_LABEL},
    }


def build(data: dict, presentation) -> dict:
    """Both count distributions, their table, and the plates over them."""
    look = None
    tallies = {panel: _tally(data["per_structure"][scalar])
               for panel, scalar in PANELS}
    widest = max((len(tally) for tally in tallies.values()), default=1)
    look = style.Look(presentation, keys(data["by"], widest))
    structures = data["structures"]

    rows = []
    for panel, _ in PANELS:
        for count in sorted(tallies[panel]):
            rows.append({"quantity": panel, "count": count,
                         "structures": tallies[panel][count],
                         "pct_of_structures": _pct(tallies[panel][count],
                                                   structures)})

    columns = [(panel, sorted(tallies[panel]),
                [tallies[panel][count] for count in sorted(tallies[panel])])
               for panel, _ in PANELS]
    plates = {NAME: _plate(look, columns)}
    if presentation.shows("standalone"):
        for column in columns:
            plates[f"{NAME}-{column[0]}"] = _plate(look, [column])
    return {
        "rows": rows, "plates": plates, "omitted_labels": [],
        "keys": keys(data["by"], widest),
        "totals": {"structures": structures, "poses": data["poses"],
                   "cavities_reported": data["cavities"],
                   "guests_per_structure": round(data["poses"] / structures, 3)
                   if structures else 0.0,
                   "cavities_per_structure": round(data["cavities"] / structures, 3)
                   if structures else 0.0,
                   "most_common": {panel: max(tallies[panel],
                                              key=lambda count, p=panel:
                                              tallies[p][count])
                                   for panel, _ in PANELS if tallies[panel]}},
        "rules": {
            "count_rule": "one entry per structure on both panels: the frame "
                          "scalars guest_count and cavity_count, as the export "
                          "wrote them",
            "guests_rule": "guest_count is how many guests of the exported formula "
                           "the frame holds, which for a searched export is how "
                           "many cavities were filled and for a measured one is how "
                           "many the frame already had",
            "cavities_rule": "cavity_count is how many cavities the search reported "
                             "for that structure at these settings, which depends "
                             "on the guest it was sized to and on top_k. It is not "
                             "a count of voids in the material",
            "shade_rule": "one series per panel, so one shade: the grey ladder "
                          "encodes groups and a structure's own count is not a "
                          "property of any one of its guests",
            "no_occupancy_rule": "no occupied fraction is drawn. A cavity holding no "
                                 "guest and a cavity nobody tried to fill are the "
                                 "same row in this store, so the ratio is reported "
                                 "as two counts and not as a rate",
        }}


def _tally(values) -> dict:
    """``count -> structures``, over every count the store carries."""
    held: dict = {}
    for value in values:
        held[int(value)] = held.get(int(value), 0) + 1
    return held


def _pct(part: int, whole: int) -> float:
    return round(100 * part / whole, 4) if whole else 0.0


def _plate(look, columns):
    panels = len(columns)
    fig, axes = style.figure(panels, look.height(NAME))
    fig.subplots_adjust(left=style.fraction(fig, 14.0), right=0.985,
                        top=1.0 - style.fraction(fig, 7.0, "y"),
                        bottom=style.fraction(fig, style.BOTTOM_MM, "y"),
                        wspace=style.gutter(fig, 17.8, panels))
    for ax, (panel, counts, structures) in zip(axes[0], columns):
        barh.draw(ax, counts, structures, str,
                  {count: palette.RAMP[0] for count in counts}, "{:,.0f}",
                  look.points(f"{NAME}.bar"), look.points(f"{NAME}.value"))
        ax.set_xlabel(look.unit(f"{NAME}.{panel}"), fontsize=style.AXIS_LABEL)
        ax.set_ylabel(look.unit(f"{NAME}.{panel}_row"), fontsize=style.AXIS_LABEL)
        style.title(ax, look.title(f"{NAME}.{panel}"))
    style.footer(fig, [], "swatches", "")
    style.fit(fig)
    return fig
