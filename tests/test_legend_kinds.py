import pytest

from cavitas.studio.arrows import LEGEND, arrow_legend


def test_a_legend_lists_the_inked_kinds_unless_kinds_names_them():
    assert arrow_legend(True)["kinds"] == "inked"
    assert arrow_legend({"kinds": ("arrow", "toward", "away")})["kinds"] == list(LEGEND["labels"])


@pytest.mark.parametrize("kinds", ["toward", [], ["arrow", "spin"], 3])
def test_a_bad_kinds_is_refused_by_name(kinds):
    with pytest.raises(ValueError, match="kinds="):
        arrow_legend({"kinds": kinds})


def test_a_legend_may_stand_alone_and_lie_in_a_row():
    legend = arrow_legend({"place": "alone", "layout": "row"})
    assert legend["place"] == "alone" and legend["layout"] == "row"
    assert arrow_legend(True)["layout"] == "column"
    with pytest.raises(ValueError, match="layout="):
        arrow_legend({"layout": "grid"})
