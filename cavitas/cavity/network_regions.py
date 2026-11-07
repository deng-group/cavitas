"""Build one continuous partition and sample its regions at the requested spacing."""

from dataclasses import dataclass

import numpy as np
from scipy.spatial import cKDTree

from .families import symmetry_of
from .network import build_network, merge_network, trace_peaks
from .network_basins import ascent_basins
from .network_geometry import ClearanceField, lattice_images
from .network_orbits import window_orbits
from .symmetry import APPROXIMATE_REACH


@dataclass
class CavityPartition:
    field: ClearanceField
    network: object
    clearance: np.ndarray
    basins: np.ndarray
    lookup: np.ndarray
    operations: object
    reach: float
    probe: float

    @property
    def labels(self):
        return np.r_[0, self.lookup][self.basins]

    def spheres(self, cavities):
        """Assign spheres by their continuous ascent, independently of the sampling grid."""
        if not cavities:
            return self.labels * 0, []
        if not len(self.network.peaks):
            return self.labels * 0, list(range(len(cavities)))
        starts = np.asarray([c.fractional_coords for c in cavities]) @ self.field.cell
        images, reduced = lattice_images(self.network.peaks, self.field.cell)
        wrapped = (starts @ np.linalg.inv(reduced) % 1) @ reduced
        distance, nearest = cKDTree(images).query(wrapped)
        nearest %= len(self.network.peaks)
        reachable = self.field(starts) >= self.probe
        bad = (distance > 5e-4) & reachable
        if bad.any():
            nearest[bad], _ = trace_peaks(self.field, starts[bad], self.network.peaks)
        held = self.lookup[nearest]
        held[~reachable] = 0
        # A supplied sphere below the region probe remains a marker with no region.
        held = [int(v) if v else -1 - i for i, v in enumerate(held)]
        order = sorted(set(held), key=lambda v: -max(c.free_radius for c, h in zip(cavities, held) if h == v))
        rank = {v: i for i, v in enumerate(order)}
        mapping = np.zeros(int(self.lookup.max(initial=0)) + 1, dtype=np.int32)
        for v, i in rank.items():
            if v > 0:
                mapping[v] = i + 1
        return mapping[self.labels], [rank[v] for v in held]


def partition(structure, probe, spacing, narrowing=.4, excluded_indices=(), radii="pymatgen",
              symprec=.01, angle_symprec=5., *, sample=True):
    if narrowing < 0 or probe < 0 or spacing <= 0:
        raise ValueError("narrowing and probe must not be negative; spacing must be positive")
    excluded_indices = tuple(excluded_indices)
    field = ClearanceField(structure, excluded_indices, radii)
    clearance = field.grid(spacing, minimum=probe)
    network = build_network(field, clearance, probe)
    operations, reach = symmetry_of(structure, excluded_indices, symprec, angle_symprec)
    if getattr(operations, "exact", reach < APPROXIMATE_REACH) and len(operations) > 1:
        network.orbits = window_orbits(network, field.cell, operations, position_tolerance=reach)
    lookup = merge_network(network, probe, narrowing)
    basins = (ascent_basins(field, clearance, .5, network.peaks, probe) if sample and len(network.peaks)
              else np.zeros(clearance.shape, dtype=np.int32))
    return CavityPartition(field, network, clearance, basins, lookup, operations, reach, probe)
