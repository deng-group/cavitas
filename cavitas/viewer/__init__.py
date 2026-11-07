"""Retired spelling of the studio component, which is ``from cavitas import studio`` now (spec/library/components.md).

``cavitas.viewer`` and every ``cavitas.viewer.<module>`` still import, each as the very module object of its
``cavitas.studio`` counterpart, so a class, a monkeypatch or an ``isinstance`` check sees one thing, not two.
"""

import importlib
import importlib.abc
import importlib.util
import sys
import warnings

from ..studio import *  # noqa: F403
from ..studio import __all__  # noqa: F401

_OLD, _NEW = __name__ + ".", "cavitas.studio."


class _Alias(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    """Answers ``cavitas.viewer.X`` with the already-imported ``cavitas.studio.X``."""

    def find_spec(self, name, path=None, target=None):
        if name.startswith(_OLD):
            return importlib.util.spec_from_loader(name, self)
        return None

    def create_module(self, spec):
        return importlib.import_module(_NEW + spec.name[len(_OLD):])

    def exec_module(self, module):
        pass


if not any(isinstance(finder, _Alias) for finder in sys.meta_path):
    sys.meta_path.insert(0, _Alias())

warnings.warn("cavitas.viewer is cavitas.studio now: write `from cavitas import studio`", DeprecationWarning,
              stacklevel=2)

# The package itself is studio's, not a copy of its names: `cavitas.viewer.X = ...` reaches the studio too.
sys.modules[__name__] = sys.modules["cavitas.studio"]
