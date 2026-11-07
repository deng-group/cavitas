"""Validate a browser's explicit periodic display geometry for model export."""

import math

from .model_files import Cylinder, Sphere


def display_primitives(rows):
    if not isinstance(rows, list) or len(rows) > 1_000_000:
        raise ValueError("display primitives must be a bounded list")

    def point(value):
        if not isinstance(value, (list, tuple)) or len(value) != 3:
            raise ValueError("a display position needs three coordinates")
        result = tuple(float(x) for x in value)
        if not all(math.isfinite(x) for x in result):
            raise ValueError("display coordinates must be finite")
        return result

    result = []
    for row in rows:
        radius, alpha = float(row["radius"]), float(row["alpha"])
        if not math.isfinite(radius) or radius < 0 or not 0 <= alpha <= 1:
            raise ValueError("invalid display radius or opacity")
        color = int(row["color"])
        if not 0 <= color <= 0xFFFFFF:
            raise ValueError("invalid display colour")
        rgba = (color >> 16, (color >> 8) & 255, color & 255, round(alpha * 255))
        start = point(row["start"])
        result.append(Cylinder(start, point(row["end"]), radius, rgba) if "end" in row
                      else Sphere(start, radius, rgba))
    return result
