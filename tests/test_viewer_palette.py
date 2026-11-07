"""The cavity palette: that it is anchored where it claims, and still the best fit."""

from __future__ import annotations

import itertools
import math

import pytest

from cavitas.studio.colorimetry import (
    DEFICIENCIES,
    contrast_ratio,
    delta_e,
    from_oklch,
    hex_color,
    lab,
    levels_of,
    oklch,
    relative_luminance,
    simulate_deficiency,
)
from cavitas.studio.palette import (
    CAVITY_ANCHORS,
    CAVITY_COLORS,
    CHROMA_BAND,
    DEFICIENT_FLOOR,
    HUE_DRIFT,
    LIGHTNESS_BAND,
    NORMAL_FLOOR,
    WHITE_CONTRAST,
    border_color,
    element_color,
    fit_cavity_palette,
    palette_for,
    separation,
)

WHITE = "#ffffff"
#: The ink the scene and the panel put on a marker when white will not read.
DARK_INK = "#20242a"


# ------------------------------------------------------------- colorimetry


def test_a_colour_survives_a_round_trip_through_hex():
    assert hex_color(levels_of("#4c74bb")) == "#4c74bb"
    assert levels_of("#fff") == levels_of("#ffffff")


def test_luminance_and_contrast_agree_with_the_published_anchors():
    assert relative_luminance("#000000") == pytest.approx(0.0)
    assert relative_luminance(WHITE) == pytest.approx(1.0)
    # The WCAG extremes: black on white is the 21:1 the standard is scaled to.
    assert contrast_ratio("#000000", WHITE) == pytest.approx(21.0, abs=0.01)
    assert contrast_ratio("#777777", "#777777") == pytest.approx(1.0)


def test_lab_places_the_greys_where_cielab_says_they_are():
    lightness, green_red, blue_yellow = lab(WHITE)
    assert lightness == pytest.approx(100.0, abs=0.01)
    assert (green_red, blue_yellow) == pytest.approx((0.0, 0.0), abs=0.01)
    assert lab("#000000")[0] == pytest.approx(0.0, abs=0.01)


def test_delta_e_is_zero_for_a_colour_against_itself():
    for color in CAVITY_COLORS:
        assert delta_e(lab(color), lab(color)) == pytest.approx(0.0)


def test_oklch_round_trips_through_its_own_coordinates():
    for color in CAVITY_COLORS:
        lightness, chroma, hue = oklch(color)
        assert from_oklch(lightness, chroma, hue) == color


def test_out_of_gamut_is_reported_rather_than_clipped():
    """A clipped colour is off the hue it was asked for, which would fool the fit."""
    assert from_oklch(0.5, 0.6, 0.0) is None


def test_a_deficient_reader_loses_the_red_green_axis_and_keeps_the_blues():
    """Red and green collapse towards each other; blue and yellow do not."""
    red, green = simulate_deficiency("#ff0000", "deutan"), simulate_deficiency("#00ff00", "deutan")
    assert delta_e(lab(red), lab(green)) < delta_e(lab("#ff0000"), lab("#00ff00")) / 2
    blue, yellow = simulate_deficiency("#0000ff", "deutan"), simulate_deficiency("#ffff00", "deutan")
    assert delta_e(lab(blue), lab(yellow)) > 50


# ----------------------------------------------------------------- anchoring


def test_the_palette_has_one_colour_for_each_anchor():
    assert len(CAVITY_COLORS) == len(CAVITY_ANCHORS)
    assert len(set(CAVITY_COLORS)) == len(CAVITY_COLORS)


def test_every_colour_keeps_the_hue_of_the_element_it_is_named_after():
    """This is the whole claim: the cavity palette is the molecule palette, darker."""
    for color, (element, anchor) in zip(CAVITY_COLORS, CAVITY_ANCHORS.values()):
        drift = math.degrees(oklch(color)[2] - oklch(anchor)[2])
        drift = (drift + 180) % 360 - 180
        assert abs(drift) <= HUE_DRIFT + 0.5, f"{color} has left the hue of {element}"


def test_every_colour_is_quieter_than_the_anchor_it_came_from():
    """Tuned, not copied.

    Not "darker": Jmol publishes at full saturation, and a fully saturated blue
    is already darker than the fitted one -- ``#3050F8`` carries less luminance
    than the azure drawn from it. What every one of them does lose is chroma,
    which is what stops a wall of markers glaring and is what "tuned" means here.
    """
    for color, (element, anchor) in zip(CAVITY_COLORS, CAVITY_ANCHORS.values()):
        assert oklch(color)[1] < oklch(anchor)[1], f"{color} is no quieter than {element}"


# ------------------------------------------------------------- the floors


def test_white_reads_on_every_colour():
    """A marker's badge in the scene and its tag in the panel are white on this."""
    for color in CAVITY_COLORS:
        assert contrast_ratio(color, WHITE) >= WHITE_CONTRAST, color
        # And white is what the readable-ink rule actually picks, not merely
        # what passes: the scene chooses whichever of white or near-black wins.
        assert contrast_ratio(color, WHITE) >= contrast_ratio(color, DARK_INK), color


def test_the_set_stays_inside_its_lightness_and_chroma_bands():
    for color in CAVITY_COLORS:
        assert LIGHTNESS_BAND[0] <= lab(color)[0] <= LIGHTNESS_BAND[1], color
        assert CHROMA_BAND[0] <= oklch(color)[1] <= CHROMA_BAND[1], color


def test_every_pair_separates_for_a_normal_and_for_a_deficient_reader():
    normal, deficient = separation(CAVITY_COLORS)
    assert normal >= NORMAL_FLOOR
    assert deficient >= DEFICIENT_FLOOR


def test_the_palette_beats_the_hand_placed_set_it_replaced():
    """Anchoring onto the Jmol hues was not worth doing if it cost separation."""
    _normal, before = separation(("#1a63c6", "#018455", "#906600", "#8c2d2b", "#732f87"))
    _normal_now, after = separation(CAVITY_COLORS)
    assert after > before


def test_the_set_still_separates_once_the_palette_filter_has_halved_it():
    """The Colour slider reaches the markers now, so it must not collapse them."""

    def muted(color: str, strength: float) -> str:
        levels = levels_of(color)
        grey = 0.2126 * levels[0] + 0.7152 * levels[1] + 0.0722 * levels[2]
        return hex_color(tuple(grey + strength * (level - grey) for level in levels))

    half = [muted(color, 0.5) for color in CAVITY_COLORS]
    worst = min(delta_e(lab(one), lab(other)) for one, other in itertools.combinations(half, 2))
    assert worst > 10
    for color in half:
        assert contrast_ratio(color, WHITE) >= contrast_ratio(color, DARK_INK), color


# -------------------------------------------------------------- the fit itself


@pytest.mark.slow
def test_the_checked_in_palette_is_what_the_fit_returns():
    """The derivation cannot rot: rerun it and the constants have to still win.

    Slow -- it is an annealing search over a few thousand candidate colours per
    hue. It is the one test that keeps ``CAVITY_COLORS`` a derived answer rather
    than five numbers somebody typed.
    """
    assert fit_cavity_palette() == CAVITY_COLORS


# --------------------------------------------------------------- handing out


def test_border_color_darkens_without_moving_the_hue():
    for color in CAVITY_COLORS:
        edge = border_color(color)
        assert relative_luminance(edge) < relative_luminance(color)
        drift = math.degrees(oklch(edge)[2] - oklch(color)[2])
        assert abs((drift + 180) % 360 - 180) < 4


def test_element_color_reads_the_same_table_the_scene_draws_with():
    assert element_color("O").lower() == "#ff0d0d"
    assert element_color("N").lower() == "#3050f8"
    # An element nothing has heard of does not raise; it just has no claim. It
    # used to come back white here and grey in the browser, which is the kind of
    # disagreement that had two transcriptions of one palette in the first
    # place. Grey is the one kept: white is invisible on the default background,
    # so it hid the very atom that most needed looking at.
    assert element_color("Xx") == "#909090"


def test_a_structure_of_no_named_elements_keeps_the_published_order():
    assert palette_for() == CAVITY_COLORS
    assert palette_for([]) == CAVITY_COLORS


def test_the_order_is_a_permutation_of_the_published_set():
    """Only the order adapts. A figure's legend still names the same five colours."""
    assert sorted(palette_for(["Zn", "O", "C", "H"])) == sorted(CAVITY_COLORS)


def test_a_nitrogen_framework_does_not_get_its_first_cavity_marked_in_blue():
    """The point of the ordering: a marker must not read as an enormous atom."""
    azure = CAVITY_COLORS[0]
    assert palette_for(["N", "C", "H"])[0] != azure


def test_the_first_colour_handed_out_is_the_one_furthest_from_the_framework():
    for symbols in (["N", "C", "H"], ["O", "Si"], ["Fe", "S"], ["Na", "Cl"]):
        ordered = palette_for(symbols)
        present = [element_color(symbol) for symbol in symbols]

        def clearance(color: str, present: list[str] = present) -> float:
            views = [(lab(other), [lab(simulate_deficiency(other, k)) for k in DEFICIENCIES]) for other in present]
            mine = (lab(color), [lab(simulate_deficiency(color, k)) for k in DEFICIENCIES])
            return min(
                min(delta_e(mine[0], other[0]), *(delta_e(a, b) for a, b in zip(mine[1], other[1])))
                for other in views
            )

        gaps = [clearance(color) for color in ordered]
        assert gaps == sorted(gaps, reverse=True), symbols


def test_the_ordering_is_deterministic_for_the_same_elements():
    assert palette_for(["Zn", "O", "C"]) == palette_for(["Zn", "O", "C"])
    # And it reads a set, so naming an element twice changes nothing.
    assert palette_for(["Zn", "O", "C"]) == palette_for(["Zn", "O", "O", "C", "Zn"])
