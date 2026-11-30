"""Serve the 1.1M-atom ALF MD run M2 (CAVITAS_BENCH/M2.data + M2.xtc) for web/scripts/md60.bench.mjs.

The LAMMPS data topology carries masses, not elements, so the elements are named from the masses here
and the XTC frames are converted once to a float32 .npy that is memory-mapped.
"""
import os, sys, time
import numpy as np
import ase
import cavitas

BENCH = os.environ.get("CAVITAS_BENCH", ".")
CACHE = os.environ.get("MD60_CACHE", os.path.join(BENCH, "M2_coords.npy"))
NAMES = {1: "H", 12: "C", 16: "O", 27: "Al"}

t0 = time.time()
import MDAnalysis as mda
universe = mda.Universe(f"{BENCH}/M2.data", f"{BENCH}/M2.xtc", format="XTC")
symbols = [NAMES[int(round(m))] for m in universe.atoms.masses]
if not os.path.exists(CACHE):
    out = np.lib.format.open_memmap(CACHE + ".part", mode="w+", dtype=np.float32,
                                    shape=(len(universe.trajectory), len(universe.atoms), 3))
    for index, step in enumerate(universe.trajectory):
        out[index] = step.positions
    out.flush(); del out
    os.replace(CACHE + ".part", CACHE)
coordinates = np.load(CACHE, mmap_mode="r")
universe.trajectory[0]
cell = universe.trajectory.ts.triclinic_dimensions
atoms = ase.Atoms(symbols=symbols, positions=coordinates[0], cell=cell, pbc=True)
# The topology is read only for the elements and the cell; let it go (about 270 MB at M2) before the view is built.
del universe
print("read", round(time.time() - t0, 1), coordinates.shape, flush=True)
view = cavitas.View(cavitas.Trajectory(atoms, coordinates, stream=True), cavities=(), title="alf-m2")
print("built", round(time.time() - t0, 1), view.summary, flush=True)
view.serve(port=int(sys.argv[1]) if len(sys.argv) > 1 else 9981)
print("serving", round(time.time() - t0, 1), flush=True)
while True:
    time.sleep(3600)
