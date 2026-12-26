"""Features installed from a zip, for notebooks, the command line and the app (``spec/engine/extensions.md``)::

    cavitas.features.install("diffusion-paths-0.1.0.zip")
    cavitas.features.installed()
    cavitas.features.turn_off("org.example.diffusion-paths")
    cavitas.features.remove("org.example.diffusion-paths")

An installed feature that is on runs in every viewer opened afterwards; ``View(..., features=[...])`` names those of one
viewer. A feature can do anything you can do on this computer.
"""

from __future__ import annotations


from . import store
from .author import new, pack
from .bundle import Refused
from .store import Installed, install, installed

__all__ = ["Installed", "Refused", "install", "installed", "new", "pack", "remove", "turn_off", "turn_on"]


def turn_on(id: str) -> None:
    """Run the feature ``id`` in every viewer opened from now on."""
    store.turn(id, True)


def turn_off(id: str) -> None:
    """Stop the feature ``id``: its Python here ends, and no viewer opened from now on runs it."""
    store.turn(id, False)
    _stop(id)


def remove(id: str) -> None:
    """Remove the feature ``id``: every version of it, its folder and its Python environment."""
    _stop(id)
    store.remove(id)


def _stop(id: str) -> None:
    from .workers import WORKERS

    WORKERS.stop(id)


