"""The corpus as a property map beside a structure view, for somebody else's tool.

A filtered set of five to fifty structures is a conversation, and cavitas's own
viewer carries it: the cavity rendering, the pose controls and the route back to
Python all live there. **Exploring ten thousand structures by their properties
is a different job and it is a scatter plot**, which chemiscope already does
better than this package ever should -- a property map linked to a structure
view, a frame slider, lazy loading to hundreds of thousands of structures, and
a structure panel that is the same 3Dmol.js cavitas draws with.

So this is a one-way door out, not a dependency. It is a pure function
returning the dictionary chemiscope's own ``write_input`` and ``show`` take, and
nothing here imports chemiscope: the user pipes the dictionary in. Chemiscope
has no cell replication, no per-model opacity groups, no crop plane and no
``to_pymatgen``, so it replaces the *corpus browser* and never the viewer.

Cite it as `10.21105/joss.10380`; it is BSD-3.

One shape of theirs is a trap worth naming. A per-atom shape parameter list is
**flat across every atom of every structure**, in structure order, so an
off-by-one silently draws one structure's cavity on another structure's atom.
Every atom of every structure therefore gets an entry here, whether or not it
is a cavity, and the test asserts the total.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Iterable, Mapping

from ..optimade import FRAME_FIELDS, field

#: The frame scalars worth a map axis, and the unit each is measured in.
MAPPED = {
    "margin_min": "angstrom",
    "contact_min": "angstrom",
    "free_radius_max": "angstrom",
    "tilt_tolerance_min": "degree",
    "guest_count": "",
    "cavity_count": "",
    "insertable_all": "",
}

#: The element a cavity is drawn as. Chemiscope draws atoms, so a cavity has to
#: be one; ``X`` is the conventional dummy and no framework uses it.
CAVITY_ELEMENT = "X"


def chemiscope_input(
    entries: Iterable[Mapping[str, Any]],
    *,
    structures: str | Path | None = None,
    name: str = "cavitas guest poses",
    description: str = "",
) -> dict[str, Any]:
    """The export's records as a chemiscope input dictionary.

    ``entries`` are the records ``poses.jsonl`` holds. They name their
    structures by locator rather than carrying them, so ``structures`` says
    where those files are; it defaults to the configured structures directory.

    Each cavity that took a guest becomes a pseudo-atom at the cavity centre
    with a sphere the size of its free radius, so the void is visible as a body
    in the structure panel rather than as a number beside it. The centre is
    recovered from the record: ``translation`` is the guest's centre of mass and
    ``shift`` is how far that sits from the cavity's, so their difference is the
    cavity.
    """
    from ..studio.selection import _resolved

    listed = list(entries)
    if not listed:
        raise ValueError("there is nothing to write: this export produced no records")

    frames = []
    shapes: list[dict[str, Any]] = []
    radii: list[float] = []
    for entry in listed:
        structure = _read(_resolved(entry["id"], structures))
        poses = entry["attributes"].get(field("guest_poses"), ())
        cavities = [_cavity_of(pose) for pose in poses]
        frames.append(_frame(structure, cavities))
        # One entry per atom of this structure, in this structure's order,
        # appended to one flat list shared by every structure. This is the
        # indexing chemiscope reads and the one that goes wrong quietly.
        for _site in structure:
            shapes.append({})
            radii.append(0.0)
        for _centre, radius in cavities:
            shapes.append({"radius": float(radius)})
            radii.append(float(radius))

    return {
        "meta": {"name": name, "description": description or _description(listed)},
        "structures": frames,
        "properties": _properties(listed, radii),
        "shapes": {
            "cavity": {
                "kind": "sphere",
                "parameters": {"global": {"radius": 1.0}, "atom": shapes},
            }
        },
        "settings": {"map": _map_axes(listed)},
    }


def _frame(structure: Any, cavities: list[tuple[tuple[float, float, float], float]]) -> dict[str, Any]:
    """One structure plus its cavities, in the shape chemiscope reads."""
    names = [str(site.specie.symbol) for site in structure] + [CAVITY_ELEMENT] * len(cavities)
    coordinates = [tuple(float(value) for value in site.coords) for site in structure]
    coordinates += [centre for centre, _radius in cavities]
    matrix = [float(value) for row in structure.lattice.matrix for value in row]
    return {
        "size": len(names),
        "names": names,
        "x": [point[0] for point in coordinates],
        "y": [point[1] for point in coordinates],
        "z": [point[2] for point in coordinates],
        "cell": matrix,
    }


def _cavity_of(pose: Mapping[str, Any]) -> tuple[tuple[float, float, float], float]:
    centre = tuple(
        float(pose["translation"][axis]) - float(pose["shift"][axis]) for axis in range(3)
    )
    return centre, float(pose["cavity_free_radius"])


def _properties(entries: list[Mapping[str, Any]], radii: list[float]) -> dict[str, Any]:
    """The frame scalars as map axes, plus the one per-atom quantity there is."""
    properties: dict[str, Any] = {}
    for name, unit in MAPPED.items():
        key = field(name)
        values = [entry["attributes"].get(key) for entry in entries]
        if all(value is None for value in values):
            continue
        properties[name] = {
            "target": "structure",
            "values": values,
            "description": _describes(name),
        } | ({"units": unit} if unit else {})
    properties["cavity_free_radius"] = {
        "target": "atom",
        "values": radii,
        "units": "angstrom",
        "description": "The free radius of a cavity pseudo-atom, and zero for a framework atom.",
    }
    return properties


def _map_axes(entries: list[Mapping[str, Any]]) -> dict[str, Any]:
    """What the map opens on: the two quantities somebody came to compare."""
    axes: dict[str, Any] = {}
    if any(entry["attributes"].get(field("free_radius_max")) is not None for entry in entries):
        axes["x"] = {"property": "free_radius_max"}
    if any(entry["attributes"].get(field("margin_min")) is not None for entry in entries):
        axes["y"] = {"property": "margin_min"}
    return axes


def _describes(name: str) -> str:
    return {
        "margin_min": (
            "The tightest guest in this frame, as separation less the collision diameter of the "
            "limiting pair. Negative means no pose was found that fits."
        ),
        "contact_min": "The closest raw interatomic distance between a guest and the framework.",
        "free_radius_max": "The widest cavity reported in this frame.",
        "tilt_tolerance_min": "How far the tightest guest can be tilted before it collides.",
        "guest_count": "How many guests were placed.",
        "cavity_count": "How many cavities were reported.",
        "insertable_all": "1 when every cavity named took a guest.",
    }.get(name, name)


def _description(entries: list[Mapping[str, Any]]) -> str:
    metadata = entries[0]["attributes"].get("property_metadata", {}).get(field("guest_poses"), {})
    version = metadata.get(field("tool_version"), "")
    backend = metadata.get(field("backend_resolved"), "")
    return (
        f"{len(entries)} structures with rigid guest poses from cavitas {version} "
        f"({backend} backend). Cavities are drawn as {CAVITY_ELEMENT} pseudo-atoms with a sphere "
        "the size of their free radius."
    )


def _read(path: Path) -> Any:
    from pymatgen.core import Structure

    return Structure.from_file(path)


assert set(MAPPED) <= set(FRAME_FIELDS), "a mapped axis must be a frame scalar the export writes"
