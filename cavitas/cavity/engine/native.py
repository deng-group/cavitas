"""The optional compiled grid (`cavitas_native`), and how many threads a map may use.

The extension is a dependency just like scipy; without it, or with one too old, the grid is filled in Python with the same answer, a few times slower.
"""

import importlib
import os
import warnings

_told = False


def _say_outdated():
    """Say once that the installed extension predates the grid kernel: nothing fails, every search is only slower."""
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
    available = os.cpu_count() or 1
    if hasattr(os, "sched_getaffinity"):
        available = min(available, len(os.sched_getaffinity(0)))
    granted = os.environ.get("NCPUS", "")
    if granted.isdigit():
        available = min(available, max(1, int(granted)))
    return min(16, available)


def kernels(workers=1):
    """A bounded pool holding the compiled grid, or None where the extension is absent, too old or switched off by `CAVITAS_CAVITY_BACKEND=python`."""
    if os.environ.get("CAVITAS_CAVITY_BACKEND") == "python":
        return None
    try:
        extension = importlib.import_module("cavitas_native")
    except ImportError:
        return None
    factory = getattr(extension.geometry, "CavityKernels", None)
    if not hasattr(factory, "grid_fields"):
        _say_outdated()
        return None
    return factory(worker_count(workers))
