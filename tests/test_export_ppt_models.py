from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest
from pymatgen.core import Lattice, Structure

from cavitas import Cavity
from cavitas.studio.ppt_models import (
    PPT_CAVITY_ALPHA,
    PPT_GUEST_STICK_RADIUS,
    PPT_STICK_RADIUS,
    export_ppt_model,
)

pytestmark = pytest.mark.heavy


def test_ppt_export_uses_subtle_cavities_and_keeps_tags_opaque(monkeypatch, tmp_path) -> None:
    """The slide model is one cell, no lattice edges, faint cavities, tags on.

    This used to be asserted on the arguments handed to `View`, back
    when a renderer had to be started to reach the exporter attached to it. The
    scene is built here now, so the assertions are on the scene itself -- which
    is what those arguments were a way of describing.
    """
    cif_path = tmp_path / "framework.cif"
    Structure(Lattice.cubic(10.0), ["Al"], [[0.0, 0.0, 0.0]]).to(filename=cif_path)
    cavity = Cavity((0.5, 0.5, 0.5), (5.0, 5.0, 5.0), 2.5, 0, "A1")
    captured = {}

    monkeypatch.setattr("cavitas.studio.ppt_models.find_cavities", lambda *_args, **_kwargs: [cavity])

    def fake_primitives(scene, *, labels=False):
        captured["scene"] = scene
        captured["labels"] = labels
        return []

    monkeypatch.setattr("cavitas.studio.ppt_models._scene_primitives", fake_primitives)
    monkeypatch.setattr(
        "cavitas.studio.ppt_models.write_model", lambda path, _primitives: Path(path).resolve()
    )

    output, cavities = export_ppt_model(cif_path, include_cavities=True)

    scene = captured["scene"]
    assert output == cif_path.with_suffix(".glb").resolve()
    assert cavities == (cavity,)
    # One cell at the origin: a slide wants the motif, not the lattice.
    assert [cell.offset for cell in scene.cells] == [(0.0, 0.0, 0.0)]
    assert scene.show_unit_cell is False
    assert scene.complete_bonds_across_faces is False
    assert [marker.alpha for marker in scene.markers] == [PPT_CAVITY_ALPHA] == [0.12]
    # The slide model is the one export that carries the cavity ID tags, and a
    # marker carries its own: the tag is geometry here, not text on a screen.
    assert all(marker.label for marker in scene.markers)
    assert captured["labels"] is True
    # The model is the picture. The exporter's own defaults are a floor for a
    # caller that has not said, and for one release the notebook viewer drew
    # 0.12 and wrote 0.105 by saying nothing; this export says.
    assert scene.style.stick_radius == PPT_STICK_RADIUS == 0.12
    assert scene.style.guest_stick_radius == PPT_GUEST_STICK_RADIUS == 0.22
