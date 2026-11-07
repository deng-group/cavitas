"""The colours a scene names its cavities with, and how they are handed out.

The palette is anchored on the molecule display palette. Each cavity colour
keeps the hue of the Jmol element it is named after and is fitted darker, so a
marker sits in the same colour family as the structure around it while staying
dark enough to carry the white label the scene stamps on it.

The five constants below are the answer ``fit_cavity_palette`` gives. They are
checked in rather than fitted at import because a published palette is the point
-- two figures of related frameworks have to share a legend, and a search rerun
per process would not guarantee that. ``tests/test_viewer_palette.py`` runs the
fit again and asserts the constants still win, so the derivation cannot rot.

What does adapt per structure is the order they are handed out in. See
``palette_for``.
"""

from __future__ import annotations

import itertools
import math
from collections.abc import Iterable, Sequence

from .colorimetry import (
    DEFICIENCIES,
    contrast_ratio,
    delta_e,
    from_oklch,
    lab,
    oklch,
    simulate_deficiency,
)
from ..colors import element_color as element_color_of

__all__ = [
    "CAVITY_ANCHORS",
    "CAVITY_COLORS",
    "border_color",
    "element_color",
    "fit_cavity_palette",
    "palette_for",
    "separation",
]

#: Which Jmol element each cavity hue is anchored on. The five were chosen for
#: being the widest-spread hues in the part of the element table a reader
#: actually meets -- nitrogen blue, chlorine green, sulfur yellow, oxygen red,
#: sodium violet -- so the cavity palette spans the same wheel the molecules do.
CAVITY_ANCHORS: dict[str, tuple[str, str]] = {
    "azure": ("N", "#3050F8"),
    "emerald": ("Cl", "#1FF01F"),
    "ochre": ("S", "#FFFF30"),
    "red": ("O", "#FF0D0D"),
    "plum": ("Na", "#AB5CF2"),
}

#: The colours a scene names its cavities with, in the published order.
#:
#: Five and not more: a sixth hue cannot be added without dropping some pair
#: below the floors below, and a scene with six size groups is better read by
#: its labels than by asking anyone to tell a sixth colour apart. Past five the
#: sequence repeats.
CAVITY_COLORS: tuple[str, ...] = ("#5076b9", "#005816", "#817702", "#a04e4c", "#63387d")

#: White text has to read on every one of them, because the label a marker wears
#: in the scene and the tag it wears in the panel are white on this colour and
#: nothing else. 4.5 is the WCAG threshold for body text.
WHITE_CONTRAST = 4.5

#: A band rather than a point. Even lightness across a set is what collapses red
#: and green for a red-green reader, so the five are allowed to differ in weight
#: inside a range narrow enough that none of them reads as the odd one out.
LIGHTNESS_BAND = (30.0, 54.0)

#: Stated in OKLCh rather than in CIELAB, because that is what makes the five
#: read as one set: CIELAB chroma is not comparable across hues, so holding the
#: five to one CIELAB number leaves the blue shouting and the green washed out.
CHROMA_BAND = (0.105, 0.170)

#: How far a fitted colour may drift from its anchor's hue, in degrees. Six is
#: below the point where an anchor stops being recognisable and is enough to buy
#: a materially better red-green separation than an exact lock allows.
HUE_DRIFT = 6.0

#: The floors the fitted set has to clear, as CIEDE2000 differences. The normal
#: figure is far past the ~5 that counts as a clearly different colour, because
#: these are read across a marker that may be a few pixels wide. The deficient
#: figure is the one that binds, and is what the set is actually fitted for.
NORMAL_FLOOR = 24.0
DEFICIENT_FLOOR = 11.0

_BORDER_SHADE = 0.6


def border_color(color: str) -> str:
    """Return a marker colour darkened into the border tracing its silhouette."""
    channels = color.lstrip("#")
    levels = (int(channels[index : index + 2], 16) for index in (0, 2, 4))
    return "#{:02x}{:02x}{:02x}".format(*(round(level * _BORDER_SHADE) for level in levels))


def element_color(symbol: str) -> str:
    """Return the Jmol colour of one element, the same table the scene draws with.

    "The same table" is now literally true: it is :mod:`cavitas.colors`, which
    the browser's ``lib/colors.ts`` is pinned to. This used to read ASE's own
    transcription, which agreed entry for entry but was nobody's job to keep
    agreeing.
    """
    return element_color_of(symbol)


def separation(colors: Sequence[str]) -> tuple[float, float]:
    """Return the worst pair in a set, under normal vision and under deficiency.

    Two numbers rather than one because they are floors of different kinds: the
    normal figure only has to be cleared, and the deficient figure is what a
    palette is worth improving.
    """
    if len(colors) < 2:
        return (math.inf, math.inf)
    views = [(lab(color), [lab(simulate_deficiency(color, kind)) for kind in DEFICIENCIES]) for color in colors]
    pairs = list(itertools.combinations(views, 2))
    normal = min(delta_e(one[0], other[0]) for one, other in pairs)
    deficient = min(min(delta_e(a, b) for a, b in zip(one[1], other[1])) for one, other in pairs)
    return (normal, deficient)


def palette_for(symbols: Iterable[str] = ()) -> tuple[str, ...]:
    """Return the cavity palette ordered to stay clear of the elements on screen.

    The set is fixed; only the order it is handed out in adapts. A structure full
    of nitrogen would otherwise get its largest cavity family marked in a blue
    the framework is already drawn in, and a marker that reads as an enormous
    atom is the one thing a marker must not do.

    The clearance is measured for a deficient reader as well as a normal one, so
    a colour that separates from the framework only by its redness does not get
    handed out first. With no symbols the published order is returned unchanged.
    """
    present = [element_color(symbol) for symbol in dict.fromkeys(symbols)]
    if not present:
        return CAVITY_COLORS
    views = [(lab(color), [lab(simulate_deficiency(color, kind)) for kind in DEFICIENCIES]) for color in present]

    def clearance(color: str) -> float:
        mine = (lab(color), [lab(simulate_deficiency(color, kind)) for kind in DEFICIENCIES])
        return min(
            min(delta_e(mine[0], other[0]), *(delta_e(a, b) for a, b in zip(mine[1], other[1]))) for other in views
        )

    # Descending clearance. `sorted` is stable, so colours that tie keep the
    # published order and the palette stays predictable.
    return tuple(sorted(CAVITY_COLORS, key=lambda color: -clearance(color)))


# ------------------------------------------------------------------- the fit


def _candidates(hue: float) -> list[str]:
    """Every in-gamut colour near one anchor hue that clears the per-colour floors."""
    found: list[str] = []
    drifts = [math.radians(degrees) for degrees in (-HUE_DRIFT, -HUE_DRIFT / 2, 0.0, HUE_DRIFT / 2, HUE_DRIFT)]
    low_chroma, high_chroma = CHROMA_BAND
    for drift in drifts:
        for step in range(46):
            light = 0.34 + step * 0.006
            for notch in range(46):
                chroma = low_chroma + notch * (high_chroma - low_chroma) / 45
                color = from_oklch(light, chroma, hue + drift)
                if color is None:
                    continue
                if contrast_ratio(color, "#ffffff") < WHITE_CONTRAST:
                    continue
                if not LIGHTNESS_BAND[0] <= lab(color)[0] <= LIGHTNESS_BAND[1]:
                    continue
                # The band is checked on the colour that comes back, not on the
                # coordinate that was asked for. Rounding to eight bits a channel
                # moves the chroma by a thousandth or two, which is enough to
                # land a fitted colour just outside a band the search believed it
                # was inside -- and the band is a claim about the palette, not
                # about the grid it was searched on.
                if not low_chroma <= oklch(color)[1] <= high_chroma:
                    continue
                found.append(color)
    return list(dict.fromkeys(found))


def _merit(colors: Sequence[str]) -> float:
    """One number to maximise: separation, once the set holds together as a set.

    The two floors are penalties that scale with the shortfall, so clearing them
    buys nothing further and the search spends the rest of its effort on the
    hardest pair. The last two terms are what keep the answer a palette: a search
    told only to separate five colours returns a near-black green beside a fully
    saturated blue, which separates perfectly and does not read as one family.
    """
    normal, deficient = separation(colors)
    chromas = [oklch(color)[1] for color in colors]
    lights = [lab(color)[0] for color in colors]
    return (
        deficient
        + 0.25 * normal
        - 12 * max(0.0, NORMAL_FLOOR - normal)
        - 15 * max(0.0, DEFICIENT_FLOOR - deficient)
        - 25 * (max(chromas) - min(chromas))
        - 0.4 * max(0.0, (max(lights) - min(lights)) - 18.0)
    )


def _rolls(seed: int):
    """A seeded linear congruential stream, so a fit is reproducible anywhere."""
    state = seed
    while True:
        state = (1103515245 * state + 12345) % (1 << 31)
        yield state / (1 << 31)


def fit_cavity_palette(seed: int = 7, restarts: int = 24, steps: int = 6000) -> tuple[str, ...]:
    """Fit one colour per anchor hue, and return them in anchor order.

    Annealing with restarts rather than a greedy walk. The objective is a minimum
    over pairs, so moving one colour changes nothing at all whenever some other
    pair is the binding one -- which is most of the search space, and is what
    leaves a greedy walk sitting where it started.

    This is seconds of work and is not called at import or at scene build. It
    exists so ``CAVITY_COLORS`` can be re-derived and checked rather than
    believed.
    """
    pools = [_candidates(oklch(anchor)[2]) for _element, anchor in CAVITY_ANCHORS.values()]
    if not all(pools):
        empty = [name for name, pool in zip(CAVITY_ANCHORS, pools) if not pool]
        raise ValueError(f"no colour clears the floors on the hue of {', '.join(empty)}")

    rolls = _rolls(seed)
    best: list[str] = []
    best_merit = -math.inf
    for _restart in range(restarts):
        chosen = [pool[int(next(rolls) * len(pool))] for pool in pools]
        current = _merit(chosen)
        for step in range(steps):
            heat = 3.0 * (1 - step / steps) ** 2 + 0.02
            index = int(next(rolls) * len(pools))
            standing = chosen[index]
            chosen[index] = pools[index][int(next(rolls) * len(pools[index]))]
            trial = _merit(chosen)
            if trial >= current or next(rolls) < math.exp((trial - current) / heat):
                current = trial
            else:
                chosen[index] = standing
            if current > best_merit:
                best_merit, best = current, list(chosen)
    return tuple(best)
