"""What each frame's calculation said about it: energy, forces, stress.

The page plots these beside the structure, so they are read wherever a run
already left them and never computed here. An ``ase.Atoms`` is asked through
its calculator with ``allow_calculation=False``, so a MACE calculator that has
not been run on these positions answers nothing rather than running. Then the
keys a file reader or a fitting code writes are read: ``info["energy"]``,
``arrays["forces"]``, ``info["stress"]``, a ``virial``, and the ``REF_`` and
``MACE_`` spellings of each. A pymatgen ``Structure`` converted from ASE keeps
the calculator as ``structure.calc`` and the info as ``structure.properties``,
and is read the same way. A pymatgen ``Vasprun`` is read step by step.

Units are the page's: eV, eV/A and GPa. Stress is Voigt ``xx yy zz yz xz xy``
in ASE's sign, where a cell that wants to shrink is under negative stress, so
pressure is ``-trace / 3``. VASP writes the opposite sign in kilobar.

Forces are not shipped. Each frame's are reduced to the largest atomic force
(``fmax``) and the root mean square of the atomic force norms (``frms``).
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, fields, replace
from typing import Any

import numpy as np

GPA_PER_EV_PER_A3 = 160.21766208
GPA_PER_KBAR = 0.1

ENERGY_KEYS = ("energy", "REF_energy", "MACE_energy", "free_energy")
FORCE_KEYS = ("forces", "REF_forces", "MACE_forces")
STRESS_KEYS = ("stress", "REF_stress", "MACE_stress")
VIRIAL_KEYS = ("virial", "REF_virial", "MACE_virial")

VOIGT = ((0, 0), (1, 1), (2, 2), (1, 2), (0, 2), (0, 1))


@dataclass(frozen=True)
class Properties:
    """A sequence's per-frame values, and where each frame stands along x.

    ``energy`` is eV, one per frame. ``forces`` is one ``(sites, 3)`` array per
    frame in eV/A, or already reduced as ``fmax`` and ``frms``. ``stress`` is
    GPa, Voigt or 3x3 per frame. A ``None`` inside any of them is a frame that
    has no value, drawn as a gap.

    ``x`` places each frame on the plot's abscissa, strictly increasing -- a
    band's reaction coordinate, say -- with ``x_label`` naming it. ``slopes``
    is ``dE/dx`` at each frame, the tangent a band's forces give; without it the
    curve between frames is the monotone spline, which never invents a barrier.
    """

    energy: Sequence[float | None] | None = None
    forces: Sequence[Any] | None = None
    fmax: Sequence[float | None] | None = None
    frms: Sequence[float | None] | None = None
    stress: Sequence[Any] | None = None
    x: Sequence[float] | None = None
    x_label: str | None = None
    slopes: Sequence[float | None] | None = None

    @classmethod
    def of(cls, value: Any) -> "Properties | None":
        """``properties=`` as a caller wrote it: a ``Properties``, a dict of its fields, or ``None``."""
        if value is None or isinstance(value, Properties):
            return value
        if isinstance(value, Mapping):
            known = {field.name for field in fields(cls)}
            unknown = sorted(set(value) - known)
            if unknown:
                raise TypeError(
                    f"properties has no field {', '.join(map(repr, unknown))}; "
                    f"it takes {', '.join(sorted(known))}"
                )
            return cls(**value)
        raise TypeError(f"properties must be a cavitas.Properties or a dict of its fields, not {type(value).__name__}")

    def over(self, base: "Properties | None") -> "Properties":
        """These values, with ``base``'s wherever this one gives none."""
        if base is None:
            return self
        return replace(base, **{field.name: getattr(self, field.name) for field in fields(self) if getattr(self, field.name) is not None})

    def document(self, count: int, sites: int) -> dict[str, Any] | None:
        """The scene document's ``properties`` block, or ``None`` with nothing to plot."""
        series: dict[str, Any] = {}
        if self.energy is not None:
            series["energy"] = _numbers(self.energy, count, "energy")
        fmax, frms = self.fmax, self.frms
        if self.forces is not None:
            reduced = [_reduced(frame) for frame in _each(self.forces, count, "forces")]
            fmax = fmax if fmax is not None else [pair and pair[0] for pair in reduced]
            frms = frms if frms is not None else [pair and pair[1] for pair in reduced]
        if fmax is not None:
            series["fmax"] = _numbers(fmax, count, "fmax")
        if frms is not None:
            series["frms"] = _numbers(frms, count, "frms")
        if self.stress is not None:
            voigt = [None if frame is None else _voigt(frame) for frame in _each(self.stress, count, "stress")]
            series["stress"] = [None if row is None else [float(value) for value in row] for row in voigt]
            series["pressure"] = [None if row is None else 0.0 - float(sum(row[:3])) / 3 for row in voigt]
        series = {name: values for name, values in series.items() if any(value is not None for value in values)}
        if not series:
            return None
        block: dict[str, Any] = {"count": count, "sites": int(sites), "series": series}
        if self.x is not None:
            x = _numbers(self.x, count, "x")
            if any(value is None for value in x) or any(b <= a for a, b in zip(x, x[1:])):
                raise ValueError("properties x must be finite and strictly increasing, one per frame")
            block["x"] = x
        if self.x_label:
            block["xLabel"] = str(self.x_label)
        if self.slopes is not None:
            block["slopes"] = _numbers(self.slopes, count, "slopes")
        return block


def scene_properties(given: Any, found: "Properties | None", count: int, sites: int) -> dict[str, Any] | None:
    """The block a scene carries: what the frames said, overridden field by field by ``given``."""
    chosen = Properties.of(given)
    merged = chosen.over(found) if chosen is not None else found
    return merged.document(count, sites) if merged is not None else None


def properties_of_sequence(items: Sequence[Any]) -> Properties | None:
    """Each frame's values, or ``None`` when no frame carries any."""
    frames = [frame_values(item) for item in items]
    energy = [frame[0] for frame in frames]
    forces = [frame[1] for frame in frames]
    stress = [frame[2] for frame in frames]
    if all(value is None for value in (*energy, *stress)) and all(value is None for value in forces):
        return None
    return Properties(
        energy=energy if any(value is not None for value in energy) else None,
        forces=forces if any(value is not None for value in forces) else None,
        stress=stress if any(value is not None for value in stress) else None,
    )


def properties_of_vasprun(run: Any) -> Properties:
    """A pymatgen ``Vasprun``'s ionic steps: ``e_0_energy``, forces, and stress from kilobar."""
    steps = list(run.ionic_steps)
    return Properties(
        energy=[_scalar(step.get("e_0_energy", step.get("e_wo_entrp"))) for step in steps],
        forces=[step.get("forces") for step in steps],
        stress=[None if step.get("stress") is None else -GPA_PER_KBAR * np.asarray(step["stress"], dtype=float) for step in steps],
    )


def frame_values(item: Any) -> tuple[float | None, np.ndarray | None, np.ndarray | None]:
    """One frame's energy (eV), forces (eV/A) and Voigt stress (GPa), each ``None`` when absent."""
    if hasattr(item, "get_positions") and hasattr(item, "arrays"):
        return _values(_calculated(item), item.info, item.arrays, _volume(item))
    if hasattr(item, "lattice") and (hasattr(type(item), "frac_coords") or hasattr(item, "frac_coords")):
        calc = getattr(item, "calc", None)
        results = dict(getattr(calc, "results", None) or {})
        return _values(results, dict(item.properties or {}), dict(item.site_properties), float(item.volume))
    inner = getattr(item, "structure", None)
    return frame_values(inner) if inner is not None else (None, None, None)


def _calculated(atoms: Any) -> dict[str, Any]:
    """What the calculator already holds for these positions, asking it to compute nothing."""
    calc = getattr(atoms, "calc", None)
    if calc is None:
        return {}
    found: dict[str, Any] = {}
    for name in ("energy", "free_energy", "forces", "stress"):
        try:
            value = calc.get_property(name, atoms, allow_calculation=False)
        except Exception:  # noqa: BLE001 - a calculator that does not implement one has none of it
            value = None
        if value is not None:
            found[name] = value
    return found


def _values(results: Mapping[str, Any], info: Mapping[str, Any], arrays: Mapping[str, Any], volume: float | None):
    energy = _first(results, ENERGY_KEYS)
    energy = energy if energy is not None else _first(info, ENERGY_KEYS)
    forces = _first(results, FORCE_KEYS)
    forces = forces if forces is not None else _first(arrays, FORCE_KEYS)
    stress = _first(results, STRESS_KEYS)
    stress = stress if stress is not None else _first(info, STRESS_KEYS)
    if stress is not None:
        stress = GPA_PER_EV_PER_A3 * _voigt(stress)
    else:
        virial = _first(info, VIRIAL_KEYS)
        if virial is not None and volume:
            stress = -GPA_PER_EV_PER_A3 * _voigt(virial) / volume
    return (
        _scalar(energy),
        None if forces is None else np.asarray(forces, dtype=float).reshape(-1, 3),
        stress,
    )


def _first(source: Mapping[str, Any], keys: Sequence[str]) -> Any:
    for key in keys:
        value = source.get(key)
        if value is not None:
            return value
    return None


def _volume(atoms: Any) -> float | None:
    try:
        volume = float(atoms.get_volume())
    except Exception:  # noqa: BLE001 - a molecule in no cell has no volume to divide by
        return None
    return volume if volume > 0 else None


def _scalar(value: Any) -> float | None:
    if value is None:
        return None
    number = float(np.asarray(value, dtype=float).reshape(-1)[0])
    return number if np.isfinite(number) else None


def _voigt(value: Any) -> np.ndarray:
    array = np.asarray(value, dtype=float)
    if array.shape == (6,):
        return array
    if array.shape in {(3, 3), (9,)}:
        matrix = array.reshape(3, 3)
        return np.asarray([matrix[row, column] for row, column in VOIGT])
    raise ValueError(f"a stress is Voigt (6,) or a 3x3 tensor, not shaped {array.shape}")


def _reduced(forces: Any) -> tuple[float, float] | None:
    if forces is None:
        return None
    norms = np.linalg.norm(np.asarray(forces, dtype=float).reshape(-1, 3), axis=1)
    if not len(norms):
        return None
    return float(norms.max()), float(np.sqrt(np.mean(norms**2)))


def _each(values: Sequence[Any], count: int, name: str) -> list[Any]:
    listed = list(values)
    if len(listed) != count:
        raise ValueError(f"properties {name} has {len(listed)} values for {count} frames; give one per frame")
    return listed


def _numbers(values: Sequence[Any], count: int, name: str) -> list[float | None]:
    return [_scalar(value) for value in _each(values, count, name)]
