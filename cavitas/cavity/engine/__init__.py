"""The cavity engine: one map of the empty space in a periodic structure, cut into cavities on demand.

    from cavitas import cavity
    space = cavity.from_ase(atoms)                 # or cavity.Map(cell, frac, numbers)
    found = space.cavities(probe=1.26)             # depth threshold automatic, separation off
    found.table, found.windows, found.labels, found.spheres
    space.filled_volumes(found)                    # what the probe fills in each cavity
    every = cavity.batch(cavity.ase_frames(images), probe=1.26)   # many frames sharing native workers

It imports nothing from the rest of cavitas; `cavitas.cavity` exports its names beside the analysis built on it.
"""

from .batch import ase_frames, batch
from .map import Map, Policy
from .view import Cavities, cavities, filled_volumes

Map.cavities = cavities
Map.filled_volumes = filled_volumes


def from_ase(atoms, excluded=(), policy=Policy(), workers=-1):
    """The map of an ASE Atoms object's framework; `excluded` lists guest atom indices."""
    return Map(atoms.cell.array, atoms.get_scaled_positions(wrap=True), atoms.numbers, excluded, policy, workers)


__all__ = ["Cavities", "Map", "Policy", "ase_frames", "batch", "cavities", "filled_volumes", "from_ase"]
