"""A sequence's frames as one data type: the union of their sites, how each step matched, and how they rebase."""

from __future__ import annotations

from dataclasses import dataclass, replace
from typing import Any, Iterable

import numpy as np

from ..cavity.detection import Cavity
from .correspondence import RigidMove
from .properties import Properties
from .frame_motion import _rigid_moves, _unwrapped


@dataclass(frozen=True, slots=True)
class Step:
    """How one adjacent pair of frames was matched, and how well.

    One of these per gap, never per frame: a verdict belongs to the step
    between two structures and not to either of them. A reader sees it on the
    track under the frame number, which is why ``worst`` is here beside the
    count -- the weakest pair is where a wrong match hides, and an rms alone
    would average it away.
    """

    rung: str
    matched: int
    arrived: int
    departed: int
    rms: float
    worst: float
    note: str

    @property
    def cut(self) -> bool:
        return self.rung == "none"

    def describe(self) -> str:
        """The line the panel shows for this step."""
        if self.cut:
            return f"cut · {self.note}" if self.note else "cut"
        said = "given" if self.rung in {"identical", "prefix"} else "matched"
        line = f"{said} {self.matched}"
        if self.rung == "displacement":
            line += f" · worst {self.worst:.2f} A"
        if self.arrived:
            line += f" · {self.arrived} arrive"
        if self.departed:
            line += f" · {self.departed} leave"
        return line


@dataclass(frozen=True, slots=True)
class FrameSet:
    """One structure's coordinate frames, in the order they are played."""

    reference: Any
    """The structure the scene is built from, with its species and site order.

    It is the *longest* frame rather than the first, because the scene needs
    every site the sequence will ever draw: a loading series starts with one
    guest and ends with eight, and a page built on the first rung would have
    nowhere to put the other seven. The presence mask hides the ones a frame
    does not have.
    """

    reference_index: int
    """Which frame the scene was built from, so a rebase shifts by the right one."""

    symbols: tuple[str, ...]
    """The union site list, every frame's atoms in one order."""

    positions: np.ndarray
    """``(frames, sites, 3)`` cartesian coordinates, unwrapped along the sequence."""

    present: np.ndarray
    """``(frames, sites)`` booleans: whether each site exists in each frame."""

    labels: tuple[str, ...]
    """One caption per frame, in the panel's own words -- "3 guests", "step 40".

    A plain sequence has nothing to say about itself, so its captions are the
    frame numbers; :meth:`captioned` puts the caller's own words there.
    """

    cavities: tuple[Cavity, ...] = ()
    """The cavity menu, solved once. Never recomputed per frame."""

    guest_indices: tuple[int, ...] = ()

    moving_framework: bool = False
    """Whether anything but a guest moves, which is what makes the markers
    reference-frame markers rather than the current geometry's cavities."""

    steps: tuple[Step, ...] = ()
    """One verdict per gap, so ``len(steps) == len(self) - 1``."""

    rigid_units: tuple[tuple[int, ...], ...] = ()
    """The molecules bond perception found, in union slots, shipped once.

    Cavitas is handed its rigid segments where ChimeraX has to detect them by
    hinge-finding: a guest is a finite bonded component, and the molecule
    reassembly the scene already performs is the same list."""

    rigid_moves: tuple[tuple[RigidMove, ...], ...] = ()
    """Per gap, the units that turned far enough to be worth rotating as a body.

    A unit is absent when it deformed, when it barely turned, or when it is not
    in both frames. Absent means interpolate it straight, which is why the
    fallback needs no flag."""

    properties: Properties | None = None
    """What each frame's calculation said: energy, forces, stress. See :mod:`cavitas.studio.properties`."""

    def __len__(self) -> int:
        return int(self.positions.shape[0])

    @property
    def site_count(self) -> int:
        return int(self.positions.shape[1])

    def frame(self, index: int) -> np.ndarray:
        """One frame's coordinates, for the sites present in it."""
        return self.positions[index][self.present[index]]

    def captioned(self, labels: Iterable[str]) -> "FrameSet":
        """The same frames under captions of the caller's own choosing."""
        chosen = tuple(str(label) for label in labels)
        if len(chosen) != len(self):
            raise ValueError(
                f"{len(chosen)} labels for {len(self)} frames; give one per frame or none"
            )
        return replace(self, labels=chosen)

    def rebased(self, coordinates: np.ndarray) -> "FrameSet":
        """This sequence re-anchored on the coordinates the scene actually draws.

        The scene reassembles the molecules of frame zero, which moves some
        atoms by a lattice vector from where the file stored them. Every frame
        is shifted by that same per-atom constant, so the sequence stays
        continuous and starts exactly where the drawn structure is.
        """
        shift = np.asarray(coordinates, dtype=float) - self.positions[self.reference_index]
        return replace(
            self,
            positions=self.positions + shift,
            rigid_moves=_rigid_moves(self.positions + shift, self.present, self.steps, self.rigid_units),
        )

    def walked(self) -> "FrameSet":
        """This sequence made continuous across every step, the ones that cut included.

        Playback restarts from the stored coordinates after a cut, because it
        does not claim that a site is the same atom on both sides of one. A
        picture that reads a site's positions in every frame as one atom's path
        -- a trace, a band's poses -- claims exactly that already, and on
        coordinates wrapped into the cell the restart moves an atom by a whole
        lattice vector between two frames. A band whose framework hydrogens
        swing further than the matching distance cuts at nearly every step, so
        this is the common case rather than the odd one. Each step is taken as
        the shortest image, a molecule's as one body, exactly as between frames
        that matched.
        """
        lattice = np.asarray(self.reference.lattice.matrix, dtype=float)
        positions = _unwrapped(lattice, self.positions, self.present, (), self.rigid_units)
        return replace(
            self,
            positions=positions,
            rigid_moves=_rigid_moves(positions, self.present, self.steps, self.rigid_units),
        )
