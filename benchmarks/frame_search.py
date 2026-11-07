"""Repeatable frame-search measurements and strict oracle snapshots; see --help."""
import argparse
import cProfile
import json
import pickle
import pstats
import time
from pathlib import Path

import ase.io
import numpy as np


def run(args):
    from cavitas.cavity.engine import Map
    import cavitas
    import cavitas_native
    print(cavitas.__file__, cavitas_native.__file__, flush=True)
    from benchmarks.frame_metrics import Metrics, legacy
    if args.legacy:
        legacy()
    metrics = Metrics() if args.metrics else None
    images = ase.io.read(args.path, ':')
    if args.limit:
        images = images[:args.limit]
    profile = cProfile.Profile()
    records = []
    start = time.perf_counter()
    if not args.metrics:
        profile.enable()
    def search(atoms):
        space = Map(atoms.cell.array, atoms.get_scaled_positions(wrap=True), atoms.numbers,
                    workers=1 if args.pipelines else args.threads)
        found = space.cavities(.25, spacing=.5)
        return dict(table=found.table, labels=found.labels, nodes=space.node_frac @ space.cell,
                    heights=space.node_height, windows=found.windows)
    if args.pipelines:
        from cavitas.cavity.engine.native import FrameThreads
        assert not args.metrics, 'exclusive stage metrics require serial execution'
        with FrameThreads(args.threads) as pool:
            pool._max_workers = args.pipelines
            records = list(pool.map(search, images))
    else:
        for index, atoms in enumerate(images):
            records.append(search(atoms))
            if index % 10 == 0:
                print(index, round(time.perf_counter()-start, 3), flush=True)
    profile.disable()
    wall = time.perf_counter()-start
    stats = pstats.Stats(profile) if not args.metrics else None
    stages = {}
    for (_, _, name), (cc, nc, tt, ct, callers) in (stats.stats.items() if stats else []):
        if name in ('weighted_delaunay', 'tangent_spheres', 'neighbour_triangles', 'window_points',
                    'ascend_cached', '_ascend_python', 'ascend', '_widest_points', '_overlapping_widest_points',
                    'grid', 'containing_nodes', 'cavities', 'query', 'neighbour_surfaces'):
            stages[name] = {'calls': nc, 'self': tt, 'inclusive': ct}
    if metrics:
        stages = dict(metrics.seconds)
        print("COUNTS", json.dumps(dict(metrics.counts)), flush=True)
    print(json.dumps(dict(wall=wall, frames=len(images), threads=args.threads, gpu=False, stages=stages), indent=2), flush=True)
    if args.out:
        Path(args.out+'.json').write_text(json.dumps(dict(wall=wall, frames=len(images), threads=args.threads, stages=stages), indent=2))
        with open(args.out+'.pickle', 'wb') as stream:
            pickle.dump(records, stream)
        if stats:
            profile.dump_stats(args.out+'.prof')
    if args.compare:
        with open(args.compare+'.pickle', 'rb') as stream:
            old = pickle.load(stream)
        from benchmarks.frame_compare import compare
        print('MATCH', json.dumps(compare(old, records)), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(__doc__)
    parser.add_argument('path')
    parser.add_argument('--threads', type=int, default=1)
    parser.add_argument('--limit', type=int)
    parser.add_argument('--out')
    parser.add_argument('--compare')
    parser.add_argument('--legacy', action='store_true')
    parser.add_argument('--metrics', action='store_true')
    parser.add_argument('--pipelines', type=int)
    run(parser.parse_args())
