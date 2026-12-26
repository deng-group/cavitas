"""Paired, warmed single-frame Find measurements through the actual app entry point."""
import os
import argparse
import json
import time
from pathlib import Path
import numpy as np
from cavitas.cavity.engine import geometry
from app_run import read_run
from cavitas.feature import Job
from cavitas.studio import app_search, scene_search


def main():
    parser = argparse.ArgumentParser(__doc__)
    parser.add_argument('--repeats', type=int, default=9)
    parser.add_argument('--path', action='append')
    parser.add_argument('--out')
    args = parser.parse_args()
    factory = geometry.frame_engine
    results = {}
    paths = args.path or [os.environ.get('CAVITAS_RUN', 'md_N10.traj'), 'sample_data/Al_0co2-1.cif']
    for path in paths:
        rows = {mode: [] for mode in ('old', 'new')}
        run = read_run(path)
        for repeat in range(args.repeats + 1):
            for mode in (('old', 'new') if repeat % 2 == 0 else ('new', 'old')):
                geometry.frame_engine = (lambda _: None) if mode == 'old' else factory
                scene_search.forget_searches()
                start = time.perf_counter()
                answer = app_search.search(run, Job())['values']
                row = dict(wall=time.perf_counter()-start, **answer['ms'])
                if repeat:  # imports, native partition probe, and file parser are warm for both paths
                    rows[mode].append(row)
        results[path] = {mode: dict(
            median={key: float(np.median([r[key] for r in rows[mode]])) for key in rows[mode][0]},
            samples=rows[mode],
        ) for mode in rows}
    geometry.frame_engine = factory
    from cavitas.cavity.engine.native import worker_count
    report = dict(threads=worker_count(), gpu=False, repeats=args.repeats, results=results)
    if args.out:
        Path(args.out).write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
