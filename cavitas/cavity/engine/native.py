"""Optional external geometry kernels, independent of the rest of cavitas.

The extension is a dependency just like scipy; an older or absent wheel keeps the Python oracle.
A single map owns its pool; a frame cohort shares one bounded pool and immutable frame collection.
"""

import importlib
import os
import warnings
from contextvars import ContextVar
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache

_cohort = ContextVar("cavity_frame_cohort", default=None)
_told = False


def _say_outdated():
    """Say once that the installed extension predates the cavity kernels: nothing fails, every search is only several times slower."""
    global _told
    if _told:
        return
    _told = True
    warnings.warn("the installed cavitas_native is too old to hold the cavity kernels, so cavities are searched in Python, "
                  "several times slower: build it again from cavitas's sources with "
                  "maturin develop --release --manifest-path rust/cavitas-py/Cargo.toml", RuntimeWarning, stacklevel=3)


def worker_count(workers=-1):
    """Resolve the automatic CPU budget, respecting scheduler grants and affinity, capped at sixteen."""
    if workers != -1:
        if workers < 1:
            raise ValueError("workers must be -1 or a positive integer")
        return workers
    if _cohort.get() is not None:
        return 1  # scipy/BLAS orchestration; native work uses the cohort pool
    available = os.cpu_count() or 1
    if hasattr(os, "sched_getaffinity"):
        available = min(available, len(os.sched_getaffinity(0)))
    granted = os.environ.get("NCPUS", "")
    if granted.isdigit():
        available = min(available, max(1, int(granted)))
    return min(16, available)


def kernels(workers=1):
    """A bounded native pool, or None. Only an absent extension/API causes a fallback."""
    if os.environ.get("CAVITAS_CAVITY_BACKEND") == "python":
        return None
    cohort = _cohort.get()
    if cohort is not None:
        return cohort[0]
    try:
        extension = importlib.import_module("cavitas_native")
    except ImportError:
        return None
    factory = getattr(extension.geometry, "CavityKernels", None)
    if factory is None:
        _say_outdated()
        return None
    return factory(worker_count(workers))


# A frame cohort owns one bounded Rayon pool. Python frame threads only orchestrate the stages;
# all their native queries and walkers enter this same pool, with the GIL released.


@lru_cache(maxsize=1)
def _partition_compatible():
    """NumPy may dispatch argpartition differently by version/CPU. Keep its path when it does.

    This probes the scalar partition implementation, not the scientific answers. Every native row
    that exhausts that implementation's median-of-three budget also requests the Python oracle.
    """
    import numpy as np

    kernel = kernels(1)
    if kernel is None or not hasattr(kernel, 'frames'):
        return False
    rng = np.random.default_rng(615)
    values = np.concatenate([rng.normal(size=(2048, 24)), rng.integers(0, 5, (2048, 24)),
                             np.tile(np.arange(24), (24, 1))])
    for i in range(24):
        values[-i-1] = np.roll(np.arange(24), i)
    actual = kernel.frames().partition6(values)
    good = actual[:, 0] >= 0
    return bool(np.array_equal(actual[good], np.argpartition(values, 5, axis=1)[good, :6]))


def frame_engine(kernel):
    """The cohort's frame collection, or a single frame collection on the same native API."""
    if os.environ.get("CAVITAS_CAVITY_BACKEND") == "legacy" or kernel is None or not hasattr(kernel, 'frames'):
        return None
    cohort = _cohort.get()
    return cohort[1] if cohort is not None else kernel.frames()


class FrameThreads(ThreadPoolExecutor):
    """Concurrent frame pipelines sharing one native frame collection and one Rayon budget."""

    def __init__(self, workers, pipelines=None):
        kernel = kernels(workers)
        self.cohort = (kernel, kernel.frames())
        super().__init__(max_workers=min(workers, 4) if pipelines is None else min(workers, pipelines),
                         thread_name_prefix='cavitas-frame')

    def submit(self, fn, /, *args, **kwargs):
        def run():
            token = _cohort.set(self.cohort)
            try:
                return fn(*args, **kwargs)
            finally:
                _cohort.reset(token)
        return super().submit(run)


def frame_threads_available():
    if os.environ.get("CAVITAS_CAVITY_BACKEND") == "legacy":
        return False
    kernel = kernels(1)
    return kernel is not None and hasattr(kernel, 'frames')
