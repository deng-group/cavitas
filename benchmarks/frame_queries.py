"""Record actual frame queries; test both the native ambiguity certificate and the refined public path.

Raw native rows marked ambiguous are candidates for scipy refinement, not final neighbour lists.
Clearance.query performs that refinement. Every one of its indices must match the original tree.
"""
import os
import json
import time
import numpy as np
import ase.io
from cavitas.cavity.engine import geometry, native, Map


def main():
    original_factory = geometry.frame_engine
    geometry.frame_engine = lambda _: None
    original_query = geometry.Clearance._oracle_query
    samples = {6: [], 24: []}
    counts = {6: 0, 24: 0}
    def recorded(self, points, k):
        if k in samples and counts[k] < 100000:
            kept = np.asarray(points)[:100000-counts[k]].copy()
            samples[k].append(kept)
            counts[k] += len(kept)
        return original_query(self, points, k)
    geometry.Clearance._oracle_query = recorded
    image = ase.io.read(os.environ.get('CAVITAS_RUN', 'md_N10.traj'), index=0)
    space = Map(image.cell.array, image.get_scaled_positions(), image.numbers, workers=1)
    space.cavities(.25, spacing=.5)
    geometry.Clearance._oracle_query = original_query
    geometry.frame_engine = original_factory
    print('periodic atoms',len(space.clearance.radii),flush=True)
    timings = {}
    for k, rows in samples.items():
        points=np.concatenate(rows)
        expected=space.clearance._oracle_query(points,k)
        timings[k]={}
        for threads in (1,8):
            clearance=geometry.Clearance(space.clearance.tree.data,space.clearance.radii,workers=threads)
            _, raw_indices, ambiguous = clearance.frames.query(
                np.full(len(points), clearance.frame_id, np.int64), points, k)
            assert np.array_equal(raw_indices[~ambiguous], expected[1][~ambiguous])
            timings[k][f'ambiguous/{threads}'] = int(ambiguous.sum())
            for mode in ('scipy','native'):
                fn=clearance._oracle_query if mode=='scipy' else clearance.query
                actual=fn(points,k)
                np.testing.assert_array_equal(actual[1],expected[1])
                np.testing.assert_allclose(actual[0],expected[0],rtol=0,atol=1e-12)
                elapsed=[]
                for _ in range(5):
                    start=time.perf_counter(); fn(points,k); elapsed.append(time.perf_counter()-start)
                timings[k][f'{mode}/{threads}']=dict(points=len(points),seconds=float(np.median(elapsed)),ns_per_query=float(np.median(elapsed)*1e9/len(points)))
    print(json.dumps(timings,indent=2),flush=True)

if __name__=='__main__':
    main()
