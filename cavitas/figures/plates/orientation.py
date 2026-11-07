"""Which way the guests point: two angles of the axis the record carries.

Every pose record holds the guest's principal axis as a unit vector, written in the
Cartesian frame of its own cell -- the same basis OPTIMADE's ``lattice_vectors`` are
in. The two angles here are that vector in spherical form: the polar angle to the
third axis, and the azimuth of its projection on the first two.

**Both are folded, and the frame is the one caveat.** A linear molecule's principal
axis has no head and no tail, so the polar angle runs 0 to 90 degrees and the azimuth
0 to 180 -- an unfolded plate would draw every distribution twice. And the frame is
each cell's own: comparing these angles across structures assumes those cells are set
the same way, which cavitas does not enforce and cannot check. A corpus of one
framework in one setting is the case where this plate says something; a corpus of
unrelated cells is not.

**There is deliberately no mean tilt angle.** The records carry none for the same
reason: an average orientation needs a stated reference orientation, and cavitas
supplies none. What is drawn is the distribution of the axis itself, which needs only
the frame it is written in.
"""

from __future__ import annotations

from .. import style
from . import curves

NAME = "orientation"
COLUMNS = curves.COLUMNS
#: The two angles, and the bounds each is folded into.
PANELS = ("polar", "azimuth")
LIMITS = {"polar": (0.0, 90.0), "azimuth": (0.0, 180.0)}


def keys(by) -> dict:
    """Every presentation key this plate reads, at its built-in value."""
    built = curves.keys(
        NAME, PANELS,
        {"polar": "angle to the third cell axis",
         "azimuth": "azimuth in the first two"},
        {"polar": r"$\theta$ / degrees", "azimuth": r"$\varphi$ / degrees"},
        style.HEIGHTS["spread"])
    built["units"][f"{NAME}.density"] = "density / degree$^{-1}$"
    return built


def build(data: dict, presentation) -> dict:
    """The two angle distributions per group, and the plates over them."""
    field = data["by"][0]
    look = style.Look(presentation, keys(data["by"]))
    weights = data["weights"]
    groups = presentation.sort(weights)
    shades = presentation.shades(weights)
    group = data["groups"][0]

    rows, omitted, columns = [], [], []
    for panel in PANELS:
        values = data["values"][panel]
        rows += curves.table(values, group, panel, groups)
        omitted += curves.omissions(values, group, groups, panel)
        columns.append((panel, curves.series(values, group, groups, shades),
                        LIMITS[panel]))

    plates = {NAME: curves.plate(look, NAME, columns, weights)}
    if presentation.shows("standalone"):
        for column in columns:
            plates[f"{NAME}-{column[0]}"] = curves.plate(look, NAME, [column],
                                                         weights)
    return {
        "rows": rows, "plates": plates, "omitted_labels": [], "omitted": omitted,
        "keys": keys(data["by"]),
        "totals": {"poses": data["poses"],
                   "median_polar": _median(rows, "polar"),
                   "median_azimuth": _median(rows, "azimuth")},
        "rules": {
            "group_rule": f"the groups are the distinct values of {field} over the "
                          "guest poses in this store",
            "axis_rule": "the angles are of the axis unit vector each record "
                         "carries, which is the guest's principal axis in the "
                         "Cartesian frame of its own cell -- the basis OPTIMADE's "
                         "lattice_vectors are in. Nothing is re-derived here",
            "frame_caveat": "that frame is each cell's own. Comparing these angles "
                            "across structures assumes the cells are set the same "
                            "way, which cavitas does not enforce and cannot check",
            "folding_rule": "a linear molecule's principal axis has no head and no "
                            "tail, so the polar angle is folded to 0 to 90 degrees "
                            "and the azimuth to 0 to 180. Unfolded, every "
                            "distribution would be drawn twice",
            "no_mean_rule": "no mean or spread of tilt angle is reported, here or in "
                            "the records: an average orientation needs a stated "
                            "reference orientation and cavitas supplies none",
            "bound_rule": "each axis is drawn between the bounds the folding puts "
                          "on it. The estimator itself is unbounded, so the mass it "
                          "puts past an edge is the kernel's and not the data's",
            "quantile_rule": "the strips draw p5 to p95 as a whisker, p25 to p75 as "
                             "a bar and the median as a dot",
            "floor_rule": f"a series with fewer than {curves.FLOOR} values is left "
                          "off the plate and listed under omitted with its count",
        }}


def _median(rows: list, quantity: str) -> float:
    for row in rows:
        if row["quantity"] == quantity and row["group"] == "all":
            return row["p50"]
    return 0.0
