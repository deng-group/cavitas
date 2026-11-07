"""Counted by poses or by the structures they appear in, and what clears the wall.

A group's size is two different numbers. Ten thousand poses spread over every
structure in the corpus and ten thousand poses in a tenth of them are the same count
and not the same fact, and only one of them is what somebody quotes. The dumbbell
puts the disagreement on the page as a length.

The two panels beside it are the verdict the geometry actually reaches. What per cent
of that group's poses have a margin above zero, which is the quantity ``insertable``
is decided by; and how far the median pose that does fit can be tilted before it
stops fitting, which is the room left over once it is in. Both are rates rather than
shares, which is why they are bars and not more dumbbells.

The tilt tolerance is taken **over the poses that fit only**, because a pose that
collides is recorded as zero degrees by definition rather than by geometry -- there
is no rotation of a colliding pose that is a smaller collision -- and a median over
both populations would be a statement about the collision rate wearing an angle's
units.

The two percentages on the dumbbell are shares of two different wholes. Across groups
the pose shares sum to a hundred and the structure shares do not, because a structure
holding several guests is counted once for each group they touch -- which is stated
here and in the rule string rather than left to be noticed.
"""

from __future__ import annotations

from .. import style
from ..plots import barh, dumbbell

NAME = "fit"
COLUMNS = ("group", "poses", "pct_of_poses", "frames", "pct_of_frames",
           "poses_per_frame", "fits", "pct_fits", "tilt_median_of_fits")
#: The three panels, as ``(key, whether it carries the marker legend)``.
PANELS = (("share", True), ("fits", False), ("tilt", False))


def keys(by) -> dict:
    """Every presentation key this plate reads, at its built-in value."""
    return {
        "titles": {f"{NAME}.share": "share by poses against share by structures",
                   f"{NAME}.fits": "poses clear of the collision threshold",
                   f"{NAME}.tilt": "room left over, where it fits"},
        "units": {f"{NAME}.share": "per cent",
                  f"{NAME}.fits": "per cent of the group's poses",
                  f"{NAME}.tilt": "median tilt tolerance / degrees",
                  f"{NAME}.poses": "counted by poses",
                  f"{NAME}.frames": "counted by structures"},
        "sizes": {NAME: style.HEIGHTS["share"]},
        "points": {f"{NAME}.marker": 5.4, f"{NAME}.bar": barh.BAR,
                   f"{NAME}.value": style.TICK_LABEL},
    }


def build(data: dict, presentation) -> dict:
    """The per-group table, largest first, and the two plates over it."""
    field = data["by"][0]
    look = style.Look(presentation, keys(data["by"]))
    counted = _counted(data)
    # Largest first, because a dumbbell plate is read down the rows and the question
    # it answers is which group loses most by being counted the other way.
    groups = sorted(counted, key=lambda group: (-counted[group]["poses"], str(group)))
    weights = {group: counted[group]["poses"] for group in groups}
    shades = presentation.shades(weights)
    poses, structures = data["poses"], data["structures"]

    rows = [{"group": group, "poses": counted[group]["poses"],
             "pct_of_poses": _pct(counted[group]["poses"], poses),
             "frames": len(counted[group]["frames"]),
             "pct_of_frames": _pct(len(counted[group]["frames"]), structures),
             "poses_per_frame": round(counted[group]["poses"]
                                      / max(len(counted[group]["frames"]), 1), 3),
             "fits": counted[group]["fits"],
             "pct_fits": _pct(counted[group]["fits"], counted[group]["poses"]),
             "tilt_median_of_fits": _median(counted[group]["tilt"])}
            for group in groups]
    fits = sum(counted[group]["fits"] for group in groups)
    rows.append({"group": "all", "poses": poses, "pct_of_poses": 100.0,
                 "frames": structures, "pct_of_frames": 100.0,
                 "poses_per_frame": round(poses / structures, 3) if structures
                 else 0.0, "fits": fits, "pct_fits": _pct(fits, poses),
                 "tilt_median_of_fits": _median(
                     [value for group in groups for value in
                      counted[group]["tilt"]])})

    plates = {NAME: _plate(look, groups, rows, shades, weights, PANELS)}
    if presentation.shows("standalone"):
        for panel in PANELS:
            plates[f"{NAME}-{panel[0]}"] = _plate(look, groups, rows, shades,
                                                  weights, (panel,))
    return {
        "rows": rows, "plates": plates, "omitted_labels": [],
        "keys": keys(data["by"]),
        "totals": {"poses": poses, "structures": structures, "fits": fits,
                   "pct_fits": _pct(fits, poses),
                   "structures_where_every_guest_fits": data["frames_all_fit"]},
        "rules": {
            "group_rule": f"the groups are the distinct values of {field} over the "
                          "guest poses in this store, largest first by pose count",
            "pct_of_poses_rule": "the group's pose count divided by the store's; "
                                 "these sum to 100",
            "pct_of_frames_rule": "the number of distinct structures holding at "
                                  "least one pose of that group, divided by the "
                                  "structures in the store. These do not sum to 100: "
                                  "a structure whose guests fall in two groups is "
                                  "counted in both",
            "fits_rule": "a pose counts as clearing the threshold when its margin is "
                         "above zero, which is the same test insertable records. The "
                         "margin is the tightest atom pair's separation less that "
                         "pair's collision diameter, so zero is the wall and the "
                         "sign is the verdict",
            "tilt_rule": "the median tilt tolerance of the group's poses that "
                         "fit, in degrees, which the search caps at 90. A pose that "
                         "collides is recorded as zero degrees by definition rather "
                         "than by geometry, so it is left out of this median "
                         "entirely",
            "frame_verdict_rule": "structures_where_every_guest_fits is the frame "
                                  "scalar insertable_all summed, which is a stricter "
                                  "count than the pose rate: one colliding guest "
                                  "disqualifies its whole structure",
        }}


def _counted(data: dict) -> dict:
    """``group -> poses, their structures, how many clear the wall, and their tilts``."""
    held: dict = {}
    for group, locator, fits, tilt in zip(data["groups"][0], data["locator"],
                                          data["insertable"],
                                          data["values"]["tilt"]):
        entry = held.setdefault(group, {"poses": 0, "frames": set(), "fits": 0,
                                        "tilt": []})
        entry["poses"] += 1
        entry["frames"].add(locator)
        if int(fits) == 1:
            entry["fits"] += 1
            entry["tilt"].append(float(tilt))
    return held


def _median(values) -> float:
    """The median, or zero where a group has nothing that fits to take one of."""
    import numpy as np

    return round(float(np.median(values)), 3) if len(values) else 0.0


def _pct(part: int, whole: int) -> float:
    return round(100 * part / whole, 4) if whole else 0.0


def _plate(look, groups, rows, shades, weights, panels):
    count = len(panels)
    fig, axes = style.figure(count, look.height(NAME))
    by_group = {row["group"]: row for row in rows}
    legend = False
    for ax, (panel, marks) in zip(axes[0], panels):
        if panel == "share":
            dumbbell.draw(
                ax, groups, [by_group[group]["pct_of_poses"] for group in groups],
                [by_group[group]["pct_of_frames"] for group in groups], look.label,
                shades, "{:.1f}%", look.points(f"{NAME}.marker"),
                look.points(f"{NAME}.value"))
        elif panel == "fits":
            barh.draw(ax, groups,
                      [by_group[group]["pct_fits"] for group in groups], look.label,
                      shades, "{:.1f}%", look.points(f"{NAME}.bar"),
                      look.points(f"{NAME}.value"))
        else:
            barh.draw(ax, groups,
                      [by_group[group]["tilt_median_of_fits"] for group in groups],
                      look.label, shades, "{:.0f}", look.points(f"{NAME}.bar"),
                      look.points(f"{NAME}.value"))
        ax.set_xlabel(look.unit(f"{NAME}.{panel}"), fontsize=style.AXIS_LABEL)
        style.title(ax, look.title(f"{NAME}.{panel}"))
        legend = legend or marks
    entries = ([(look.unit(f"{NAME}.poses"), True),
                (look.unit(f"{NAME}.frames"), False)]
               if legend and look.shows("legend") else [])
    style.footer(fig, entries, "markers", look.encoding(weights))
    fig.subplots_adjust(left=style.fraction(fig, 23.0), right=0.985, top=0.90,
                        bottom=style.bottom(fig, 0.30 if legend else 0.20,
                                            [t for t, _ in entries]),
                        wspace=style.gutter(fig, 30.3, count))
    style.fit(fig)
    return fig
