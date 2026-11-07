"""The rigid-guest model: one molecule, its radii, and the orientations to try.

A guest reaches Cavitas as an ASE ``g2`` name, an XYZ or CIF file, or an
``ase.Atoms``. All three become the same frozen description: atoms placed
relative to the centre of mass, a van der Waals radius per atom, the longest
principal axis, and what the molecule's own symmetry says about which
orientations are worth testing at all.
"""

from __future__ import annotations

from dataclasses import dataclass
from math import degrees, pi, sqrt
from pathlib import Path
from typing import Any

import numpy as np


@dataclass(slots=True)
class Guest:
    """A rigid molecule centered at its center of mass."""

    atoms: Any
    symbols: tuple[str, ...]
    offsets: np.ndarray
    radii: np.ndarray
    principal_axis: np.ndarray
    linear: bool
    centrosymmetric: bool
    point_group: str
    point_group_order: int
    flexible: bool
    longest_extent: float

    @classmethod
    def from_value(cls, value: str | Path | Any) -> "Guest":
        from ase import Atoms
        from ase.build import molecule
        from ase.io import read
        from pymatgen.core import Molecule
        from pymatgen.symmetry.analyzer import PointGroupAnalyzer

        if isinstance(value, Path):
            if value.suffix.lower() not in {".xyz", ".cif"}:
                raise ValueError("guest files must be xyz or CIF")
            atoms = read(value)
        elif isinstance(value, str):
            atoms = molecule(value)
        elif isinstance(value, Atoms):
            atoms = value.copy()
        else:
            raise TypeError("guest must be an ASE g2 name, pathlib.Path, or ase.Atoms")
        if len(atoms) == 0:
            raise ValueError("guest must contain at least one atom")
        symbols = tuple(atoms.get_chemical_symbols())
        positions = np.asarray(atoms.get_positions(), dtype=float)
        masses = np.asarray(atoms.get_masses(), dtype=float)
        center = np.average(positions, axis=0, weights=masses)
        offsets = positions - center
        covariance = offsets.T @ offsets / len(offsets)
        eigenvalues, eigenvectors = np.linalg.eigh(covariance)
        principal_axis = eigenvectors[:, int(np.argmax(eigenvalues))]
        principal_axis = _canonical_vector(principal_axis)
        moments = atoms.get_moments_of_inertia()
        scale = max(float(np.max(moments)), 1.0)
        linear = len(atoms) > 1 and float(np.min(moments)) <= 1e-6 * scale
        molecule_value = Molecule(symbols, positions)
        analyzer = PointGroupAnalyzer(molecule_value, tolerance=0.1)
        point_group = str(analyzer.get_pointgroup())
        operations = analyzer.get_symmetry_operations()
        centrosymmetric = any(np.allclose(operation.rotation_matrix, -np.eye(3), atol=1e-5) for operation in operations)
        radii = np.asarray([_element_radius(symbol) for symbol in symbols])
        distances = np.linalg.norm(offsets[:, None, :] - offsets[None, :, :], axis=2)
        return cls(
            atoms=atoms,
            symbols=symbols,
            offsets=offsets,
            radii=radii,
            principal_axis=principal_axis,
            linear=linear,
            centrosymmetric=centrosymmetric,
            point_group=point_group,
            point_group_order=max(1, len(operations)),
            flexible=_has_rotatable_bond(symbols, distances),
            longest_extent=float(np.max(distances)),
        )


def _element_radius(symbol: str) -> float:
    from pymatgen.core import Element

    element = Element(symbol)
    radius = element.van_der_waals_radius or element.atomic_radius
    if radius is None:
        raise ValueError(f"no atomic radius is available for {symbol}")
    return float(radius)


def _canonical_vector(vector: np.ndarray) -> np.ndarray:
    vector = np.asarray(vector, dtype=float) / np.linalg.norm(vector)
    for component in vector:
        if abs(component) > 1e-12:
            return vector if component > 0 else -vector
    return vector


def _has_rotatable_bond(symbols: tuple[str, ...], distances: np.ndarray) -> bool:
    from pymatgen.core import Element

    count = len(symbols)
    graph = [set() for _ in range(count)]
    for first in range(count):
        radius_a = float(Element(symbols[first]).atomic_radius or 0.7)
        for second in range(first + 1, count):
            radius_b = float(Element(symbols[second]).atomic_radius or 0.7)
            if distances[first, second] <= 1.2 * (radius_a + radius_b):
                graph[first].add(second)
                graph[second].add(first)
    for first in range(count):
        for second in graph[first]:
            if first >= second or symbols[first] == "H" or symbols[second] == "H":
                continue
            if len(graph[first]) < 2 or len(graph[second]) < 2:
                continue
            visited = {first}
            stack = [node for node in graph[first] if node != second]
            while stack:
                node = stack.pop()
                if node == second:
                    break
                if node not in visited:
                    visited.add(node)
                    stack.extend(graph[node] - visited)
            else:
                return True
    return False


def _fibonacci_directions(count: int, hemisphere: bool) -> np.ndarray:
    golden_angle = pi * (3.0 - sqrt(5.0))
    indices = np.arange(count, dtype=float)
    if hemisphere:
        z = (indices + 0.5) / count
    else:
        z = 1.0 - 2.0 * (indices + 0.5) / count
    radius = np.sqrt(np.maximum(0.0, 1.0 - z * z))
    angle = golden_angle * indices
    return np.column_stack((radius * np.cos(angle), radius * np.sin(angle), z))


def _align_vector(source: np.ndarray, target: np.ndarray) -> np.ndarray:
    source = source / np.linalg.norm(source)
    target = target / np.linalg.norm(target)
    cross = np.cross(source, target)
    sine = np.linalg.norm(cross)
    cosine = float(np.dot(source, target))
    if sine < 1e-12:
        if cosine > 0:
            return np.eye(3)
        helper = np.array([1.0, 0.0, 0.0])
        if abs(source[0]) > 0.8:
            helper = np.array([0.0, 1.0, 0.0])
        axis = np.cross(source, helper)
        axis /= np.linalg.norm(axis)
        return _axis_rotation(axis, pi)
    skew = np.array(
        [
            [0.0, -cross[2], cross[1]],
            [cross[2], 0.0, -cross[0]],
            [-cross[1], cross[0], 0.0],
        ]
    )
    return np.eye(3) + skew + skew @ skew * ((1.0 - cosine) / (sine * sine))


def _axis_rotation(axis: np.ndarray, angle: float) -> np.ndarray:
    axis = np.asarray(axis, dtype=float) / np.linalg.norm(axis)
    x, y, z = axis
    cosine, sine = np.cos(angle), np.sin(angle)
    one = 1.0 - cosine
    return np.array(
        [
            [cosine + x * x * one, x * y * one - z * sine, x * z * one + y * sine],
            [y * x * one + z * sine, cosine + y * y * one, y * z * one - x * sine],
            [z * x * one - y * sine, z * y * one + x * sine, cosine + z * z * one],
        ]
    )


def _orientations(guest: Guest, count: int) -> tuple[list[np.ndarray], float]:
    if count < 1:
        raise ValueError("orientation_count must be positive")
    if guest.linear:
        directions = _fibonacci_directions(count, guest.centrosymmetric)
        matrices = [_align_vector(guest.principal_axis, direction) for direction in directions]
        area = 2.0 * pi if guest.centrosymmetric else 4.0 * pi
        return matrices, degrees(sqrt(area / count))
    indices = np.arange(count, dtype=float)
    phi = (sqrt(5.0) - 1.0) / 2.0
    u = (indices + 0.5) / count
    v = np.mod(indices * phi, 1.0)
    w = np.mod(indices * sqrt(2.0), 1.0)
    quaternions = np.column_stack(
        (
            np.sqrt(1 - u) * np.sin(2 * pi * v),
            np.sqrt(1 - u) * np.cos(2 * pi * v),
            np.sqrt(u) * np.sin(2 * pi * w),
            np.sqrt(u) * np.cos(2 * pi * w),
        )
    )
    matrices = [_quaternion_matrix(quaternion) for quaternion in quaternions]
    angular = degrees((8.0 * pi * pi / (count * guest.point_group_order)) ** (1.0 / 3.0))
    return matrices, angular


def _quaternion_matrix(quaternion: np.ndarray) -> np.ndarray:
    x, y, z, w = quaternion / np.linalg.norm(quaternion)
    return np.array(
        [
            [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
        ],
        dtype=float,
    )


def rotation_from_angles(angles: Any) -> np.ndarray:
    """The rotation matrix of an ``(x, y, z)`` Euler triple, in degrees.

    The convention is extrinsic x-y-z: rotate about the global x axis, then the
    global y axis, then the global z axis, so ``R = Rz @ Ry @ Rx``. It is the
    inverse of :func:`euler_angles`, and the pair is what lets a pose reported
    by a search be typed back in.
    """
    values = [float(value) for value in angles]
    if len(values) != 3:
        raise ValueError("angles must be an (x, y, z) triple in degrees")
    x, y, z = (np.deg2rad(value) for value in values)
    return (
        _axis_rotation(np.array([0.0, 0.0, 1.0]), z)
        @ _axis_rotation(np.array([0.0, 1.0, 0.0]), y)
        @ _axis_rotation(np.array([1.0, 0.0, 0.0]), x)
    )


def euler_angles(rotation: np.ndarray) -> tuple[float, float, float]:
    """The ``(x, y, z)`` Euler triple of a rotation matrix, in degrees.

    Inverse of :func:`rotation_from_angles`. At a gimbal lock, where the y angle
    reaches +-90 degrees and only the sum or difference of the other two is
    determined, the x angle is reported as zero and the z angle carries it.
    """
    matrix = np.asarray(rotation, dtype=float)
    if matrix.shape != (3, 3):
        raise ValueError("rotation must be a 3x3 matrix")
    sine_y = -float(np.clip(matrix[2, 0], -1.0, 1.0))
    # How far the pose is from a gimbal lock is cos(y), and it is read off the
    # two entries the general branch divides, not off sin(y): near the lock
    # those entries are the small quantities, and their ratio stays accurate
    # long after 1 - |sin(y)| has been lost to rounding.
    if float(np.hypot(matrix[2, 1], matrix[2, 2])) > 1e-9:
        x = np.arctan2(matrix[2, 1], matrix[2, 2])
        z = np.arctan2(matrix[1, 0], matrix[0, 0])
    elif sine_y > 0.0:
        x, z = 0.0, np.arctan2(-matrix[0, 1], matrix[0, 2])
    else:
        x, z = 0.0, np.arctan2(-matrix[0, 1], -matrix[0, 2])
    y = np.arcsin(sine_y)
    return tuple(float(np.rad2deg(value)) for value in (x, y, z))
