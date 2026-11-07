"""How wide the cavities are: the one that holds each guest, and the widest per cell.

Two different questions about the same search. The left panel is the cavity every
guest actually sits in, grouped like every other plate, which says whether a kind of
contact happens in the roomy cavities or the tight ones. The right panel is one
series over the structures -- the widest cavity each one reported -- which is what
the host offers rather than what the guests took.

A free radius of zero is a real value and is drawn: the search reports a cavity
whose sphere the framework closes off, and dropping those would quietly raise every
number on the plate.
"""

from __future__ import annotations

from .. import presentation as palette
from .. import style
from . import curves

NAME = "sizes"
COLUMNS = curves.COLUMNS
#: The two panels, as ``(key, whether the panel is grouped)``.
PANELS = (("per_pose", True), ("per_structure", False))
#: What one series over every structure is called on its own strip.
EVERY = "all structures"


def keys(by) -> dict:
    """Every presentation key this plate reads, at its built-in value."""
    built = curves.keys(
        NAME, [key for key, _ in PANELS],
        {"per_pose": "the cavity each guest sits in",
         "per_structure": "the widest cavity per structure"},
        {"per_pose": r"free radius / $\mathrm{\AA}$",
         "per_structure": r"widest free radius / $\mathrm{\AA}$"},
        style.HEIGHTS["spread"])
    built["units"][f"{NAME}.density"] = r"density / $\mathrm{\AA}^{-1}$"
    return built


def build(data: dict, presentation) -> dict:
    """The cavity size distributions, per group and per structure."""
    field = data["by"][0]
    look = style.Look(presentation, keys(data["by"]))
    weights = data["weights"]
    groups = presentation.sort(weights)
    shades = presentation.shades(weights)
    group = data["groups"][0]
    per_pose = data["values"]["radius"]
    per_structure = data["per_structure"]["free_radius_max"]

    rows = curves.table(per_pose, group, "per_pose", groups)
    rows += curves.table(per_structure, None, "per_structure", [])
    columns = [("per_pose", curves.series(per_pose, group, groups, shades), None),
               ("per_structure",
                curves.series(per_structure, None, [EVERY],
                              {EVERY: palette.RAMP[0]}), None)]

    plates = {NAME: curves.plate(look, NAME, columns, weights)}
    if presentation.shows("standalone"):
        for column in columns:
            plates[f"{NAME}-{column[0]}"] = curves.plate(look, NAME, [column],
                                                         weights)
    return {
        "rows": rows, "plates": plates, "omitted_labels": [],
        "omitted": curves.omissions(per_pose, group, groups, "per_pose"),
        "keys": keys(data["by"]),
        "totals": {"poses": data["poses"], "structures": data["structures"],
                   "cavities_reported": data["cavities"],
                   "median_per_pose": _median(rows, "per_pose"),
                   "median_per_structure": _median(rows, "per_structure")},
        "rules": {
            "group_rule": f"the left panel's groups are the distinct values of "
                          f"{field} over the guest poses; the right panel is one "
                          f"series over every structure and is not grouped",
            "per_pose_rule": "the free radius of the cavity the pose was recorded "
                             "in, one value per guest, in angstroms. A structure "
                             "holding several guests contributes one value per guest",
            "per_structure_rule": "the frame scalar free_radius_max, which is the "
                                  "widest cavity the search reported for that "
                                  "structure, one value per structure",
            "zero_rule": "a free radius of zero is a real value and is drawn: it is "
                         "a cavity whose sphere the framework closes off, and "
                         "dropping those would raise every number here",
            "cavity_count_rule": "cavities_reported is the sum of the per-structure "
                                 "cavity count, which is how many the search found "
                                 "and not how many hold a guest",
            "scale_rule": "both axes are linear: a free radius spans less than a "
                          "decade, so nothing here takes a logarithm",
            "quantile_rule": "the strips draw p5 to p95 as a whisker, p25 to p75 as "
                             "a bar and the median as a dot",
            "floor_rule": f"a series with fewer than {curves.FLOOR} values is left "
                          "off the plate and listed under omitted with its count",
        }}


def _median(rows: list, quantity: str) -> float:
    for row in rows:
        if row["quantity"] == quantity and row["group"] in (EVERY, "all"):
            return row["p50"]
    return 0.0
