"""A cavity's ID tag carried into a model as geometry: each character drawn as strokes of thin cylinders."""

from __future__ import annotations

import numpy as np

from .model_files import Primitive
from .export_primitives import _cylinder


_DIGIT_SEGMENTS = {
    "0": "abcedf",
    "1": "bc",
    "2": "abged",
    "3": "abgcd",
    "4": "fgbc",
    "5": "afgcd",
    "6": "afgecd",
    "7": "abc",
    "8": "abcdefg",
    "9": "abfgcd",
}
_SEVEN_SEGMENT_STROKES = {
    "a": ((0.0, 1.0), (0.58, 1.0)),
    "b": ((0.58, 1.0), (0.58, 0.52)),
    "c": ((0.58, 0.48), (0.58, 0.0)),
    "d": ((0.0, 0.0), (0.58, 0.0)),
    "e": ((0.0, 0.0), (0.0, 0.48)),
    "f": ((0.0, 0.52), (0.0, 1.0)),
    "g": ((0.0, 0.5), (0.58, 0.5)),
}
_LETTER_STROKES = {
    "A": (
        ((0.0, 0.0), (0.29, 1.0)),
        ((0.29, 1.0), (0.58, 0.0)),
        ((0.13, 0.45), (0.45, 0.45)),
    ),
    "B": (
        ((0.0, 0.0), (0.0, 1.0)),
        ((0.0, 1.0), (0.42, 1.0)),
        ((0.42, 1.0), (0.58, 0.86)),
        ((0.58, 0.86), (0.58, 0.64)),
        ((0.58, 0.64), (0.42, 0.5)),
        ((0.0, 0.5), (0.42, 0.5)),
        ((0.42, 0.5), (0.58, 0.36)),
        ((0.58, 0.36), (0.58, 0.14)),
        ((0.58, 0.14), (0.42, 0.0)),
        ((0.42, 0.0), (0.0, 0.0)),
    ),
}


def _glyph_strokes(character: str) -> tuple[tuple[tuple[float, float], tuple[float, float]], ...]:
    if character in _LETTER_STROKES:
        return _LETTER_STROKES[character]
    return tuple(_SEVEN_SEGMENT_STROKES[name] for name in _DIGIT_SEGMENTS.get(character, ""))


def _label_primitives(
    text: str,
    center: np.ndarray,
    radius: float,
    color: tuple[int, int, int, int],
) -> list[Primitive]:
    """The strokes of a compact solid label on the front of a cavity sphere."""
    text = text.upper()
    height = min(1.5, max(0.8, 0.58 * radius))
    advance = 0.76 * height
    width = 0.58 * height + max(0, len(text) - 1) * advance
    stroke_radius = 0.055 * height
    origin_x = float(center[0]) - width / 2.0
    origin_y = float(center[1]) - height / 2.0
    front_z = float(center[2]) + radius + 1.5 * stroke_radius
    strokes: list[Primitive] = []
    for character_index, character in enumerate(text):
        glyph_x = origin_x + character_index * advance
        for start, end in _glyph_strokes(character):
            start_3d = (glyph_x + start[0] * height, origin_y + start[1] * height, front_z)
            end_3d = (glyph_x + end[0] * height, origin_y + end[1] * height, front_z)
            strokes.append(_cylinder(start_3d, end_3d, stroke_radius, color))
    return strokes
