"""Compare exact CPU and existing integer Metal triangles on this run's first frame."""
import os
import time
import json
import numpy as np
import ase.io
from ase.data.vdw_alvarez import vdw_radii
from cavitas.cavity.engine.geometry import periodic_copies, weighted_delaunay
from cavitas.cavity.engine.native import kernels

image=ase.io.read(os.environ.get('CAVITAS_RUN', 'md_N10.traj'), index=0)
positions,owner=periodic_copies(image.get_scaled_positions(),image.cell.array,10)
radii=vdw_radii[image.numbers][owner]
simplices=weighted_delaunay(positions,radii)[0].astype(np.int64)
kernel=kernels(8)
results={}
expected=None
for mode in ('cpu','gpu'):
    os.environ['CAVITAS_CAVITY_BACKEND']=mode
    elapsed=[]
    for _ in range(6):
        start=time.perf_counter(); found=kernel.neighbour_triangles(simplices,positions); elapsed.append(time.perf_counter()-start)
        if expected is None: expected=found
        np.testing.assert_array_equal(found,expected)
    results[mode]=dict(first=elapsed[0],warm_median=float(np.median(elapsed[1:])),backend=kernel.triangle_backend,
                       triangles=len(found),periodic_atoms=len(positions),threads=8)
print(json.dumps(results,indent=2))
