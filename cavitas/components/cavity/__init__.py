"""Retired spelling of the cavity engine, which is ``from cavitas import cavity`` now (spec/library/components.md)."""

import warnings

from ...cavity.engine import *  # noqa: F403
from ...cavity.engine import __all__, from_ase  # noqa: F401

warnings.warn("cavitas.components.cavity is cavitas.cavity now: write `from cavitas import cavity`",
              DeprecationWarning, stacklevel=2)
