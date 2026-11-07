import pytest


def test_antialias_is_carried_only_when_off_and_refused_unless_a_bool():
    from cavitas.studio.document import build_scene_document
    from pymatgen.core import Lattice, Structure

    structure = Structure(Lattice.cubic(8.0), ["Na"], [[4, 4, 4]], coords_are_cartesian=True)
    assert "antialias" not in build_scene_document(structure, cavities=[], bonds=[])
    assert build_scene_document(structure, cavities=[], bonds=[], antialias=False)["antialias"] is False
    with pytest.raises(ValueError, match="antialias= is True or False"):
        build_scene_document(structure, cavities=[], bonds=[], antialias="no")


@pytest.mark.heavy
def test_check_capture_times_each_step_and_measures_each_variant_against_the_first(chromium):
    from pymatgen.core import Lattice, Structure

    import cavitas

    structure = Structure(Lattice.cubic(10.0), ["C", "O", "O"], [[5, 5, 5], [6.16, 5, 5], [3.84, 5, 5]],
                          coords_are_cartesian=True)
    rows = cavitas.check_capture(structure, size=(300, 200), scale=1, show_cavities=False,
                                 variants={"reference": {}, "no antialias": {"antialias": False}, "same": {}})
    reference, rough, same = rows
    assert [row["variant"] for row in rows] == ["reference", "no antialias", "same"]
    assert all(row["still_s"] > 0 and row["page_s"] > 0 and row["width"] == 300 for row in rows)
    assert reference["max_difference"] == 0 and same["max_difference"] == 0 and same["antialias"]
    assert not rough["antialias"] and rough["max_difference"] > 0 and 0 < rough["changed_share"] < 0.05


def test_check_capture_refuses_a_variant_a_built_view_cannot_take():
    import cavitas
    from cavitas.studio.capture_check import check_capture

    class Built:
        page_html = None

    with pytest.raises(ValueError, match="cannot take again"):
        check_capture(Built(), variants={"bigger atoms": {"atom_scale": 0.4}})
    with pytest.raises(ValueError, match="names no variant"):
        cavitas.check_capture(Built(), variants={})
