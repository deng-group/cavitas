"""Named checks on a structure and on every frame of a run, each finding citing its atoms as selections.

The single-frame checks are MOFChecker's (https://github.com/lamalab-org/mofchecker, MIT) where it has one; the
two trajectory checks, a molecule that comes apart and a bond pulled past its cutoff, read each frame against the
first. Thresholds live in one versioned :class:`CheckPolicy`. Bonds come from the native kernel when
``cavitas_native`` is installed and from pymatgen's neighbour list otherwise, with the same rows either way.

``run(view, names=None)`` is what the agent channel calls; ``run_checks`` takes arrays and frames directly.
"""

from .findings import Finding
from .policy import DEFAULT_POLICY, CheckPolicy
from .runner import CHECKS, Check, check_structure, run_checks
from .view import run

__all__ = ["CHECKS", "Check", "CheckPolicy", "DEFAULT_POLICY", "Finding", "check_structure", "run", "run_checks"]
