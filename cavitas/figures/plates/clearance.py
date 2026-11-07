"""How tight every pose is, and how close: the two distances the verdict rests on.

``margin`` is the separation of the tightest atom pair less that pair's collision
diameter, so zero is the wall and the sign is the verdict ``insertable`` records.
``closest_contact`` is the **raw** interatomic distance to the nearest framework
atom, which is a different number and the one a refinement or a radial distribution
function is compared against.

The one line on a panel that is not data is the margin panel's threshold at zero. It
is a statement about the axis -- this package defines that wall -- and not a finding
in somebody's numbers.
"""

from __future__ import annotations

from .. import style
from . import curves

NAME = "clearance"
COLUMNS = curves.COLUMNS
#: The two panels, in the order a reader meets them: the verdict, then the distance
#: it is derived from.
PANELS = ("margin", "contact")
#: The quantity each panel reads, as :mod:`cavitas.figures.store` names it.
OF = {"margin": "margin", "contact": "contact"}
#: Where this package's own threshold sits, and on which panel.
GUIDES = {"margin": 0.0}


def keys(by) -> dict:
    """Every presentation key this plate reads, at its built-in value."""
    built = curves.keys(
        NAME, PANELS,
        {"margin": "margin at the tightest contact",
         "contact": "closest framework contact"},
        {"margin": r"margin / $\mathrm{\AA}$",
         "contact": r"closest contact / $\mathrm{\AA}$"},
        style.HEIGHTS["spread"])
    built["titles"][f"{NAME}.guide"] = "collision threshold"
    built["units"][f"{NAME}.density"] = r"density / $\mathrm{\AA}^{-1}$"
    return built


def build(data: dict, presentation) -> dict:
    """The per-group distributions of both distances, and the plates over them."""
    field = data["by"][0]
    look = style.Look(presentation, keys(data["by"]))
    weights = data["weights"]
    groups = presentation.sort(weights)
    shades = presentation.shades(weights)
    group = data["groups"][0]

    rows, omitted, columns = [], [], []
    for panel in PANELS:
        values = data["values"][OF[panel]]
        rows += curves.table(values, group, panel, groups)
        omitted += curves.omissions(values, group, groups, panel)
        columns.append((panel, curves.series(values, group, groups, shades), None))

    plates = {NAME: curves.plate(look, NAME, columns, weights, GUIDES)}
    if presentation.shows("standalone"):
        for column in columns:
            plates[f"{NAME}-{column[0]}"] = curves.plate(look, NAME, [column],
                                                         weights, GUIDES)
    return {
        "rows": rows, "plates": plates, "omitted_labels": [], "omitted": omitted,
        "keys": keys(data["by"]),
        "totals": {"poses": data["poses"],
                   "median_margin": _median(rows, "margin"),
                   "median_contact": _median(rows, "contact"),
                   "poses_clear_of_the_threshold": int(
                       (data["values"]["margin"] > 0).sum())},
        "rules": {
            "group_rule": f"the groups are the distinct values of {field} over the "
                          "guest poses in this store",
            "margin_rule": "margin is the tightest atom pair's separation less that "
                           "pair's collision diameter, in angstroms, as the export "
                           "wrote it. Negative means the pose collides, and it is "
                           "the quantity insertable is decided by",
            "contact_rule": "closest contact is the raw interatomic distance to the "
                            "nearest framework atom, in angstroms. It is not the "
                            "margin and the two are not interchangeable: the "
                            "element pair sets the difference between them",
            "threshold_rule": "the line on the margin panel is zero, which is where "
                              "a pose starts to collide. It is furniture, not a "
                              "finding",
            "scale_rule": "both axes are linear: the quantities span less than a "
                          "decade and the margin is signed, so nothing here takes a "
                          "logarithm",
            "quantile_rule": "the strips draw p5 to p95 as a whisker, p25 to p75 as "
                             "a bar and the median as a dot; the table carries every "
                             "quantile with the mean and standard deviation",
            "floor_rule": f"a series with fewer than {curves.FLOOR} values is left "
                          "off the plate and listed under omitted with its count",
            "window_rule": f"the drawn axis spans the {curves.WINDOW[0]} to "
                           f"{curves.WINDOW[1]} percentile of that panel's pooled "
                           "values; the density is estimated from every value and so "
                           "are the quantiles in the table",
        }}


def _median(rows: list, quantity: str) -> float:
    for row in rows:
        if row["quantity"] == quantity and row["group"] == "all":
            return row["p50"]
    return 0.0
