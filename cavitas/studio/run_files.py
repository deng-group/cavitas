"""Whether a file holds a run, and whether a run keeps one cell (``spec/rendering/trajectories.md``)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np

#: The files that hold a run or one structure alike, by suffix; an XDATCAR by its name.
RUN_FORMATS = (".xyz", ".extxyz", ".traj", ".lammpstrj", ".lammpsdump", ".dump")


def run_in(path: str | Path) -> Any:
    """The run a file holds, for :class:`cavitas.View` to open: a :class:`~cavitas.studio.trajectory.Trajectory` read in
    place, or its frames as a list where their cells or atoms differ. None where it holds one structure, or is of a kind that never holds a run."""
    location = Path(path)
    if not location.is_file() or not (location.suffix.lower() in RUN_FORMATS or "XDATCAR" in location.name.upper()):
        return None
    from .trajectory import Trajectory

    try:
        run = Trajectory.read(location)
        return run if len(run.coordinates) > 1 else None
    except (ValueError, ImportError) as refused:
        from ase.io import read

        try:
            frames = read(location, ":")
        except Exception:  # noqa: BLE001 - ASE has no one error for a file it does not read
            return None
        if len(frames) > 1 and not all(frame.cell.rank == 3 for frame in frames):
            raise ValueError(f"{location.name} holds {len(frames)} frames, and not each has a cell: {refused}") from refused
        return frames if len(frames) > 1 else None


def in_one_cell(path: Path, first: Any, other: Any, where: str) -> None:
    """Refuse a run whose cell changes: its frames drawn in the first one's would stand in the wrong places."""
    if not np.allclose(first, other, atol=1e-4):
        raise ValueError(
            f"{path.name} has another cell in {where} than in its first, which is a variable-cell run; a Trajectory is "
            "drawn in one cell. Open it by its path, cavitas.View(path), or as a list of its frames, cavitas.View(frames)"
        )
