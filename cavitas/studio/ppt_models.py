"""Export CIF structures as uncluttered GLB models for PowerPoint."""

from __future__ import annotations

import argparse
from collections.abc import Iterable, Sequence
from pathlib import Path

from pymatgen.core import Structure

from ..cavity.detection import Cavity, find_cavities
from .document import _scene_bonding, _scene_bonds
from .export import ExportCell, ExportMarker, ExportScene, ExportStyle, _prepared, _scene_primitives
from .legend import cavity_colors
from .model_files import write_model


PPT_CAVITY_ALPHA = 0.12
#: What the retired notebook viewer drew sticks at, kept so a slide exported
#: before this module built its own scene still exports the same model.
PPT_STICK_RADIUS = 0.12
PPT_GUEST_STICK_RADIUS = 0.22
#: The colours are grouped by free radius at the tolerance the viewer used.
PPT_CAVITY_COLOR_TOLERANCE = 0.05


def export_ppt_model(
    cif_path: str | Path,
    *,
    include_cavities: bool = False,
    cavity_guest: str | None = None,
    guest_indices: Iterable[int] = (),
    backend: str = "native",
) -> tuple[Path, tuple[Cavity, ...]]:
    """Write a same-name GLB with one cell, no lattice edges, and optional labelled cavities."""
    cif_path = Path(cif_path).expanduser().resolve()
    structure = Structure.from_file(cif_path)
    guest_indices = tuple(dict.fromkeys(int(index) for index in guest_indices))
    cavities = (
        tuple(
            find_cavities(
                structure,
                guest=cavity_guest,
                top_k=None,
                excluded_indices=guest_indices,
                backend=backend,
            )
        )
        if include_cavities
        else ()
    )
    # The scene this writes is stated here rather than borrowed from a viewer.
    # It used to be built by opening the notebook viewer and reaching for the
    # `save_model` it attached, which meant a renderer was started, and its
    # whole vocabulary of arguments was in the path, to reach one function that
    # never needed a picture on a screen.
    #
    # One cell, no lattice edges, no periodic or boundary copies: a slide wants
    # the motif, not the lattice around it.
    bonding, analysis = _scene_bonding(cavities, None)
    colors, _groups = cavity_colors(
        list(cavities), PPT_CAVITY_COLOR_TOLERANCE, [site.specie.symbol for site in structure]
    )
    scene = ExportScene(
        structure=structure.copy(),
        cells=(ExportCell((0.0, 0.0, 0.0), 1.0),),
        guest_indices=guest_indices,
        markers=tuple(
            ExportMarker(cavity, colors[index], (0.0, 0.0, 0.0), PPT_CAVITY_ALPHA, True)
            for index, cavity in enumerate(cavities)
        ),
        show_unit_cell=False,
        complete_bonds_across_faces=False,
        bonding=bonding,
        bonds=_scene_bonds(analysis, None),
        style=ExportStyle(
            stick_radius=PPT_STICK_RADIUS,
            guest_stick_radius=PPT_GUEST_STICK_RADIUS,
        ),
    )
    output = cif_path.with_suffix(".glb")
    # The one export that asks for the cavity ID tags: a slide is read at a
    # distance from the model, so the ID has to be part of it.
    saved = write_model(_prepared(output, ".glb"), _scene_primitives(scene, labels=True))
    if not isinstance(saved, Path):
        raise RuntimeError("GLB export returned an unexpected multi-file result")
    return saved, cavities


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Export same-name, single-cell GLB models for insertion into PowerPoint.",
    )
    parser.add_argument("cif", nargs="+", type=Path, help="CIF file(s) to export")
    parser.add_argument("--cavities", action="store_true", help="detect and include labelled cavity spheres")
    parser.add_argument("--cavity-guest", help="size cavity detection to a guest such as CO2")
    parser.add_argument(
        "--guest-start",
        type=int,
        help="treat this zero-based site index and every later site as guest atoms",
    )
    parser.add_argument(
        "--backend",
        choices=("auto", "native"),
        default="auto",
        help="which engine finds the Voronoi vertices cavities are drawn from",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    options = _parser().parse_args(argv)
    if options.cavity_guest and not options.cavities:
        raise SystemExit("--cavity-guest requires --cavities")
    for cif_path in options.cif:
        site_count = len(Structure.from_file(cif_path))
        if options.guest_start is not None and not 0 <= options.guest_start <= site_count:
            raise SystemExit(f"--guest-start must be between 0 and {site_count} for {cif_path}")
        guest_indices = range(options.guest_start, site_count) if options.guest_start is not None else ()
        output, cavities = export_ppt_model(
            cif_path,
            include_cavities=options.cavities,
            cavity_guest=options.cavity_guest,
            guest_indices=guest_indices,
            backend=options.backend,
        )
        suffix = f" | cavity IDs: {', '.join(cavity.label for cavity in cavities)}" if cavities else ""
        print(f"{output}{suffix}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
