"""Model files written from the shapes a scene is actually drawn from.

A picture of a structure is spheres and cylinders. Everything that leaves this
module keeps them that way: one high-resolution unit sphere and one
high-resolution unit cylinder are built per material, and every atom, bond,
lattice edge and cavity marker is a node placing that body somewhere. A glTF
reader therefore receives the same round bodies the viewer draws — a sphere
exported as a sphere and a cylinder as a cylinder — rather than one collapsed
soup of triangles, and at a fraction of the size, because a thousand atoms of
one colour share one mesh between them.

Colour and opacity travel with the material: one material per distinct RGBA,
blended when it is translucent and opaque when it is not, so a faded periodic
image arrives faded rather than solid.

Only geometry the scene draws is written. Cavity ID tags are text standing in
front of a marker, not part of the model, and are left out unless a caller that
exists for them asks; see :func:`cavitas.studio.export.ExportScene`.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, Sequence

import numpy as np

#: Model containers this package writes. GLB is first because it is the default:
#: one self-contained binary file that carries meshes, materials and opacity.
MODEL_SUFFIXES = (".glb", ".gltf", ".obj")
DEFAULT_MODEL_SUFFIX = ".glb"

#: How round an instanced body is. An icosphere at three subdivisions is 1280
#: triangles and a cylinder at 48 sections is 192; each is shared by every body
#: that uses it, so the resolution costs a glTF file almost nothing.
SPHERE_SUBDIVISIONS = 3
CYLINDER_SECTIONS = 48

#: How round a baked body is. OBJ writes every body out in full, so the same
#: resolution would multiply the file by four for a smoothness nothing reading
#: an OBJ of a hundred thousand triangles was going to notice.
BAKED_SPHERE_SUBDIVISIONS = 2
BAKED_CYLINDER_SECTIONS = 24

Rgba = tuple[int, int, int, int]


@dataclass(frozen=True)
class Sphere:
    """One drawn sphere: an atom, or a cavity marker."""

    center: tuple[float, float, float]
    radius: float
    color: Rgba


@dataclass(frozen=True)
class Cylinder:
    """One drawn rod: half a bond, a lattice edge, or a label stroke."""

    start: tuple[float, float, float]
    end: tuple[float, float, float]
    radius: float
    color: Rgba


Primitive = Sphere | Cylinder


def sphere_transform(sphere: Sphere) -> np.ndarray:
    """Place the unit sphere where this one is, at the size it is."""
    matrix = np.eye(4)
    matrix[:3, :3] *= float(sphere.radius)
    matrix[:3, 3] = np.asarray(sphere.center, dtype=float)
    return matrix


def cylinder_transform(cylinder: Cylinder) -> np.ndarray | None:
    """Place the unit cylinder along this one, or ``None`` if it has no length."""
    import trimesh

    start = np.asarray(cylinder.start, dtype=float)
    end = np.asarray(cylinder.end, dtype=float)
    vector = end - start
    length = float(np.linalg.norm(vector))
    if length == 0.0:
        return None
    rotation = trimesh.geometry.align_vectors([0.0, 0.0, 1.0], vector)
    scale = np.diag([float(cylinder.radius), float(cylinder.radius), length, 1.0])
    matrix = rotation @ scale
    matrix[:3, 3] = (start + end) / 2.0
    return matrix


def _unit_sphere(subdivisions: int = SPHERE_SUBDIVISIONS) -> Any:
    import trimesh

    return trimesh.creation.icosphere(subdivisions=subdivisions, radius=1.0)


def _unit_cylinder(sections: int = CYLINDER_SECTIONS) -> Any:
    import trimesh

    return trimesh.creation.cylinder(radius=1.0, height=1.0, sections=sections)


def _material(rgba: Rgba, name: str) -> Any:
    """One PBR material carrying a colour and, when it has one, its opacity."""
    from trimesh.visual.material import PBRMaterial

    return PBRMaterial(
        name=name,
        baseColorFactor=np.asarray(rgba, dtype=float) / 255.0,
        metallicFactor=0.0,
        roughnessFactor=0.72,
        doubleSided=False,
        alphaMode="BLEND" if rgba[3] < 255 else "OPAQUE",
    )


def _grouped(primitives: Iterable[Primitive]) -> dict[Rgba, list[Primitive]]:
    """Primitives by colour, in the order the scene first drew each colour."""
    groups: dict[Rgba, list[Primitive]] = {}
    for primitive in primitives:
        groups.setdefault(primitive.color, []).append(primitive)
    return groups


def build_scene(primitives: Sequence[Primitive]) -> Any:
    """A trimesh scene of instanced bodies: one mesh per shape per material.

    Each material contributes at most two meshes — a sphere and a cylinder — and
    every body of that material is a node referring to one of them. The nodes
    are added through the transform graph rather than through ``add_geometry``,
    which would rename and duplicate the mesh for every instance.
    """
    import trimesh

    scene = trimesh.Scene()
    for index, (rgba, group) in enumerate(_grouped(primitives).items()):
        bodies = {
            Sphere: (f"sphere_{index}", _unit_sphere, sphere_transform),
            Cylinder: (f"cylinder_{index}", _unit_cylinder, cylinder_transform),
        }
        placed: set[str] = set()
        for count, primitive in enumerate(group):
            name, build, place = bodies[type(primitive)]
            transform = place(primitive)
            if transform is None:
                continue
            if name not in placed:
                mesh = build()
                mesh.visual = trimesh.visual.TextureVisuals(material=_material(rgba, f"material_{index}"))
                scene.add_geometry(mesh, geom_name=name, node_name=f"{name}_0", transform=transform)
                placed.add(name)
                continue
            scene.graph.update(
                frame_to=f"{name}_{count}",
                frame_from=scene.graph.base_frame,
                matrix=transform,
                geometry=name,
            )
    return scene


def meshes_by_material(primitives: Sequence[Primitive]) -> dict[Rgba, Any]:
    """One baked mesh per colour, for the formats that cannot instance bodies."""
    import trimesh

    baked: dict[Rgba, Any] = {}
    for rgba, group in _grouped(primitives).items():
        meshes = []
        for primitive in group:
            if isinstance(primitive, Sphere):
                mesh, transform = _unit_sphere(BAKED_SPHERE_SUBDIVISIONS), sphere_transform(primitive)
            else:
                transform = cylinder_transform(primitive)
                if transform is None:
                    continue
                mesh = _unit_cylinder(BAKED_CYLINDER_SECTIONS)
            mesh.apply_transform(transform)
            meshes.append(mesh)
        if meshes:
            baked[rgba] = trimesh.util.concatenate(meshes)
    return baked


def write_model(path: Path, primitives: Sequence[Primitive]) -> Path | tuple[Path, ...]:
    """Write one model file, choosing the writer from the path's suffix."""
    suffix = path.suffix.lower()
    if suffix == ".glb":
        return _write_glb(path, primitives)
    if suffix == ".gltf":
        return _write_gltf(path, primitives)
    if suffix == ".obj":
        return _write_obj(path, path.with_suffix(".mtl"), primitives)
    raise ValueError(f"model export format must be one of {', '.join(MODEL_SUFFIXES)}")


def _write_glb(path: Path, primitives: Sequence[Primitive]) -> Path:
    import trimesh

    path.write_bytes(trimesh.exchange.gltf.export_glb(build_scene(primitives)))
    return path


def _write_gltf(path: Path, primitives: Sequence[Primitive]) -> tuple[Path, ...]:
    """Write the JSON glTF and the buffer that belongs to it, beside each other."""
    import trimesh

    files = trimesh.exchange.gltf.export_gltf(build_scene(primitives))
    written = []
    for name, data in files.items():
        # The JSON refers to its buffers by the names the exporter chose, so only
        # the document itself takes the name the caller asked for.
        target = path if name.lower().endswith(".gltf") else path.with_name(name)
        target.write_bytes(data)
        written.append(target)
    return tuple(sorted(written, key=lambda written_path: written_path.suffix != ".gltf"))


def _write_obj(path: Path, material_path: Path, primitives: Sequence[Primitive]) -> tuple[Path, Path]:
    """Write an OBJ and the MTL beside it, one material per colour.

    OBJ has no instancing, so every body is written out where it stands. The
    dissolve value carries opacity, which is the one thing an OBJ viewer can do
    with a translucent cavity marker.
    """
    lines = [f"mtllib {material_path.name}"]
    materials: list[str] = []
    vertex_offset = 1
    for index, (rgba, mesh) in enumerate(meshes_by_material(primitives).items()):
        name = f"material_{index}"
        red, green, blue, alpha = (channel / 255.0 for channel in rgba)
        materials.extend((f"newmtl {name}", f"Kd {red:.6f} {green:.6f} {blue:.6f}", f"d {alpha:.6f}", "illum 2", ""))
        lines.extend((f"o {name}", f"usemtl {name}"))
        lines.extend(f"v {x:.8f} {y:.8f} {z:.8f}" for x, y, z in mesh.vertices)
        lines.extend("f " + " ".join(str(int(vertex) + vertex_offset) for vertex in face) for face in mesh.faces)
        vertex_offset += len(mesh.vertices)
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    material_path.write_text("\n".join(materials), encoding="utf-8")
    return path, material_path
