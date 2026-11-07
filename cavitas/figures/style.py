"""The canvas, the type, the furniture and the save -- one copy of each.

Every number here is a measurement, not a preference: a journal column is 89 mm, so
the canvas is declared in millimetres and ``tight_layout`` is never called, or the
figure that reaches a page is not the figure that was sized. The type scale, the
spine weights and the one shared legend are one definition each, so a change to any
of them is one edit rather than one edit per plate.

Ported from ``dftpipe/describe/style.py``, where these lengths were measured.

Three rules are load-bearing rather than tidy.

**:func:`log_axis` is the only way an axis becomes logarithmic.** Every measured
quantity these plates draw is a distance in ångströms spanning less than a decade or
a bounded angle, and one of them is signed, so none of them goes on a log axis. The
exception is a *setting* rather than a measurement: a ladder of symmetry tolerances
is geometric and four decades wide. The call that sets the scale is the call that
replaces the tick locator, so an axis that sets one without naming its ticks comes
back carrying labels nobody chose -- separated, a figure eventually does the first
and forgets the second, and a test greps the plot and plate modules to keep them
from doing it.

**A length on paper is millimetres.** matplotlib scales ``wspace`` and the margins
with the figure, so a value that clears a two-panel grid puts a three-panel grid's
tick labels through its neighbour's spine. :func:`gutter` and :func:`margin`
convert, which is why no caller writes a bare fraction.

**A label never shrinks to fit.** Nothing here computes a font size from an
available width. What does not fit takes a leader line and, failing that, is left
off the plate and counted, which puts a floor under every glyph by construction.
"""

from __future__ import annotations

from .presentation import FAINT, INK

MM = 1 / 25.4
#: One journal column.
COLUMN = 89 * MM

TITLE = 8.0
AXIS_LABEL = 7.5
TICK_LABEL = 6.5
LEGEND = 7.0
INSIDE = 6.0
#: The leader-line label, and the rule line under the plate.
SMALL = 5.8
SPINE = 0.6
#: Ring wedge labels: smaller where two rings share a canvas than where one has it.
WEDGE = {1: 7.0, 2: 6.5}

#: Panel heights, in millimetres, of the plates this style is read from.
HEIGHTS = {"ring": 80.0, "ring_alone": 74.0, "bars": 64.0, "share": 62.0,
           "spread": 84.0}

#: What one row of a bar plate needs, and the furniture above and below the rows,
#: both in millimetres. A number that will not fit inside its segment goes on a
#: leader line above its bar, and that leader has to clear the bar of the row above
#: it -- which is a length on paper, so a plate with more rows is drawn taller
#: rather than squeezed into the height three rows were measured at.
ROW_MM = 11.0
ROW_FURNITURE_MM = 30.0
#: The x axis label, the one legend row and the gaps around them, in millimetres.
BOTTOM_MM = 15.4


def rows_height(rows: int) -> float:
    """The canvas height, in millimetres, a bar plate of that many rows is drawn at."""
    return ROW_FURNITURE_MM + ROW_MM * max(rows, 1)


def figure(panels: int, height_mm: float = HEIGHTS["bars"], rows: int = 1,
           width_mm: float = 0.0, **kwargs):
    """A figure of exactly the declared size, with ``Agg`` already chosen.

    ``matplotlib.use`` before ``pyplot`` is imported, because a backend chosen after
    the first import is the backend that was already there. ``width_mm`` defaults to
    one journal column per panel; a plate whose labels reach outside its own cell --
    a ring -- declares a wider canvas rather than letting the labels be clipped.
    """
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    width = (width_mm * MM) if width_mm else (panels * COLUMN)
    return plt.subplots(rows, panels, figsize=(width, height_mm * MM),
                        squeeze=False, **kwargs)


def gutter(fig, millimetres: float, columns: int) -> float:
    """``wspace`` in the only unit a gutter has.

    matplotlib's ``wspace`` is a fraction of the *cell* width, so the same value is a
    different gap in a two-panel grid and a three-panel one.
    """
    cell = fig.get_size_inches()[0] / max(columns, 1)
    return (millimetres * MM) / cell if cell else 0.0


def fraction(fig, millimetres: float, axis: str = "x") -> float:
    """That many millimetres of this canvas, as the fraction ``subplots_adjust`` takes.

    The same reason as :func:`gutter`, for the edges the labels sit in: twenty
    millimetres of room for the group names is 0.23 of an 89 mm canvas and 0.075 of a
    267 mm one, and it is the millimetres that were measured. A plate whose height
    grows with its row count needs the vertical one for the same reason -- the axis
    label and the legend under it are the same size on every canvas.
    """
    span = fig.get_size_inches()[0 if axis == "x" else 1] * 25.4
    return millimetres / span if span else 0.0


def width_mm(ax) -> float:
    """How wide one axes actually is, in millimetres, without rendering anything.

    Needed wherever a label's *position* has to clear its neighbour's glyphs: an axis
    fraction is the wrong unit for that, because the same fraction is four
    millimetres on one canvas and eight on another. Read after the margins are set,
    which is why every plate here calls ``subplots_adjust`` before it draws.
    """
    return ax.get_position().width * ax.figure.get_size_inches()[0] * 25.4


def finish(ax, grid: str = "", spineless: str = "") -> None:
    """Ticks, spines and the one grid: top and right always off.

    ``spineless`` names the edges a panel has no use for -- the left one on a
    horizontal-bar or strip panel, where the category names are the axis and a spine
    beside them is a line through nothing.
    """
    ax.tick_params(labelsize=TICK_LABEL, length=2.5, width=SPINE, colors=INK)
    for edge in ("top", "right"):
        ax.spines[edge].set_visible(False)
    for edge in ("left", "bottom"):
        ax.spines[edge].set_linewidth(SPINE)
        ax.spines[edge].set_color(INK)
    for edge in spineless:
        ax.spines[{"l": "left", "b": "bottom"}[edge]].set_visible(False)
        ax.tick_params(axis={"l": "y", "b": "x"}[edge], length=0)
    if grid:
        ax.grid(axis=grid, color="0.90", linewidth=0.5, zorder=0)
        ax.set_axisbelow(True)


def title(ax, text: str) -> None:
    """Left-aligned, bold, and never set by a plot module.

    A panel's draw function sets no title of its own, which is what lets the same
    function draw a cell of a composite and a standalone plate of the same panel.
    """
    ax.set_title(text, fontsize=TITLE, fontweight="bold", loc="left", pad=4,
                 color=INK)


def guide(ax, at: float, text: str = "") -> None:
    """One vertical reference line, in the faint grey, labelled at the top.

    Furniture and not data: the only line drawn here is a threshold the package
    itself defines -- zero margin is where a pose starts colliding -- so it is a
    statement about the axis rather than a finding in the numbers.
    """
    ax.axvline(at, color=FAINT, linewidth=SPINE, linestyle=(0, (2.4, 1.6)),
               zorder=1)
    if text:
        _low, high = ax.get_ylim()
        ax.text(at, high, f" {text}", ha="left", va="top", fontsize=SMALL,
                color=FAINT)


def log_axis(ax, which: str = "x", ticks=()) -> None:
    """The only place in this package where an axis becomes logarithmic.

    ``ticks`` are the values to label, and naming them is the point: the scale is
    logarithmic because the values are geometric, and the values are a ladder
    somebody chose rather than a continuum, so every one of them is a tick and
    nothing else is. See the module docstring.
    """
    from matplotlib import ticker

    axis = ax.xaxis if which == "x" else ax.yaxis
    (ax.set_xscale if which == "x" else ax.set_yscale)("log")
    if ticks:
        axis.set_major_locator(ticker.FixedLocator(list(ticks)))
        axis.set_minor_locator(ticker.NullLocator())
        axis.set_major_formatter(ticker.FuncFormatter(lambda value, _: f"{value:g}"))


#: Millimetres a legend entry needs beside its text: the swatch or line, and the two
#: gaps around it. Measured off the declared handle lengths and column spacing.
LEGEND_ENTRY_MM = 7.5
#: Millimetres one character occupies at ``LEGEND`` points in this family. Used to
#: decide how many entries fit on a row -- never to choose a size. A legend that runs
#: off an 89 mm plate is the one failure the bottom-legend rule cannot absorb, and
#: the alternative to wrapping it is shrinking it, which nothing here may do.
LEGEND_GLYPH_MM = 1.55
#: Millimetres a second and every further legend row adds under the figure box.
LEGEND_ROW_MM = 4.2


def columns(fig, labels) -> int:
    """How many legend entries fit on one row of this canvas, at least one."""
    if not labels:
        return 1
    each = LEGEND_ENTRY_MM + max(len(str(text)) for text in labels) * LEGEND_GLYPH_MM
    room = fig.get_size_inches()[0] * 25.4 * 0.96
    return max(1, min(len(labels), int(room / each)))


def bottom(fig, base: float, labels) -> float:
    """The ``bottom`` margin, grown by whatever rows the legend wraps onto.

    The base fractions are the measured ones and already hold one legend row. A
    legend that wraps grows upward from under the figure box, so without this the
    second row lands on the tick labels -- which is the one overlap the
    legend-at-the-bottom rule cannot absorb on its own.
    """
    if not labels:
        return base
    rows = -(-len(labels) // columns(fig, labels))
    height = fig.get_size_inches()[1] * 25.4
    return base + max(rows - 1, 0) * LEGEND_ROW_MM / max(height, 1.0)


#: Where the footer sits, as a figure fraction. The rule line is the bottom-most
#: element because it is the plate's caption, so a plate carrying both a legend and a
#: rule lifts the legend over it rather than printing the two on one line.
FOOTER = {"legend": 0.008, "legend_over_rule": 0.058, "rule": 0.006}


def footer(fig, entries, kind, text: str) -> None:
    """The legend and the rule line, placed so neither lands on the other.

    One call, because the two positions are one decision: which of them is present
    moves the other, and a plate module that set them separately would eventually set
    one and forget the other.
    """
    drawer = {"swatches": swatches, "lines": lines, "markers": markers,
              "keyed": keyed}[kind]
    drawer(fig, entries, FOOTER["legend_over_rule"] if text and entries
           else FOOTER["legend"])
    rule(fig, text, FOOTER["rule"])


def swatches(fig, entries, y: float = FOOTER["legend"]) -> None:
    """One shared horizontal legend of filled patches, below the figure box.

    Never inside an axes: an in-axes legend competes with whatever a panel writes in
    its own corners, and the competition is settled differently in every panel.
    """
    import matplotlib.pyplot as plt

    if not entries:
        return
    handles = [plt.Rectangle((0, 0), 1, 1, facecolor=shade, edgecolor="none")
               for _, shade in entries]
    fig.legend(handles, [text for text, _ in entries], fontsize=LEGEND,
               frameon=False, ncol=columns(fig, [text for text, _ in entries]),
               handlelength=1.1, handleheight=1.1, columnspacing=2.2,
               handletextpad=0.5, loc="lower center", bbox_to_anchor=(0.5, y),
               labelcolor=INK)


def lines(fig, entries, y: float = FOOTER["legend"]) -> None:
    """The same legend, for plates where a series is a line rather than a patch."""
    import matplotlib.pyplot as plt

    if not entries:
        return
    handles = [plt.Line2D([], [], color=shade, linewidth=1.4, linestyle=dash)
               for _, shade, dash in entries]
    fig.legend(handles, [text for text, _, _ in entries], fontsize=LEGEND,
               frameon=False, ncol=columns(fig, [text for text, _, _ in entries]),
               handlelength=1.8, columnspacing=2.0, handletextpad=0.6,
               loc="lower center", bbox_to_anchor=(0.5, y), labelcolor=INK)


def markers(fig, entries, y: float = FOOTER["legend"]) -> None:
    """The same legend again, for the open and filled ends of a dumbbell."""
    import matplotlib.pyplot as plt

    if not entries:
        return
    handles = [plt.Line2D([], [], marker="o", linestyle="none", markersize=5.4,
                          color="white" if open_face else INK, markeredgecolor=INK,
                          markeredgewidth=1.1) for _, open_face in entries]
    fig.legend(handles, [text for text, _ in entries], fontsize=LEGEND,
               frameon=False, ncol=columns(fig, [text for text, _ in entries]),
               handlelength=1.1, columnspacing=2.4, handletextpad=0.6,
               loc="lower center", bbox_to_anchor=(0.5, y), labelcolor=INK)


def keyed(fig, entries, y: float = FOOTER["legend"]) -> None:
    """The same legend again, where one plate carries marks of more than one kind.

    ``entries`` are ``(text, kind, colour)`` and ``kind`` is ``line``, ``dashed``,
    ``band`` or ``marker``. A plate whose reader has to be told what a filled area
    means needs a patch and a line in one row, and the alternative -- two legends
    under one figure -- is two things to read where there is one thing to say.
    """
    import matplotlib.pyplot as plt

    if not entries:
        return
    handles = []
    for _text, kind, shade in entries:
        if kind == "band":
            handles.append(plt.Rectangle((0, 0), 1, 1, facecolor=shade,
                                         edgecolor="none"))
        elif kind == "marker":
            handles.append(plt.Line2D([], [], marker="o", linestyle="none",
                                      markersize=5.0, color=shade))
        else:
            handles.append(plt.Line2D(
                [], [], color=shade, linewidth=1.4,
                linestyle=(0, (2.4, 1.6)) if kind == "dashed" else "solid"))
    fig.legend(handles, [text for text, _, _ in entries], fontsize=LEGEND,
               frameon=False, ncol=columns(fig, [text for text, _, _ in entries]),
               handlelength=1.6, handleheight=1.1, columnspacing=2.0,
               handletextpad=0.5, loc="lower center", bbox_to_anchor=(0.5, y),
               labelcolor=INK)


def rule(fig, text: str, y: float = FOOTER["rule"]) -> None:
    """The plate's own caption: what the encoding is, never what the data shows.

    A plate that carries this can be read on its own. It says which shade is which
    group and which rule produced the numbers -- a statement about the drawing, so
    putting it on the page does not make this package write somebody's conclusion.
    """
    if not text:
        return
    fig.text(0.5, y, text, ha="center", va="bottom", fontsize=SMALL, color=FAINT,
             fontstretch="condensed")


class Look:
    """One plate's resolved appearance: the presentation over its own defaults.

    Here rather than in each plate module so that "a key the file does not set keeps
    the built-in value" is one rule with one implementation. A plate declares its
    keys and their defaults; this is the only thing that reads the file.
    """

    def __init__(self, presentation, default: dict):
        self.presentation, self.default = presentation, default

    def title(self, key: str) -> str:
        return self.presentation.title_of(key, self.default["titles"].get(key, ""))

    def unit(self, key: str) -> str:
        return self.presentation.unit_of(key, self.default["units"].get(key, ""))

    def height(self, key: str) -> float:
        return self.presentation.size_of(key, self.default["sizes"][key])

    def points(self, key: str) -> float:
        return self.presentation.points_of(key, self.default["points"][key])

    def label(self, value) -> str:
        return self.presentation.label(value)

    def shades(self, values) -> dict:
        return self.presentation.shades(values)

    def sort(self, values) -> list:
        return self.presentation.sort(values)

    def shows(self, key: str) -> bool:
        return self.presentation.shows(key)

    def encoding(self, counts, drawn=None) -> str:
        """The rule line, or an empty string -- which is the default.

        Off unless a presentation asks for it. The ``*_rule`` strings still go into
        ``describe.json``, where every methodological decision is recorded; what is
        turned off here is only printing one of them in grey under the plate.
        """
        return (self.presentation.encoding(counts, drawn)
                if self.presentation.shows("rule", False) else "")


#: How many times the margins are pulled in. Narrowing the axes moves a ring's
#: labels inward with it, so one pass overshoots slightly and a second settles it.
FIT_PASSES = 3


def fit(fig, pad_mm: float = 1.5, passes: int = FIT_PASSES) -> None:
    """Pull the left and right margins in until every label is inside the canvas.

    Only the margins move. The canvas stays exactly the declared size, nothing is
    shrunk, and nothing is dropped -- which is the whole reason this is measured
    rather than guessed: a ring's wedge labels sit outside its own circle and their
    width is the length of somebody's group name at a size this package fixed, so no
    margin chosen in advance is right for every store.

    Measured with the renderer the save will use anyway, so the answer is the one the
    file gets and not an estimate of it.
    """
    renderer = fig.canvas.get_renderer()
    pad = pad_mm / (fig.get_size_inches()[0] * 25.4)
    for _ in range(passes):
        held = fig.subplotpars
        left, right = held.left, held.right
        over_left = over_right = 0.0
        for ax in fig.axes:
            # Tick labels as well as free text. On a horizontal-bar panel the group
            # names *are* the y ticks, and they are the labels most likely to run off
            # a plate, because their length is the length of somebody's own value.
            for text in list(ax.texts) + list(ax.get_yticklabels()):
                if not text.get_text():
                    continue
                at = text.get_window_extent(renderer).transformed(
                    fig.transFigure.inverted())
                over_left = max(over_left, -at.x0)
                over_right = max(over_right, at.x1 - 1.0)
        if over_left <= 0 and over_right <= 0:
            return
        fig.subplots_adjust(left=min(left + over_left + pad, 0.45),
                            right=max(right - over_right - pad, 0.55))


#: zlib level for the PNG. Levels 1 to 3 encode a 600 dpi plate in about the
#: same time and 3 is the smallest of them; Pillow's default 6 is slower.
PNG_COMPRESS_LEVEL = 3


def save(fig, stem, dpi: int = 600) -> list:
    """``.pdf`` and ``.png`` at the declared size, and the paths written.

    Both, always: the PDF is what a manuscript takes and the PNG is what a reader
    opens, and a plate that exists in only one of them gets compared against the
    wrong thing.
    """
    import matplotlib.pyplot as plt

    written = []
    for suffix in (".pdf", ".png"):
        path = stem.with_suffix(suffix)
        options = {"pil_kwargs": {"compress_level": PNG_COMPRESS_LEVEL}} if suffix == ".png" else {}
        fig.savefig(path, dpi=dpi, facecolor="white", **options)
        written.append(str(path))
    plt.close(fig)
    return written
