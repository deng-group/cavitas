"""What the store's poses are made of: one ring per grouping, over one set of cells.

The second ring is cut from the first's cross-cells and coloured by the first
grouping, so a value of the first grouping covers the same angle on both rings and
the second ring's names sit at their own mid-angles. That alignment is the whole
point of the pair: it makes "every pose of this kind sits in one kind of cavity"
readable as two arcs agreeing, rather than as two sets of percentages to hold in
mind.

No legend. The wedge labels already carry every group's name, count and share, and
the rule line under the plate says which shade is which.
"""

from __future__ import annotations

from .. import style
from ..plots import ring
from ..store import name_of

NAME = "composition"
COLUMNS = ("ring", "group", "subgroup", "poses", "frames", "pct_of_poses")


def keys(by) -> dict:
    """Every presentation key this plate reads, at its built-in value.

    The one source of those defaults: ``build`` looks them up through here and
    ``--write-presentation`` writes them out, so a key cannot exist in the code and
    be missing from the file an operator edits.
    """
    titles = {f"{NAME}.ring{index + 1}": f"by {name_of(field)}"
              for index, field in enumerate(by)}
    return {"titles": titles, "units": {f"{NAME}.centre": "poses"},
            "sizes": {NAME: style.HEIGHTS["ring"],
                      f"{NAME}.alone": style.HEIGHTS["ring_alone"]},
            "points": {f"{NAME}.wedge": style.WEDGE[2],
                       f"{NAME}.wedge_alone": style.WEDGE[1],
                       f"{NAME}.total": style.WEDGE[1] + ring.TOTAL_LIFT}}


def build(data: dict, presentation) -> dict:
    """The rings, their cells, and the rule strings naming how each was cut."""
    names, total = data["by"], data["poses"]
    default = keys(names)
    look = style.Look(presentation, default)
    cells, outer, inner = _counted(data, presentation)

    rows = [{"ring": "cell", "group": group, "subgroup": sub, "poses": poses,
             "frames": frames, "pct_of_poses": _pct(poses, total)}
            for group, sub, poses, frames in cells]
    rows += [{"ring": names[0], "group": group, "subgroup": "", "poses": poses,
              "frames": frames, "pct_of_poses": _pct(poses, total)}
             for group, _, poses, frames in outer]
    rows += [{"ring": names[1], "group": "", "subgroup": sub, "poses": poses,
              "frames": frames, "pct_of_poses": _pct(poses, total)}
             for _, sub, poses, frames in inner]

    omitted: list = []
    plates = {NAME: _plate(look, data, cells, omitted)}
    if presentation.shows("standalone"):
        for index, field in enumerate(names):
            plates[f"{NAME}-by-{field}"] = _one(look, data, cells, index, omitted)
    return {
        "rows": rows, "plates": plates, "omitted_labels": sorted(set(omitted)),
        "keys": default,
        "totals": {"poses": total, "structures": data["structures"],
                   "cavities_reported": data["cavities"], "cells": len(cells),
                   "by": {names[0]: {group: poses for group, _, poses, _ in outer},
                          **({names[1]: {sub: poses for _, sub, poses, _ in inner}}
                             if inner else {})}},
        "rules": {
            "group_rule": "the groups are the distinct values of "
                          + " and ".join(names) + " over the guest poses in this "
                          "store, as the export wrote them",
            "ring_rule": ("the second ring is drawn from the "
                          f"{names[0]}-by-{names[1]} cells and coloured by "
                          f"{names[0]}, so one {names[0]} value covers the same "
                          f"angle on both rings and the {names[1]} name sits at "
                          f"that value's mid-angle"
                          if len(names) > 1 else
                          "one grouping, so one ring: its wedges are its own values "
                          "and the cells are the wedges"),
            "count_rule": "one count per guest pose, not per structure: the frames "
                          "column beside it is how many structures that cell's poses "
                          "came from, and a structure holding several guests is in "
                          "more than one cell",
            "cavity_rule": "cavities_reported is the sum of the cavity count the "
                           "search reported per structure. A pose is a guest, and "
                           "the two numbers are equal only where every cavity holds "
                           "exactly one",
            "pct_rule": "share of every guest pose in the store",
            "label_rule": f"a wedge spanning less than {ring.MINIMUM_SPAN} degrees "
                          "is left unlabelled and listed under omitted_labels; a "
                          "label is never shrunk to fit, and the CSV carries every "
                          "value either way",
        }}


def _pct(part: int, whole: int) -> float:
    return round(100 * part / whole, 4) if whole else 0.0


def _counted(data: dict, presentation):
    """The cells and the two collapsed views, each with its own distinct-frame count.

    Three tallies from one pass, and the frame counts are unions rather than sums: a
    structure holding one colliding guest and one that fits is one structure in both
    cells and one structure in each ring's own arc, so adding the cells up would
    report more structures than the store has.
    """
    cells: dict = {}
    outer: dict = {}
    inner: dict = {}
    two = len(data["by"]) > 1
    for index, locator in enumerate(data["locator"]):
        group = data["groups"][0][index]
        sub = data["groups"][1][index] if two else ""
        for held, key in ((cells, (group, sub)), (outer, group), (inner, sub)):
            poses, frames = held.get(key, (0, set()))
            held[key] = (poses + 1, frames | {locator})
    order = presentation.sort({group for group, _ in cells})
    subs = presentation.sort({sub for _, sub in cells})
    drawn = [(group, sub, cells[(group, sub)][0], len(cells[(group, sub)][1]))
             for group in order for sub in subs if (group, sub) in cells]
    summed = [(group, "", outer[group][0], len(outer[group][1]))
              for group in presentation.sort(outer)]
    across = ([("", sub, inner[sub][0], len(inner[sub][1]))
               for sub in presentation.sort(inner)] if two else [])
    return drawn, summed, across


def _wedges(cells: list) -> list:
    return [(group, poses) for group, _, poses, _ in cells]


def _arcs(cells: list, index: int) -> list:
    """What gets a label on each ring: the summed groups, or every cell's subgroup."""
    if index == 0:
        return [(group, poses) for group, _, poses, _ in _collapse(cells)]
    return [(sub, poses) for _, sub, poses, _ in cells]


def _collapse(cells: list) -> list:
    out: list = []
    for group, _, poses, frames in cells:
        if out and out[-1][0] == group:
            out[-1] = (group, "", out[-1][2] + poses, out[-1][3] + frames)
        else:
            out.append((group, "", poses, frames))
    return out


def _weights(cells: list) -> dict:
    """``group -> poses`` over the cells, which is what places it on the ladder."""
    out: dict = {}
    for group, _, poses, _ in cells:
        out[group] = out.get(group, 0) + poses
    return out


def _draw(look, ax, data, cells, index: int, size: float, omitted) -> None:
    omitted += ring.draw(ax, _wedges(cells), _arcs(cells, index), data["poses"],
                         look.label, look.shades(_weights(cells)), size,
                         look.unit(f"{NAME}.centre"),
                         look.points(f"{NAME}.total"))
    style.title(ax, look.title(f"{NAME}.ring{index + 1}"))


def _plate(look, data, cells, omitted):
    """Both rings on one canvas, or one where only one grouping was asked for."""
    panels = len(data["by"])
    fig, axes = style.figure(panels, look.height(NAME),
                             width_mm=2.1 * 89 if panels > 1 else 89)
    for index in range(panels):
        _draw(look, axes[0][index], data, cells, index,
              look.points(f"{NAME}.wedge" if panels > 1 else f"{NAME}.wedge_alone"),
              omitted)
    style.footer(fig, [], "swatches", look.encoding(_weights(cells)))
    fig.subplots_adjust(left=0.045, right=0.955, top=0.94, bottom=0.10,
                        wspace=style.gutter(fig, 58.0, panels))
    style.fit(fig)
    return fig


def _one(look, data, cells, index: int, omitted):
    """One ring on a canvas of its own, at the larger wedge-label size."""
    fig, axes = style.figure(1, look.height(f"{NAME}.alone"))
    _draw(look, axes[0][0], data, cells, index, look.points(f"{NAME}.wedge_alone"),
          omitted)
    style.footer(fig, [], "swatches", look.encoding(_weights(cells)))
    fig.subplots_adjust(left=0.03, right=0.97, top=0.93, bottom=0.11)
    style.fit(fig)
    return fig
