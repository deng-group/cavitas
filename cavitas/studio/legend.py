"""Cavity color grouping and notebook legend rendering."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from html import escape

from ..cavity.detection import Cavity
from .palette import palette_for


def cavity_group_name(cavity: Cavity) -> str:
    """Return the group a label belongs to: A1 and A2 are both group A."""
    return cavity.label.rstrip("0123456789") or cavity.label


def families_from_labels(cavities: list[Cavity]) -> list[list[int]]:
    grouped: dict[str, list[int]] = {}
    for index, cavity in enumerate(cavities):
        grouped.setdefault(cavity_group_name(cavity), []).append(index)
    return list(grouped.values())


def cavity_colors(
    cavities: list[Cavity],
    tolerance: float,
    symbols: Iterable[str] = (),
) -> tuple[list[str], list[list[int]]]:
    """Group cavities by free radius and give each group a color.

    ``symbols`` are the elements the structure is drawn from. They decide only
    the order the palette is handed out in, so the largest group is marked in
    whichever cavity color stands furthest from the framework's own. See
    ``palette.palette_for``.
    """
    groups: list[list[int]] = []
    for index, cavity in enumerate(cavities):
        for group in groups:
            if abs(cavity.free_radius - cavities[group[0]].free_radius) <= tolerance:
                group.append(index)
                break
        else:
            groups.append([index])
    palette = palette_for(symbols)
    colors = [""] * len(cavities)
    for group_index, group in enumerate(groups):
        for index in group:
            colors[index] = palette[group_index % len(palette)]
    return colors, groups


def family_colors(families: Sequence[Sequence[int]], count: int, symbols: Iterable[str] = ()) -> list[str]:
    """One colour per symmetry family, in the families' order: a cavity's name, colour and family go together."""
    palette = palette_for(symbols)
    colors = [""] * count
    for place, family in enumerate(families):
        for index in family:
            colors[index] = palette[place % len(palette)]
    return colors


def cavity_legend_html(
    cavities: list[Cavity],
    colors: Iterable[str] | None = None,
    families: list[list[int]] | None = None,
    cavity_set_count: int = 1,
    periodic_alpha: float | None = None,
    visible_marker_count: int | None = None,
    cavity_plane: str | None = None,
    cavity_plane_position: float | None = None,
    show_details: bool = False,
) -> str:
    """Return a standalone HTML legend using each cavity's stable label."""
    families = families if families is not None else families_from_labels(cavities)
    palette = palette_for()
    colors = list(colors) if colors is not None else [palette[index % len(palette)] for index in range(len(cavities))]
    rows = []
    for family in families:
        labels = ", ".join(escape(cavities[index].label) for index in family)
        representative = cavities[family[0]]
        rows.append(
            "<div style='min-width:210px;padding:9px 10px;background:#fff;border:1px solid #dde1e6;border-radius:4px'>"
            "<div><span style='display:inline-block;width:11px;height:11px;border-radius:50%;"
            f"background:{colors[family[0]]};margin-right:8px'></span>"
            f"<strong>{labels}</strong></div>"
            "<div style='margin-top:5px'>Free radius "
            f"<strong>{representative.free_radius:.2f} &Aring;</strong> &middot; "
            f"diameter <strong>{representative.free_diameter:.2f} &Aring;</strong></div></div>"
        )
    summary = "Central cell only" if cavity_set_count == 1 else f"{cavity_set_count} periodic sets"
    if cavity_set_count > 1 and periodic_alpha is not None:
        summary += f" &middot; neighbor opacity {periodic_alpha:.0%}"
    if cavity_plane is not None:
        summary += f" &middot; {escape(cavity_plane.upper())} @ {(cavity_plane_position or 0.0) % 1.0:.2f}"
    if visible_marker_count is not None:
        summary += f" &middot; {len(cavities)} unique / {visible_marker_count} visible"
    details = f"<span style='float:right;color:#69707a'>{summary}</span>" if show_details else ""
    body = "".join(rows) or "<div>No cavity met the threshold</div>"
    return (
        "<div style='padding:11px 12px;margin:4px 0 10px;background:#f6f7f9;border:1px solid #d2d6dc;"
        "border-left:3px solid #4d5968;border-radius:4px;color:#20242a;font:12px/1.35 sans-serif'>"
        f"<div style='margin-bottom:8px'><strong style='font-size:13px'>Cavities</strong>{details}</div>"
        f"<div style='display:flex;gap:8px;flex-wrap:wrap'>{body}</div></div>"
    )
