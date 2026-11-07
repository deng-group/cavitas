"""The group a framework acts on its cavities and on a guest's orientation with.

Enumerating derivative structures is settled work — Hart and Forcade's algorithm,
and the packages built on it — but all of it quotients a permutation action on
*site occupations*. A guest is not an occupation: it carries three rotational
degrees of freedom as well as a position, so the object an operation acts on is a
pose, and no existing implementation takes that input. This module is the part
that has to be built, and it is deliberately small: the operations come from
pymatgen, the orientations come from the same generator an insertion search uses,
and what is added is the action of one on the other.

Three things here are easy to get wrong and are done explicitly.

Operations are deduplicated. From spglib 2 onwards a spatial operation can come
back twice when no magnetic moments are set, once per time-reversal flag, so a
loop that assumes one appearance per group element counts every orbit twice.

Rotations are compared with a bi-invariant metric, never component by component.
A unit quaternion double-covers SO(3), so ``q`` and ``-q`` are the same rotation
and their components are as different as two rotations can be. The angle between
them is ``2 arccos|q1 . q2|``, which is the geodesic distance and is what
``rotation_separation`` returns.

Position and orientation are given separate tolerances. One combined tolerance
accepts a match where the centre lands and the orientation does not, which is the
failure that silently merges two genuinely different configurations.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Sequence

import numpy as np

from ..guest.geometry import Guest


@dataclass(frozen=True, slots=True)
class SymmetryOperation:
    """One space-group operation, as the record a result can carry.

    ``rotation`` and ``translation`` are in fractional coordinates and act as
    ``x' = W x + w``, which is the convention spglib and pymatgen both use.
    ``label_map`` is what that does to the cavity labels, modulo lattice
    translations — an operation may carry a cavity onto a periodic image of
    another, and the image is the same cavity.
    """

    index: int
    rotation: tuple[tuple[float, float, float], ...]
    translation: tuple[float, float, float]
    label_map: tuple[tuple[str, str], ...]

    def describe(self) -> str:
        """One line naming what this operation does, for a result to print."""
        moves = ", ".join(f"{source}->{target}" for source, target in self.label_map)
        return f"operation {self.index}: w={tuple(round(v, 4) for v in self.translation)}, {moves}"


@dataclass(slots=True)
class CavityAction:
    """One operation, ready to be applied: the record, its numbers, its permutation."""

    operation: SymmetryOperation
    cartesian_rotation: np.ndarray
    permutation: dict[str, str]


def framework_operations(
    structure: Any, *, symprec: float = 0.01, angle_symprec: float = 5.0
) -> list[tuple[np.ndarray, np.ndarray]]:
    """The space group of a structure, once per element rather than twice.

    ``symprec`` is a distance in angstroms and ``angle_symprec`` is in degrees;
    they are separate in spglib and are kept separate here.
    """
    from pymatgen.symmetry.analyzer import SpacegroupAnalyzer

    analyzer = SpacegroupAnalyzer(structure, symprec=symprec, angle_tolerance=angle_symprec)
    seen: dict[tuple, tuple[np.ndarray, np.ndarray]] = {}
    for operation in analyzer.get_symmetry_operations():
        rotation = np.asarray(operation.rotation_matrix, dtype=float)
        translation = np.mod(np.asarray(operation.translation_vector, dtype=float), 1.0)
        key = (tuple(np.rint(rotation).astype(int).ravel().tolist()), tuple(np.round(translation, 6).tolist()))
        seen.setdefault(key, (rotation, translation))
    return list(seen.values())


#: How far, in angstroms, an atom may stand from where an approximate operation puts an atom of its element, and the
#: share of heavy atoms that has to hold for the operation to count. A framework at 298 K in the reference calibration stood up
#: to 1.6 A from its relaxed C2/m positions (median 0.3 A), so spglib reads every frame as P1 at any tolerance.
APPROXIMATE_REACH = 0.7
APPROXIMATE_SHARE = 0.8


def approximate_operations(structure: Any, excluded_indices: Any = ()) -> list[tuple[np.ndarray, np.ndarray]]:
    """The operations a thermally disordered framework almost has: candidates from its metal sublattice read at 1 A,
    each kept when it puts ``APPROXIMATE_SHARE`` of the heavy framework atoms within ``APPROXIMATE_REACH`` of an atom
    of their own element. The identity is always kept."""
    import spglib
    from pymatgen.core import Element

    excluded = {int(index) for index in excluded_indices}
    kept = [index for index in range(len(structure)) if index not in excluded]
    numbers = np.asarray([structure[index].specie.Z for index in kept])
    fractional = np.mod(np.asarray([structure[index].frac_coords for index in kept], dtype=float), 1.0)
    matrix = np.asarray(structure.lattice.matrix, dtype=float)
    heavy = numbers > 1
    metals = np.asarray([Element.from_Z(int(z)).is_metal for z in numbers])
    source = metals if metals.sum() >= 2 else heavy
    found = spglib.get_symmetry((matrix, fractional[source], numbers[source]), symprec=1.0) if source.any() else None
    candidates = list(zip(found["rotations"], found["translations"])) if found else []
    identity = (np.eye(3), np.zeros(3))
    operations = [identity]
    for rotation, translation in candidates:
        rotation = np.asarray(rotation, dtype=float)
        translation = np.mod(np.asarray(translation, dtype=float), 1.0)
        if np.allclose(rotation, np.eye(3)) and np.allclose(np.minimum(translation, 1 - translation), 0, atol=1e-6):
            continue
        moved = np.mod(fractional[heavy] @ rotation.T + translation, 1.0)
        held = 0
        for number in np.unique(numbers[heavy]):
            mine = numbers[heavy] == number
            offset = moved[mine][:, None, :] - fractional[heavy][mine][None, :, :]
            offset -= np.round(offset)
            held += int((np.linalg.norm(offset @ matrix, axis=2).min(axis=1) <= APPROXIMATE_REACH).sum())
        if held >= APPROXIMATE_SHARE * heavy.sum():
            operations.append((rotation, translation))
    return operations


def cartesian_rotation(lattice: Any, rotation: np.ndarray) -> np.ndarray:
    """The same operation's linear part, acting on cartesian column vectors.

    A fractional row vector becomes cartesian by ``f @ M``, so a column vector is
    ``M^T f`` and the linear part conjugates as ``M^T W (M^T)^-1``. Written this
    way it composes directly with a guest's own rotation, which is the whole
    point of computing it.
    """
    matrix = np.asarray(lattice.matrix, dtype=float).T
    return matrix @ rotation @ np.linalg.inv(matrix)


def cavity_permutation(
    lattice: Any,
    labels: Sequence[str],
    fractional: np.ndarray,
    rotation: np.ndarray,
    translation: np.ndarray,
    tolerance: float,
) -> dict[str, str] | None:
    """Where each cavity centre lands, or None if the set is not mapped onto itself.

    The match is made modulo lattice translations, because an operation may carry
    a cavity onto a periodic image of another and that image is the same cavity.
    An operation that sends any centre somewhere no cavity sits is not an
    operation of the cavity set, whatever it is of the framework, and is dropped
    rather than approximated.
    """
    images = fractional @ rotation.T + translation
    distances = lattice.get_all_distances(images, fractional)
    mapping: dict[str, str] = {}
    for source, row in enumerate(distances):
        target = int(np.argmin(row))
        if row[target] > tolerance:
            return None
        mapping[labels[source]] = labels[target]
    # A permutation, not merely a map: two cavities landing on one would mean the
    # tolerance is swallowing a distinction the structure actually makes.
    if len(set(mapping.values())) != len(labels):
        return None
    return mapping


def rotation_quaternion(matrix: np.ndarray) -> np.ndarray:
    """The unit quaternion ``[x, y, z, w]`` of a rotation matrix.

    Built from whichever diagonal combination is largest, which is what keeps the
    division well conditioned at every rotation rather than at most of them.
    """
    m = np.asarray(matrix, dtype=float)
    trace = m[0, 0] + m[1, 1] + m[2, 2]
    if trace > 0:
        scale = 2.0 * np.sqrt(1.0 + trace)
        quaternion = [
            (m[2, 1] - m[1, 2]) / scale,
            (m[0, 2] - m[2, 0]) / scale,
            (m[1, 0] - m[0, 1]) / scale,
            0.25 * scale,
        ]
    else:
        axis = int(np.argmax(np.diag(m)))
        other, third = (axis + 1) % 3, (axis + 2) % 3
        scale = 2.0 * np.sqrt(1.0 + m[axis, axis] - m[other, other] - m[third, third])
        quaternion = [0.0, 0.0, 0.0, (m[third, other] - m[other, third]) / scale]
        quaternion[axis] = 0.25 * scale
        quaternion[other] = (m[other, axis] + m[axis, other]) / scale
        quaternion[third] = (m[third, axis] + m[axis, third]) / scale
    return np.asarray(quaternion) / np.linalg.norm(quaternion)


def rotation_separation(first: np.ndarray, second: np.ndarray) -> float:
    """The angle between two rotations, in degrees, by a bi-invariant metric.

    ``2 arccos|q1 . q2|`` — the absolute value is what makes ``q`` and ``-q`` the
    same rotation, which they are.
    """
    dot = abs(float(np.dot(first, second)))
    return float(np.degrees(2.0 * np.arccos(min(1.0, dot))))


def proper_point_group(guest: Guest) -> list[np.ndarray]:
    """The guest's own rotations, the ones that leave it looking unchanged.

    Only proper rotations count: a reflection cannot be reached by turning a
    rigid body, so quotienting by one would merge two poses that are genuinely
    different placements of the same molecule.
    """
    from pymatgen.core import Molecule
    from pymatgen.symmetry.analyzer import PointGroupAnalyzer

    # The body frame is already centred on the centre of mass, which is where a
    # point-group analysis wants the molecule.
    analyzer = PointGroupAnalyzer(Molecule(list(guest.symbols), guest.offsets), tolerance=0.1)
    rotations = [np.eye(3)]
    for operation in analyzer.get_symmetry_operations():
        matrix = np.asarray(operation.rotation_matrix, dtype=float)
        if np.linalg.det(matrix) > 0 and not any(np.allclose(matrix, kept, atol=1e-6) for kept in rotations):
            rotations.append(matrix)
    return rotations


class OrientationGrid:
    """A discretisation of SO(3), quotiented by the guest's own rotations.

    The grid is the one an insertion search already uses, so an orientation named
    here is an orientation that search can be asked for. What is added is the
    quotient — without it a linear molecule such as CO2 has every orientation
    counted twice, through the flip of its own axis — and the snap that carries
    an arbitrary rotation back onto the grid.

    The snap is where the tolerance earns its keep. A Fibonacci grid is not
    invariant under the crystal's point group, so a symmetry operation carries a
    grid orientation to a rotation *near* another grid orientation rather than
    onto it. ``tolerance`` is the width of "near", and it is tied to the grid's
    own spacing rather than hidden as a constant.
    """

    def __init__(self, rotations: Sequence[np.ndarray], point_group: Sequence[np.ndarray], tolerance: float):
        self.rotations = list(rotations)
        self.point_group = list(point_group)
        self.tolerance = float(tolerance)
        self.representatives = self._reduce()
        # Every rotation each representative is indistinguishable from, flattened
        # once so a snap is one nearest-neighbour scan rather than a double loop.
        self._quaternions = np.asarray(
            [
                rotation_quaternion(self.rotations[index] @ member)
                for index in self.representatives
                for member in self.point_group
            ]
        )
        self._owner = np.repeat(np.arange(len(self.representatives)), len(self.point_group))

    def __len__(self) -> int:
        return len(self.representatives)

    def matrix(self, place: int) -> np.ndarray:
        """The rotation matrix of the ``place``-th distinct orientation."""
        return self.rotations[self.representatives[place]]

    def _reduce(self) -> list[int]:
        """One index per class of orientations the guest's own symmetry identifies."""
        kept: list[int] = []
        quaternions: list[np.ndarray] = []
        for index, rotation in enumerate(self.rotations):
            candidates = [rotation_quaternion(rotation @ member) for member in self.point_group]
            if any(
                rotation_separation(candidate, existing) <= self.tolerance
                for candidate in candidates
                for existing in quaternions
            ):
                continue
            kept.append(index)
            quaternions.append(rotation_quaternion(rotation))
        return kept

    def snap(self, rotation: np.ndarray) -> int | None:
        """Which distinct orientation a rotation is, or None if it is none of them."""
        quaternion = rotation_quaternion(rotation)
        dots = np.abs(self._quaternions @ quaternion)
        nearest = int(np.argmax(dots))
        angle = float(np.degrees(2.0 * np.arccos(min(1.0, float(dots[nearest])))))
        return int(self._owner[nearest]) if angle <= self.tolerance else None
