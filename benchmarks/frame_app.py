"""Measure the resident app's Find -> Run -> collect -> track flow in a fresh interpreter."""
import json
import os
import argparse
import pickle
import time
from app_run import read_run
from cavitas.feature import Job
from cavitas.studio import app_search, cavity_track


if os.environ.get('CAVITAS_BENCH_LEGACY') == '1':
    # multiprocessing's spawn does not reliably rerun a -m launcher's __main__ body.
    # Select the compatibility path in production's feature detection so every worker sees it.
    os.environ['CAVITAS_CAVITY_BACKEND'] = 'legacy'


def warm():
    # Keep each warm-up job occupied briefly so every spawned interpreter has imported the search.
    cavity_track.warm_worker()
    time.sleep(.3)
    from cavitas.cavity.engine import native
    from cavitas.studio import frame_cohorts
    kernel = native.kernels(1)
    engine = native.frame_engine(kernel)
    cohort = frame_cohorts._frames
    threads = cohort.cohort[1].threads if cohort is not None else (engine.threads if engine else native.worker_count())
    return dict(pid=os.getpid(), backend=os.environ.get('CAVITAS_CAVITY_BACKEND', 'auto'),
                frame_api=engine is not None, native_threads=threads)


def main():
    parser = argparse.ArgumentParser(__doc__)
    parser.add_argument('--pipelines', type=int)
    parser.add_argument('--out')
    args = parser.parse_args()
    if args.pipelines:
        from cavitas.cavity.engine.native import FrameThreads
        cavity_track._pool = FrameThreads(8)
        cavity_track._pool._max_workers = args.pipelines
    path = os.environ.get('CAVITAS_RUN', 'md_N10.traj')
    given = read_run(path)
    settings = dict(min_radius=None, min_separation=None, accuracy='low')
    pool = cavity_track.frame_searchers()
    futures = [pool.submit(warm) for _ in range(16)]
    workers = list({worker["pid"]: worker for worker in (future.result() for future in futures)}.values())
    if os.environ.get('CAVITAS_CAVITY_BACKEND') == 'legacy':
        assert all(not worker['frame_api'] for worker in workers), workers
    start = time.perf_counter()
    answer = app_search.search(given, Job())['values']
    found = time.perf_counter()
    with app_search._following(given, 0, settings, Job()) as run:
        run.collect(given.frames, Job())
    searched = time.perf_counter()
    block = cavity_track.track_document(run.document, run.structure, run.analysis, run.search(),
                                        each=cavity_track.search_frames, key=run.key)
    done = time.perf_counter()
    print(json.dumps(dict(find=found-start, follow=done-found, search=searched-found, linking=done-searched,
                          ms=answer['ms'], frames=len(block.get('frames',[])), workers=workers),indent=2),flush=True)
    if args.out:
        with open(args.out, 'wb') as stream:
            pickle.dump(block, stream)
    if cavity_track._pool is not None:
        cavity_track._pool.shutdown()

if __name__ == '__main__':
    main()
