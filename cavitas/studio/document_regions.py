"""The cavities of a scene as one cavity each: which sphere leads each cavity, and each cavity's region on a grid.

The panel's cavity mode reads both (``spec/rendering/cavities.md``): ``spheres``
draws the leading sphere of each cavity, ``regions`` draws the regions, labelled
at their leading sphere. Both come from one grouping of the search's spheres and
are in every document that has cavities, so the switch is a setting and never a
second search.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

import numpy as np

from ..cavity.engine.stopping import checkpoint
from ..cavity.grid import region_floor
from ..cavity.regions import NARROWING, RegionMap, _grouped, region_map
from .codec_blocks import _block

#: Grid points above which a scene's regions are not drawn: a region map is about a second per million. The leading
#: spheres are still marked, grouped on a grid coarse enough to stay under it.
MOST_GRID_POINTS = 4_000_000

#: Exact region sampling, measured against accepted cavity volumes. The continuous
#: network decides groups independently of this display resolution.
DISPLAY_SPACING = 0.15


def cavity_grouping(structure: Any, cavities: Sequence[Any], excluded_indices: Sequence[int], probe_radius: float,
                    settings: Any = None) -> tuple[list[int], RegionMap | None, str | None]:
    """Per sphere its cavity, the cavities' region map, and why there is no map where there is none.

    A grid search grouped its spheres and mapped their regions itself; an exact search's spheres are grouped and
    mapped here by the continuous network with 0.15 angstrom sampling. ``settings`` carry ``narrowing`` and
    ``region_probe``.
    """
    if not len(cavities):
        return [], None, None
    lattice = np.asarray(structure.lattice.matrix, dtype=float)
    lengths = np.linalg.norm(lattice, axis=1)
    groups = getattr(cavities, "groups", None)
    found = getattr(cavities, "regions", None)
    if groups is not None:
        size = found.labels.size if found is not None else 0
        if size > MOST_GRID_POINTS:
            return list(groups), None, f"the cell needs {size:,} grid points; regions are drawn up to {MOST_GRID_POINTS:,}"
        return list(groups), found, None
    narrowing = getattr(settings, "narrowing", NARROWING)
    asked = getattr(settings, "region_probe", None)
    floor = region_floor(probe_radius) if asked is None else float(asked)
    points = float(np.prod(np.ceil(lengths / DISPLAY_SPACING)))
    spacing = DISPLAY_SPACING if points <= MOST_GRID_POINTS else DISPLAY_SPACING * (points / MOST_GRID_POINTS) ** (1 / 3)
    _clearance, grid, groups = _grouped(structure, list(cavities), narrowing, excluded_indices, floor, spacing,
                                          getattr(settings, "radii", None) or "pymatgen")
    if points > MOST_GRID_POINTS:
        return groups, None, f"the cell needs {points:,.0f} grid points; regions are drawn up to {MOST_GRID_POINTS:,}"
    return groups, region_map(list(cavities), grid, groups, lattice, floor), None


def cavity_leads(cavities: Sequence[Any], groups: Sequence[int]) -> tuple[list[int], list[bool]]:
    """Per cavity sphere, the cavity it belongs to and whether it is that cavity's largest sphere."""
    best: dict[int, int] = {}
    for index, group in enumerate(groups):
        if group not in best or cavities[index].free_radius > cavities[best[group]].free_radius:
            best[group] = index
    return list(groups), [best[group] == index for index, group in enumerate(groups)]


def region_grid(cavities: Sequence[Any], found: RegionMap | None,
                reason: str | None) -> tuple[dict[str, Any] | None, list[dict[str, Any]], str | None]:
    """The scene's regions as one grid of region numbers (1, 2, ...; 0 is no region), each region's record keyed by
    the index of its largest sphere, or the reason there is none. The page draws each region itself."""
    if found is None or not found.regions:
        return None, [], reason
    index_of = {cavity.label: index for index, cavity in enumerate(cavities)}
    dtype, code = (np.uint8, "u8") if len(found.regions) < 256 else (np.uint16, "u16")
    labels = found.labels.astype(dtype)
    records = [{"lead": index_of.get(region.label, 0), "label": region.label, "members": list(region.members),
                "volume": round(region.volume, 3)} for region in found.regions]
    return _block(labels.reshape(-1), code, (labels.size,)) | {"grid": list(labels.shape)}, records, None


#: The most points a piece's footprint is drawn from: enough to tell on screen whether two pieces touch.
AREA_POINTS = 64


def _blocks(voxels: np.ndarray, shape: np.ndarray, block: int) -> np.ndarray:
    """The coarse blocks, ``block`` cells a side, that hold any of these cells, in the order of their indices."""
    filled = np.zeros(-(-shape // block), bool)
    filled[tuple((voxels // block).T)] = True
    return np.argwhere(filled)


def region_segments(cavities: Sequence[Any], found: RegionMap | None) -> tuple[dict[str, list[list[float]]],
                                                                             dict[str, list[dict[str, Any]]]]:
    """Per cavity label, a badge point (Cartesian) for each piece its region falls into inside the cell, and each
    piece's footprint: the centres of the coarse blocks it fills and the radius one block reaches. A region cut by the
    cell faces shows as several pieces; the page names one piece of each area the pieces cover on screen."""
    if found is None or not found.regions:
        return {}, {}
    from scipy import ndimage

    shape = np.array(found.labels.shape)
    step_vectors = found.matrix / shape[:, None]
    segments: dict[str, list[list[float]]] = {}
    areas: dict[str, list[dict[str, Any]]] = {}
    for number, region in enumerate(found.regions, 1):
        checkpoint()
        pieces, count = ndimage.label(found.labels == number)
        points = []
        footprints = []
        for piece in range(1, count + 1):
            voxels = np.argwhere(pieces == piece)
            centre = voxels.mean(0)
            inner = voxels[np.argmin(((voxels - centre) ** 2).sum(1))]
            points.append([round(float(x), 4) for x in ((inner + 0.5) / shape) @ found.matrix])
            block = max(1, int(np.ceil((len(voxels) / AREA_POINTS) ** (1 / 3))))
            blocks = _blocks(voxels, shape, block)
            while len(blocks) > AREA_POINTS:
                block += 1
                blocks = _blocks(voxels, shape, block)
            centres = ((blocks + 0.5) * block) @ step_vectors
            reach = 0.5 * block * float(np.linalg.norm(step_vectors.sum(0)))
            footprints.append({"radius": round(reach, 3), "points": np.round(centres, 3).tolist()})
        segments[region.label] = points
        areas[region.label] = footprints
    return segments, areas


def region_document(cavities: Sequence[Any], colors: Sequence[str], found: RegionMap | None,
                    reason: str | None) -> dict[str, Any]:
    """The scene's ``cavityRegions``: the region grid, and each region in the colour of its largest sphere."""
    grid, records, reason = region_grid(cavities, found, reason)
    for record in records:
        record["color"] = colors[record.pop("lead")]
    return {"grid": grid, "regions": records, "reason": reason}
