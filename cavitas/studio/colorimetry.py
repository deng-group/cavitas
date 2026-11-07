"""Colour measurement: what two colours differ by, and who can tell them apart.

Nothing here knows about cavities, elements or scenes. It is the arithmetic a
palette is judged with — a perceptual difference, a contrast ratio, and what a
colour looks like to a reader whose cones do not separate red from green — kept
apart from the palettes that are judged with it so that both stay readable.

The conventions throughout: a colour is a ``#rrggbb`` string, ``levels`` are the
three sRGB channels as floats in 0 to 1, and a Lab triple is CIELAB under D65.
See ``cavitas.studio.palette`` for the one place these are used in anger.
"""

from __future__ import annotations

import math

__all__ = [
    "DEFICIENCIES",
    "contrast_ratio",
    "delta_e",
    "from_oklch",
    "hex_color",
    "lab",
    "levels_of",
    "oklch",
    "relative_luminance",
    "simulate_deficiency",
]

#: The two colour vision deficiencies a palette has to survive. Tritanopia is
#: left out deliberately: it is roughly one person in ten thousand against one
#: man in twelve for the red-green pair, and designing for it pulls a palette
#: towards exactly the red-green axis the common case needs kept clear.
DEFICIENCIES = ("protan", "deutan")

_D65 = (0.95047, 1.0, 1.08883)


# --------------------------------------------------------------------- sRGB


def levels_of(color: str) -> tuple[float, float, float]:
    """Return the three sRGB channels of ``#rrggbb`` as floats in 0 to 1."""
    value = color.lstrip("#")
    if len(value) == 3:
        value = "".join(digit * 2 for digit in value)
    if len(value) != 6:
        raise ValueError(f"not a hex colour: {color!r}")
    return tuple(int(value[index : index + 2], 16) / 255 for index in (0, 2, 4))  # type: ignore[return-value]


def hex_color(levels: tuple[float, float, float]) -> str:
    """Return the ``#rrggbb`` string for three sRGB channels, clipped to gamut."""
    return "#" + "".join(f"{round(min(1.0, max(0.0, channel)) * 255):02x}" for channel in levels)


def _linearise(channel: float) -> float:
    return channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4


def _encode(channel: float) -> float:
    return 12.92 * channel if channel <= 0.0031308 else 1.055 * channel ** (1 / 2.4) - 0.055


def _to_linear(levels: tuple[float, float, float]) -> tuple[float, float, float]:
    return tuple(_linearise(channel) for channel in levels)  # type: ignore[return-value]


def _to_srgb(linear: tuple[float, float, float]) -> tuple[float, float, float]:
    return tuple(_encode(min(1.0, max(0.0, channel))) for channel in linear)  # type: ignore[return-value]


def _times(matrix, vector):
    return tuple(sum(row[axis] * vector[axis] for axis in range(3)) for row in matrix)


# ------------------------------------------------------------------ contrast


def relative_luminance(color: str) -> float:
    """Return the WCAG relative luminance of a colour."""
    red, green, blue = _to_linear(levels_of(color))
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue


def contrast_ratio(one: str, other: str) -> float:
    """Return the WCAG contrast ratio between two colours, from 1 to 21."""
    darker, lighter = sorted((relative_luminance(one), relative_luminance(other)))
    return (lighter + 0.05) / (darker + 0.05)


# --------------------------------------------------------------------- CIELAB


def lab(color: str) -> tuple[float, float, float]:
    """Return the CIELAB coordinates of a colour under D65."""
    red, green, blue = _to_linear(levels_of(color))
    xyz = (
        0.4124564 * red + 0.3575761 * green + 0.1804375 * blue,
        0.2126729 * red + 0.7151522 * green + 0.0721750 * blue,
        0.0193339 * red + 0.1191920 * green + 0.9503041 * blue,
    )

    def transfer(ratio: float) -> float:
        return ratio ** (1 / 3) if ratio > 216 / 24389 else (24389 / 27 * ratio + 16) / 116

    fx, fy, fz = (transfer(value / white) for value, white in zip(xyz, _D65))
    return (116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz))


def delta_e(one: tuple[float, float, float], other: tuple[float, float, float]) -> float:
    """Return the CIEDE2000 difference between two CIELAB colours.

    CIEDE2000 (Luo, Cui & Rigg 2001) rather than the plain Euclidean distance,
    because the thing being measured is whether a reader can tell two markers
    apart. Euclidean CIELAB badly overstates differences among saturated blues,
    which is exactly where a palette anchored on nitrogen sits.
    """
    light_one, a_one, b_one = one
    light_other, a_other, b_other = other
    chroma_one, chroma_other = math.hypot(a_one, b_one), math.hypot(a_other, b_other)
    mean_chroma = (chroma_one + chroma_other) / 2
    seventh = mean_chroma**7
    correction = 0.5 * (1 - math.sqrt(seventh / (seventh + 25**7))) if mean_chroma > 0 else 0.5
    a_one_p, a_other_p = (1 + correction) * a_one, (1 + correction) * a_other
    chroma_one_p, chroma_other_p = math.hypot(a_one_p, b_one), math.hypot(a_other_p, b_other)
    hue_one = math.degrees(math.atan2(b_one, a_one_p)) % 360 if (a_one_p or b_one) else 0.0
    hue_other = math.degrees(math.atan2(b_other, a_other_p)) % 360 if (a_other_p or b_other) else 0.0

    delta_light = light_other - light_one
    delta_chroma = chroma_other_p - chroma_one_p
    if chroma_one_p * chroma_other_p == 0:
        delta_hue = 0.0
    elif abs(hue_other - hue_one) <= 180:
        delta_hue = hue_other - hue_one
    elif hue_other > hue_one:
        delta_hue = hue_other - hue_one - 360
    else:
        delta_hue = hue_other - hue_one + 360
    delta_capital_hue = 2 * math.sqrt(chroma_one_p * chroma_other_p) * math.sin(math.radians(delta_hue) / 2)

    mean_light = (light_one + light_other) / 2
    mean_chroma_p = (chroma_one_p + chroma_other_p) / 2
    if chroma_one_p * chroma_other_p == 0:
        mean_hue = hue_one + hue_other
    elif abs(hue_one - hue_other) <= 180:
        mean_hue = (hue_one + hue_other) / 2
    elif hue_one + hue_other < 360:
        mean_hue = (hue_one + hue_other + 360) / 2
    else:
        mean_hue = (hue_one + hue_other - 360) / 2

    weighting = (
        1
        - 0.17 * math.cos(math.radians(mean_hue - 30))
        + 0.24 * math.cos(math.radians(2 * mean_hue))
        + 0.32 * math.cos(math.radians(3 * mean_hue + 6))
        - 0.20 * math.cos(math.radians(4 * mean_hue - 63))
    )
    mean_seventh = mean_chroma_p**7
    rolloff = 2 * math.sqrt(mean_seventh / (mean_seventh + 25**7)) if mean_chroma_p > 0 else 0.0
    turn = 30 * math.exp(-(((mean_hue - 275) / 25) ** 2))
    scale_light = 1 + 0.015 * (mean_light - 50) ** 2 / math.sqrt(20 + (mean_light - 50) ** 2)
    scale_chroma = 1 + 0.045 * mean_chroma_p
    scale_hue = 1 + 0.015 * mean_chroma_p * weighting
    rotation = -math.sin(math.radians(2 * turn)) * rolloff

    return math.sqrt(
        (delta_light / scale_light) ** 2
        + (delta_chroma / scale_chroma) ** 2
        + (delta_capital_hue / scale_hue) ** 2
        + rotation * (delta_chroma / scale_chroma) * (delta_capital_hue / scale_hue)
    )


# ---------------------------------------------------------------------- OKLab

# OKLab (Ottosson 2020) is used for one job only: holding a hue steady while a
# colour's lightness and chroma are searched. CIELAB is unusable for that -- its
# hue lines bend badly through the blues, so a "constant hue" sweep there walks a
# dark navy into purple, and a palette anchored on element colours would stop
# being anchored on them.

_LINEAR_TO_LMS = (
    (0.4122214708, 0.5363325363, 0.0514459929),
    (0.2119034982, 0.6806995451, 0.1073969566),
    (0.0883024619, 0.2817188376, 0.6299787005),
)
_LMS_TO_OKLAB = (
    (0.2104542553, 0.7936177850, -0.0040720468),
    (1.9779984951, -2.4285922050, 0.4505937099),
    (0.0259040371, 0.7827717662, -0.8086757660),
)
_OKLAB_TO_LMS = (
    (1.0, 0.3963377774, 0.2158037573),
    (1.0, -0.1055613458, -0.0638541728),
    (1.0, -0.0894841775, -1.2914855480),
)
_LMS_TO_LINEAR = (
    (4.0767416621, -3.3077115913, 0.2309699292),
    (-1.2684380046, 2.6097574011, -0.3413193965),
    (-0.0041960863, -0.7034186147, 1.7076147010),
)


def oklch(color: str) -> tuple[float, float, float]:
    """Return a colour as OKLCh: lightness, chroma, and hue in radians."""
    cone = _times(_LINEAR_TO_LMS, _to_linear(levels_of(color)))
    rooted = tuple(math.copysign(abs(value) ** (1 / 3), value) for value in cone)
    light, green_red, blue_yellow = _times(_LMS_TO_OKLAB, rooted)
    return (light, math.hypot(green_red, blue_yellow), math.atan2(blue_yellow, green_red))


def from_oklch(light: float, chroma: float, hue: float) -> str | None:
    """Return the colour at one OKLCh coordinate, or None if it leaves sRGB.

    Out of gamut is reported rather than clipped. Clipping silently moves a
    colour off the hue it was asked for, which would let a search believe it had
    found a saturated blue when what it would get is a clipped one.
    """
    rooted = _times(_OKLAB_TO_LMS, (light, chroma * math.cos(hue), chroma * math.sin(hue)))
    linear = _times(_LMS_TO_LINEAR, tuple(value**3 for value in rooted))
    if any(channel < -1e-4 or channel > 1 + 1e-4 for channel in linear):
        return None
    return hex_color(_to_srgb(linear))


# ------------------------------------------------------- colour vision deficiency

# Vienot, Brettel and Mollon (1999), "Digital video colourmaps for checking the
# legibility of displays by dichromats", Color Research and Application 24(4),
# pp. 243-252. The published sRGB-to-LMS matrix and its inverse, and the two
# projections that collapse a dichromat's cone responses onto the plane they can
# actually distinguish colours within.

_RGB_TO_CONE = (
    (17.8824, 43.5161, 4.11935),
    (3.45565, 27.1554, 3.86714),
    (0.0299566, 0.184309, 1.46709),
)
_CONE_TO_RGB = (
    (0.080944, -0.130504, 0.116721),
    (-0.010248, 0.054019, -0.113614),
    (-0.000365, -0.004125, 0.693513),
)
_PROJECTION = {
    "protan": ((0.0, 2.02344, -2.52581), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)),
    "deutan": ((1.0, 0.0, 0.0), (0.494207, 0.0, 1.24827), (0.0, 0.0, 1.0)),
}


def simulate_deficiency(color: str, kind: str) -> str:
    """Return what ``color`` looks like to a protanope or a deuteranope.

    The result is a colour a normally sighted reader sees as the dichromat sees
    the original, which is what makes two of them comparable with ``delta_e``.
    """
    if kind not in _PROJECTION:
        raise ValueError(f"unknown deficiency: {kind!r}")
    cone = _times(_RGB_TO_CONE, _to_linear(levels_of(color)))
    return hex_color(_to_srgb(_times(_CONE_TO_RGB, _times(_PROJECTION[kind], cone))))
