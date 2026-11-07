"""The style's own rules: what may not be computed, drawn, or shrunk.

Every test here is a rule from the chart discipline these plates are drawn under,
asserted against the package rather than trusted to a reviewer's memory.
"""

from __future__ import annotations

import ast
from pathlib import Path

import numpy as np
import pytest

from cavitas.figures import PLATES, SCANS, default
from cavitas.figures import presentation as palette
from cavitas.figures import store as reading
from cavitas.figures import style
from cavitas.figures.plots import density

pytest.importorskip("matplotlib")

FIGURES = Path(style.__file__).resolve().parent
MODULES = sorted(FIGURES.rglob("*.py"))


# --- what the code may not do ------------------------------------------------


@pytest.mark.heavy
def test_no_font_size_is_computed_from_an_available_width():
    """A label that shrinks to fit has no floor, and the floor is what makes a
    plate survive being printed. What does not fit moves, or is dropped and
    counted."""
    computed = []
    for path in MODULES:
        for node in ast.walk(ast.parse(path.read_text())):
            if not isinstance(node, ast.Call):
                continue
            for keyword in node.keywords:
                if keyword.arg in ("fontsize", "size") and isinstance(
                        keyword.value, ast.BinOp):
                    computed.append(f"{path.name}:{keyword.value.lineno}")
    assert computed == []


def test_only_the_style_module_makes_an_axis_logarithmic():
    """Setting the scale is the call that replaces the tick locator, so the two
    belong in one place. Every measured quantity here is a distance under one
    decade or a bounded angle; the one geometric axis is a ladder of settings."""
    offenders = [path.name for path in MODULES
                 if path.name != "style.py"
                 and any(name in path.read_text() for name in
                         ("set_xscale", "set_yscale", "semilogx", "semilogy",
                          "loglog", "LogLocator"))]
    assert offenders == []
    # And it names its own ticks in the same breath, or an axis spanning four
    # decades comes back carrying labels nobody chose.
    source = (FIGURES / "style.py").read_text()
    body = source[source.index("def log_axis"):source.index("#: Millimetres a legend")]
    assert "set_major_locator" in body and "set_major_formatter" in body


@pytest.mark.heavy
def test_the_canvas_is_never_resized_to_fit_its_contents():
    """`tight_layout` would mean the figure that reaches a page is not the figure
    that was sized in millimetres. Named in one docstring to say so, and called
    nowhere."""
    called = []
    for path in MODULES:
        for node in ast.walk(ast.parse(path.read_text())):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
                assert node.func.attr != "tight_layout", path.name
            if isinstance(node, ast.Call):
                called += [keyword.arg for keyword in node.keywords
                           if keyword.arg in ("bbox_inches", "constrained_layout",
                                              "layout")]
    assert called == []


@pytest.mark.heavy
def test_no_legend_is_drawn_inside_an_axes():
    """One shared horizontal legend below the figure box: an in-axes legend
    competes with whatever a panel writes in its own corners."""
    for path in MODULES:
        for node in ast.walk(ast.parse(path.read_text())):
            if (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
                    and node.func.attr == "legend"):
                assert not (isinstance(node.func.value, ast.Name)
                            and node.func.value.id == "ax"), path.name


def test_the_package_names_no_project_and_no_machine():
    """A package carrying one user's vocabulary or one machine's paths is that
    user's, on that machine, forever. Even the guest is somebody's: these plates
    draw whatever molecule a store holds and name none."""
    import re

    for path in MODULES:
        text = path.read_text().lower()
        for word in ("alf", "co2", "mof"):
            assert not re.search(rf"\b{word}\b", text), f"{path.name} says {word!r}"
        for fragment in ("/home/", "/users/", "research/"):
            assert fragment not in text, f"{path.name} says {fragment!r}"


def test_a_plate_prints_proper_names_and_never_a_column_key():
    """A figure is read by a person: `closest_contact_framework_element` is a key
    in a table, not a thing anybody says. The CSV and the document keep the key,
    because a script reads those."""
    titles = [text for plate in PLATES + SCANS
              for text in plate.keys(list(reading.GROUPINGS))["titles"].values()]
    titles += [text for text in default(reading.GROUPINGS).units.values()]
    for text in titles:
        for field in reading.GROUPINGS:
            assert field not in text, text
    assert reading.name_of("closest_contact_framework_element") \
        == "the framework element it touches"
    # A column this package did not write is opened out rather than guessed at.
    assert reading.name_of("their_own_column") == "their own column"


# --- the canvas --------------------------------------------------------------


@pytest.mark.heavy
def test_a_figure_is_exactly_the_size_it_declares():
    fig, _axes = style.figure(2, 64.0)
    width, height = (value * 25.4 for value in fig.get_size_inches())
    assert round(width, 6) == round(2 * 89.0, 6)
    assert round(height, 6) == 64.0


@pytest.mark.heavy
def test_a_length_on_paper_is_the_same_length_on_any_canvas():
    """The same gutter and the same margin, in millimetres, whatever the panel
    count: matplotlib's own units are fractions of a cell."""
    for panels in (1, 2, 3):
        fig, _axes = style.figure(panels, 64.0)
        cell = fig.get_size_inches()[0] * 25.4 / panels
        assert round(style.gutter(fig, 17.8, panels) * cell, 6) == 17.8
        width = fig.get_size_inches()[0] * 25.4
        assert round(style.fraction(fig, 19.0) * width, 6) == 19.0


def test_a_bar_plate_with_more_rows_is_drawn_taller_not_squeezed():
    """A number that will not fit inside its segment goes on a leader above its
    bar, and that leader has to clear the bar of the row above it."""
    heights = [style.rows_height(rows) for rows in (3, 8, 12)]
    assert heights == sorted(heights)
    pitch = {rows: (style.rows_height(rows) - style.ROW_FURNITURE_MM) / rows
             for rows in (3, 8, 12)}
    assert len(set(round(value, 6) for value in pitch.values())) == 1


@pytest.mark.heavy
def test_a_wrapping_legend_grows_the_margin_it_needs():
    fig, _axes = style.figure(1, 64.0)
    many = [f"group {index}" for index in range(6)]
    assert style.bottom(fig, 0.24, many) > 0.24
    assert style.bottom(fig, 0.24, many[:1]) == 0.24


# --- the palette -------------------------------------------------------------


def test_lightness_is_the_data():
    """The ladder is assigned by size, darkest to the largest group, so a reader
    can rank the groups off the plate rather than out of a legend."""
    counts = {"small": 10, "big": 1000, "middling": 100}
    shades = palette.Presentation().shades(counts)
    ranked = [shades[name] for name in ("big", "middling")]
    assert ranked == [palette.RAMP[0], palette.RAMP[1]]


def test_the_accent_goes_to_exactly_one_group():
    counts = {"a": 1000, "b": 100, "c": 10}
    shades = palette.Presentation().shades(counts)
    assert list(shades.values()).count(palette.ACCENT) == 1


def test_a_group_that_is_a_rounding_error_does_not_take_the_accent():
    """The accent is the plate's one visual anchor; spent on an invisible wedge
    it points at nothing."""
    counts = {"a": 10000, "b": 1000, "dust": 1}
    chosen = palette.Presentation().accented(counts)
    assert chosen == "b"


def test_one_group_takes_the_darkest_step_and_no_accent():
    shades = palette.Presentation().shades({"only": 500})
    assert shades == {"only": palette.RAMP[0]}


def test_a_named_accent_wins_whatever_its_size():
    counts = {"a": 10000, "b": 1000, "dust": 1}
    said = palette.Presentation(accent="dust")
    assert said.accented(counts) == "dust"
    assert said.shades(counts)["dust"] == palette.ACCENT


def test_the_accent_can_be_turned_off_and_the_plate_is_all_grey():
    counts = {"a": 100, "b": 10}
    shades = palette.Presentation(show={"accent": False}).shades(counts)
    assert palette.ACCENT not in shades.values()


def test_no_data_colour_is_translucent():
    """A pale line that was legible in grey disappears once it is a tint."""
    for colour in (*palette.RAMP, palette.ACCENT, palette.INK, palette.FAINT):
        assert colour.startswith("#") and len(colour) == 7


def test_a_filled_spread_is_a_step_of_the_ladder_and_not_a_tint():
    """The usual way to draw a band is an alpha, and it is not available here."""
    from cavitas.figures.plots import band

    assert all(fill in palette.RAMP for fill in band.FILLS)
    for path in MODULES:
        source = path.read_text()
        assert "alpha=" not in source, path.name


def test_a_value_the_presentation_does_not_name_is_drawn_after_the_ones_it_does():
    said = palette.Presentation(order=("second", "first"))
    assert said.sort({"first", "second", "later"}) == ["second", "first", "later"]


def test_mathtext_survives_the_rule_line():
    r"""`upper()` on `$\mathrm{CO_2}$` renders as the literal command name."""
    said = palette.Presentation(labels={"guest": r"$\mathrm{X_2}$"})
    assert said.caption("guest") == r"$\mathrm{X_2}$"
    assert said.caption("other") == "OTHER"


def test_the_rule_line_names_only_the_groups_a_plate_carries():
    said = palette.Presentation()
    counts = {"a": 100, "b": 50, "c": 10}
    line = said.encoding(counts, {"a", "b"})
    assert "A" in line and "B" in line and "C" not in line


# --- the estimator -----------------------------------------------------------


@pytest.mark.heavy
def test_the_binned_density_is_the_curve_gaussian_kde_draws():
    """Binning and one convolution, rather than the direct sum, because the sum
    costs one kernel evaluation per sample per output point."""
    from scipy.stats import gaussian_kde

    generator = np.random.default_rng(4)
    for values in (generator.normal(0.0, 0.2, 500),
                   np.concatenate([generator.normal(-0.3, 0.1, 8000),
                                   generator.normal(0.4, 0.25, 20000)])):
        cells = density.grid(values, (0.2, 99.8))
        mine = density.estimate(values, cells)
        theirs = gaussian_kde(values)(cells)
        assert np.abs(mine - theirs).max() < 1e-3 * theirs.max()


@pytest.mark.heavy
def test_the_density_integrates_to_one():
    generator = np.random.default_rng(7)
    values = generator.normal(2.0, 0.3, 5000)
    cells = np.linspace(values.min() - 2.0, values.max() + 2.0, 4000)
    assert abs(np.trapezoid(density.estimate(values, cells), cells) - 1.0) < 1e-3


def test_a_series_with_no_spread_is_not_handed_to_the_estimator():
    assert not density.estimable(np.full(50, 2.0))
    assert not density.estimable(np.array([1.0]))
    assert density.estimable(np.array([1.0, 1.5, 2.0]))
