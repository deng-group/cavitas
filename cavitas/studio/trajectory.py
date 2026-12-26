"""One structure, many coordinate frames: the object playback is driven from.

A trajectory and a selection are the same Python type and completely different
objects. A selection is an unordered set of *independent* structures, each with
its own formula, its own cavity list and its own document. A trajectory is one
structure at several coordinate frames, and everything expensive about it --
bond perception, molecule reassembly, symmetry families, cavity colours,
polyhedra -- is solved once for frame zero and stays solved. That is the whole
reason playback can run at video rates: a frame costs twelve bytes an atom and
nothing else.

Four rulings live in this module because each one is invisible in the data and
would otherwise be discovered the expensive way.

**A union site list with a per-frame presence flag, never deltas.** The rungs of
a ``loading_series`` hold *different numbers of guest atoms* -- each rung is a
prefix of the fill -- and the client's only coordinate path replaces a model's
whole frame at once, which requires the same atom list every time. Deltas also
break seeking, they break a re-fetch, and they accumulate coordinate error.

**Unwrap along the sequence.** Coordinates are stored wrapped into the cell, so
a guest crossing a face is stored on the far side of it and would teleport by a
lattice vector between two frames. Each atom's displacement from the previous
frame is taken through the minimum image and accumulated, which is the same
thing every trajectory viewer does and the reason none of them flicker.

**One lattice for the sequence.** The cell edges, the periodic images and the
cavity markers are all instanced from one lattice matrix, so a sequence whose
cell changes is refused by name rather than drawn against the wrong cell.

**Cavities are fixed for the sequence**, and a frame never recomputes them. When
the framework moves they are labelled reference-frame markers in the panel, so
nobody reads a marker as the current geometry's cavity, and no clearance is ever
interpolated: a margin on screen must name the frame it was measured at.
"""

from __future__ import annotations

from dataclasses import dataclass
from itertools import product
from pathlib import Path
from typing import Any, Iterable, Sequence

import numpy as np

from ..bonding import Bonding

# The playback control uses the same lower bound. Rates below this are not
# useful to expose as a setting and would otherwise make documents disagree
# about what the viewer accepts.
MIN_FPS = 0.01
from ..cavity.detection import Cavity
from ..topology import Bond
from .correspondence import MATCH_TOLERANCE, Match, correspond
from .properties import Properties, properties_of_sequence, properties_of_vasprun
from .array_frames import trajectory_frames  # noqa: F401 - re-exported for the split module's API
from .frame_motion import _framework_moves, _minimum_image_lengths, _reference, _rigid_moves, _rigid_units, _unwrapped  # noqa: F401 - re-exported for the split module's API
from .frame_set import FrameSet, Step
from .trajectory_view import DEFAULT_PLAYBACK_MODE, PLAYBACK_MODES, _build_trajectory, build_streamed, frames_document  # noqa: F401 - re-exported for the split module's API

#: How close two frames' lattices must be, per matrix element in angstroms, to
#: count as the same cell.
LATTICE_TOLERANCE = 1e-6


def build_trajectory(
    items: Any,
    *,
    guest_indices: Iterable[int] | None = None,
    labels: Iterable[str] | None = None,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    indexed: bool = False,
) -> FrameSet:
    """Read an ordered sequence of structures into one playable frame set.

    It takes what the package already produces -- the ``tuple[Loading, ...]`` of
    :func:`cavitas.loading_series`, a :class:`~cavitas.MultiInsertionResult`, a
    :class:`~cavitas.ConfigurationSet`, or a plain sequence of pymatgen
    ``Structure`` or ``ase.Atoms`` -- because those are the first real callers
    and they exist already.

    Input indices are persistent atom identities. Each adjacent pair is put
    through :func:`~cavitas.studio.correspondence.correspond`, and the result is
    kept per gap: a sequence may morph across some steps and cut across others.
    ``indexed=True`` says the frames are one run in one atom order, so a step
    matches whenever its species agree site for site, however far its atoms
    moved.
    A symmetric molecule keeps the same atoms at its ends rather than swapping
    them to show a smaller symmetry-equivalent angle.

    A gap that cuts does **not** grow the site list. Sharing a slot is a storage
    decision and interpolating across it is a display one, so an unmatched frame
    is laid into the slots already there, by species, in index order.
    """
    structures, captions, cavities, guests, properties = _sequence(items)
    if not structures:
        raise ValueError("a trajectory needs at least one frame; this sequence is empty")

    lattice = np.asarray(structures[0].lattice.matrix, dtype=float)
    for index, structure in enumerate(structures[1:], start=1):
        other = np.asarray(structure.lattice.matrix, dtype=float)
        if not np.allclose(lattice, other, atol=LATTICE_TOLERANCE):
            raise ValueError(
                f"frame {index} has a different lattice from the rest, and the cell edges, the "
                "periodic images and the cavity markers are all drawn from one cell. Play the "
                "frames of one cell, or view the changing cells as a selection instead: "
                'cavitas.show(frames, query="...")'
            )

    symbols, positions, present, steps = _union(structures, bonding, None if bonds is None else tuple(bonds), indexed)
    if steps and all(step.cut for step in steps):
        # One gap that cuts is a sequence with a jump in it. Every gap cutting
        # is not a sequence at all: nothing in it is the same structure as
        # anything else, and playing it would be a slideshow wearing a
        # scrub bar.
        raise ValueError(
            f"no two adjacent frames of these {len(structures)} correspond -- "
            f"{steps[0].note or 'nothing matched'} -- so this is a set of unrelated "
            "structures rather than one structure's frames. Show it as a set: "
            'cavitas.show(items, query="...")'
        )
    supplied_bonds = None if bonds is None else tuple(bonds)
    chosen = (
        tuple(dict.fromkeys(int(index) for index in guest_indices)) if guest_indices else guests
    )
    initial = _reference(structures[0].lattice, symbols, positions[0], structures[0])
    initial_units = _rigid_units(
        initial, bonding=bonding, bonds=supplied_bonds, separate_indices=chosen
    )
    positions = _unwrapped(lattice, positions, present, steps, initial_units)
    reference_index = int(np.argmax(present.sum(axis=1)))
    reference = _reference(structures[0].lattice, symbols, positions[reference_index], structures[0])

    units = _rigid_units(
        reference, bonding=bonding, bonds=supplied_bonds, separate_indices=chosen
    )
    frames = FrameSet(
        reference=reference,
        reference_index=reference_index,
        symbols=symbols,
        positions=positions,
        present=present,
        labels=captions,
        cavities=cavities,
        guest_indices=chosen,
        moving_framework=_framework_moves(positions, present, chosen),
        steps=steps,
        rigid_units=units,
        rigid_moves=_rigid_moves(positions, present, steps, units),
        properties=properties,
    )
    return frames if labels is None else frames.captioned(labels)


@dataclass(frozen=True)
class Trajectory:
    """One structure's frames as an array of coordinates, not as structures.

    ``structure`` says what the atoms are -- species, site order, the cell --
    and ``coordinates`` where they stand in each frame: cartesian angstroms,
    shaped ``(frames, sites, 3)``, in the structure's own site order. Anything
    that slices like a NumPy array will do, a ``numpy.memmap`` of a trajectory
    on disk included, and it is read in place rather than copied into frames.

    This is the shape a molecular-dynamics run, a band or any long sequence
    already has, and the one a page can be built from without building a
    pymatgen ``Structure`` per frame: the site order is the identity, the bonds
    are perceived once from the first frame, and every per-frame question --
    how far each atom moved, whether the step can be drawn as motion -- is a
    pass of array arithmetic.
    """

    structure: Any
    coordinates: Any
    labels: Sequence[str] | None = None
    stream: bool | None = None
    """Whether the frames are fetched as they play rather than carried in the
    page. ``None`` streams exactly the runs too large to embed; see
    :mod:`cavitas.studio.streams` for what that costs and what it draws."""
    properties: Properties | None = None
    """Each frame's energy, forces and stress; an extended XYZ's are read from it."""
    source: str | Path | None = None
    """The file these coordinates are the frames of, frame for frame, which the panel's frame card names
    (:mod:`cavitas.studio.frame_card`). :meth:`read` sets it. Set it by hand only for that file's frames
    moved as a whole; a file whose frame or site count differs is refused."""

    @classmethod
    def read(
        cls,
        path: Any,
        *,
        topology: Any = None,
        labels: Sequence[str] | None = None,
        stream: bool | None = None,
    ) -> "Trajectory":
        """A trajectory file -- an XDATCAR, an extended XYZ, an ASE ``.traj``, an XTC or a DCD -- read where it lies,
        or the models of a protein's or a nucleic acid's PDB or mmCIF file.

        The file is scanned once for where its frames start and a frame is
        parsed only when something asks for it. An XTC or a DCD holds positions
        only and is read through MDAnalysis with the ``topology`` it was written
        from. With ``cavitas[native]`` installed, a LAMMPS dump (``.lammpstrj``,
        ``.lammpsdump``, ``.dump``) is read too, and every format but DCD is
        indexed and parsed by the compiled reader. See
        :mod:`cavitas.studio.readers`.
        """
        from .readers import read_trajectory

        structure, frames, properties = read_trajectory(path, topology)
        return cls(structure, frames, labels=labels, stream=stream, properties=properties, source=path)


def _sequence(
    items: Any,
) -> tuple[list[Any], tuple[str, ...], tuple[Cavity, ...], tuple[int, ...], Properties | None]:
    """The structures, their captions, the cavity menu, the guest sites and each frame's properties."""
    from ..cavity.configurations import ConfigurationSet
    from ..guest.insertion import MultiInsertionResult
    from ..guest.loading import Loading

    if isinstance(items, MultiInsertionResult):
        # The rungs of one sequential fill: the framework, then one more guest
        # at a time, which is the series the result was built through.
        placed = [item for item in items.results if item.structure is not None]
        return (
            [item.structure for item in placed],
            tuple(f"{index} in {item.cavity.label}" for index, item in enumerate(placed, start=1)),
            items.cavities,
            items.guest_indices,
            None,
        )
    if hasattr(items, "ionic_steps"):
        steps = list(items.ionic_steps)
        return (
            [step["structure"] for step in steps],
            tuple(f"step {index}" for index in range(len(steps))),
            (),
            (),
            properties_of_vasprun(items),
        )
    if isinstance(items, ConfigurationSet):
        kept = [entry for entry in items.configurations if entry.structure is not None]
        return (
            [entry.structure for entry in kept],
            tuple(str(entry.label) for entry in kept),
            items.cavities if hasattr(items, "cavities") else (),
            (),
            None,
        )

    listed = list(items)
    if listed and isinstance(listed[0], Loading):
        rungs = [rung for rung in listed if rung.structure is not None]
        return (
            [rung.structure for rung in rungs],
            tuple(f"{rung.count} guest{'s' if rung.count != 1 else ''}" for rung in rungs),
            rungs[-1].result.cavities if rungs else (),
            rungs[-1].result.guest_indices if rungs else (),
            None,
        )
    properties = properties_of_sequence(listed)
    structures = [_as_structure(item) for item in listed]
    return structures, tuple(f"{index}" for index in range(len(structures))), (), (), properties


def _as_structure(item: Any) -> Any:
    """One frame as a pymatgen ``Structure``, whatever it arrived as."""
    if hasattr(item, "lattice") and (hasattr(type(item), "frac_coords") or hasattr(item, "frac_coords")):
        return item
    if hasattr(item, "structure") and item.structure is not None:
        return item.structure
    plain = _plain_atoms(item)
    if plain is not None:
        return plain
    from pymatgen.io.ase import AseAtomsAdaptor

    try:
        return AseAtomsAdaptor.get_structure(item)
    except Exception as failure:  # noqa: BLE001 - the refusal has to name what it got
        raise TypeError(
            f"a frame must be a pymatgen Structure, an ase.Atoms, or something carrying a "
            f".structure; this one is {type(item).__name__} ({failure})"
        ) from failure


def _union(
    structures: Sequence[Any],
    bonding: Bonding | str | None = None,
    bonds: tuple[Bond, ...] | None = None,
    indexed: bool = False,
) -> tuple[tuple[str, ...], np.ndarray, np.ndarray, tuple[Step, ...]]:
    """Every frame's atoms laid into one slot list, and how each step matched.

    The slot list grows only when a frame holds an atom of a species no free
    slot holds. An unmatched frame is laid into the slots already standing, by
    species, in index order -- so a step that cuts costs nothing in storage,
    and forty differently ordered hundred-atom frames share one hundred slots
    rather than four thousand. A caller's ``bonding`` or ``bonds`` decides which atoms are one molecule when a frame
    is put back together, as it does everywhere else.
    """
    symbols: list[str] = []
    home: list[np.ndarray] = []
    claimed: list[list[int]] = []
    steps: list[Step] = []
    assembled: list[np.ndarray] = []

    from ..site_arrays import site_symbols
    from ..topology import assembled_coordinates, periodic_topology

    topologies: list[Any] = []
    previous_names: list[str] = []

    def topology(index: int) -> Any:
        if topologies[index] is None:
            topologies[index] = periodic_topology(structures[index], bonding=bonding, bonds=bonds)
        return topologies[index]

    for index, structure in enumerate(structures):
        names = site_symbols(structure)
        topologies.append(None)
        held = None if index == 0 else _held(structures[index - 1], structure, previous_names, names)
        previous_names = names
        if held is not None:
            # Every site moved less than the matching distance, so no molecule
            # needed its exemption and none can have travelled an ambiguous
            # half cell: the match is the indexed one whatever the bonds are,
            # and the frame is the last one stepped by its own minimum images,
            # which keeps every molecule as whole as it was. No bonds are
            # perceived for it. See `_held`.
            found, step = held
            coordinates = assembled[index - 1] + step
            assembled.append(coordinates)
        else:
            coordinates = assembled_coordinates(structure, topology(index))
            assembled.append(coordinates)
        if index == 0:
            symbols.extend(names)
            home.extend(coordinates)
            claimed.append(list(range(len(structure))))
            continue

        if held is None:
            found = correspond(structures[index - 1], structure, topologies=(topology(index - 1), topology(index)), indexed=indexed)
        before = claimed[index - 1]
        slots: list[int | None] = [None] * len(structure)
        taken: set[int] = set()
        for site, other in enumerate(found.mapping):
            if other is not None:
                slots[site] = before[other]
                taken.add(before[other])

        free: dict[str, list[int]] = {}
        for slot, name in enumerate(symbols):
            if slot not in taken:
                free.setdefault(name, []).append(slot)
        arrived = 0
        for site, slot in enumerate(slots):
            if slot is not None:
                continue
            pool = free.get(names[site])
            if pool:
                slots[site] = pool.pop(0)
            else:
                slots[site] = len(symbols)
                symbols.append(names[site])
                home.append(coordinates[site])
                arrived += 1
        claimed.append([int(slot) for slot in slots])
        steps.append(
            Step(
                rung=found.rung,
                matched=found.matched,
                arrived=arrived,
                departed=len(found.departed(len(structures[index - 1]))),
                rms=found.rms,
                worst=found.worst,
                note=found.note,
            )
        )

    count = len(symbols)
    parked = np.asarray(home, dtype=float)
    positions = np.tile(parked, (len(structures), 1, 1))
    present = np.zeros((len(structures), count), dtype=bool)
    for index, structure in enumerate(structures):
        coordinates = assembled[index]
        for site, slot in enumerate(claimed[index]):
            positions[index, slot] = coordinates[site]
            present[index, slot] = True
    return tuple(symbols), positions, present, tuple(steps)


def _held(
    first: Any, second: Any, first_names: list[str], second_names: list[str]
) -> tuple[Match, np.ndarray] | None:
    """The indexed match of two frames no site moved far between, or ``None``.

    What :func:`~cavitas.studio.correspondence.correspond` would answer, found
    without perceiving a bond. The same sites in the same order, each within
    ``MATCH_TOLERANCE`` of itself by the minimum image, is the identical match
    on either of its paths: the framework ceiling holds for every site, so a
    molecule's exemption from it is never used, and a molecule's centre has
    moved no further than its atoms, so it cannot have travelled the exactly
    half a cell that makes its image ambiguous -- provided half the cell is
    wider than the tolerance, which is checked rather than assumed. The
    distances are the minimum-image ones, measured as pymatgen measures them
    (the nearest of the 27 images in the reduced basis), for every site at once.

    Returns the match and each site's minimum-image step in cartesian
    coordinates. This is the case of nearly every trajectory -- an MD run, a
    band, a relaxation -- and it is what makes a sequence's build a pass of
    array arithmetic per frame instead of a bond perception per frame.
    """
    if len(first) != len(second) or first_names != second_names or not len(first):
        return None
    lattice = first.lattice
    if not np.allclose(lattice.matrix, second.lattice.matrix, atol=LATTICE_TOLERANCE):
        return None
    spacing = 1.0 / np.linalg.norm(lattice.inv_matrix, axis=0).max()
    if spacing <= 2 * MATCH_TOLERANCE:
        return None
    reduced = lattice.lll_matrix
    here = lattice.get_lll_frac_coords(first.frac_coords)
    there = lattice.get_lll_frac_coords(second.frac_coords)
    step = there - here
    step -= np.round(step)
    best_d2 = np.full(len(step), np.inf)
    best = np.zeros((len(step), 3))
    for image in product((-1, 0, 1), repeat=3):
        cartesian = (step + image) @ reduced
        d2 = np.einsum("ij,ij->i", cartesian, cartesian)
        closer = d2 < best_d2
        best_d2[closer] = d2[closer]
        best[closer] = cartesian[closer]
    distances = np.sqrt(best_d2)
    if distances.max() > MATCH_TOLERANCE:
        return None
    match = Match(
        "identical",
        tuple(range(len(second))),
        float(np.sqrt(np.mean(np.square(distances)))),
        float(distances.max()),
        "",
    )
    return match, best


#: What pymatgen's adaptor turns into site properties, constraints or a calculator; an ``Atoms`` holding any of them
#: goes through the adaptor, so nothing it would carry is dropped.
_ADAPTED_ARRAYS = ("tags", "momenta", "initial_charges", "initial_magmoms", "oxi_states")


def _plain_atoms(item: Any) -> Any:
    """An ``ase.Atoms`` holding only elements, positions, a cell and ``info``, as the structure pymatgen's adaptor
    would make of it, with no site made yet (:class:`~cavitas.site_arrays.ArrayStructure`); ``None`` for anything else.

    The adaptor makes a pymatgen site, with its own composition, for every atom: three quarters of a
    million-site ``View``'s build (user, 2026-11-04: "for million atom opening, speed is also important").
    The structure here has the same lattice, periodicity, species, cartesian coordinates and properties, and makes
    its sites only if somebody asks for one.
    """
    if not (hasattr(item, "get_positions") and hasattr(item, "has") and hasattr(item, "cell") and hasattr(item, "pbc")):
        return None
    if getattr(item, "calc", None) is not None or getattr(item, "constraints", None):
        return None
    if any(item.has(name) for name in _ADAPTED_ARRAYS):
        return None
    import numpy as np

    cell = np.asarray(item.cell.array, dtype=float)
    if cell.shape != (3, 3) or abs(np.linalg.det(cell)) < 1e-12:
        return None
    from copy import deepcopy

    from pymatgen.core import Lattice

    from ..site_arrays import ArrayStructure

    structure = ArrayStructure.of(Lattice(cell, pbc=tuple(bool(axis) for axis in item.pbc)), item.get_chemical_symbols(),
                                  item.get_positions())
    structure._properties = deepcopy(getattr(item, "info", {}))
    return structure
