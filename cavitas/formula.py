"""Small chemical formula operations shared across Cavitas."""

from __future__ import annotations

from collections.abc import Iterable


def hill_formula(symbols: Iterable[str]) -> str:
    """Return element counts in Hill order."""
    counts: dict[str, int] = {}
    for symbol in symbols:
        counts[symbol] = counts.get(symbol, 0) + 1
    leading = [element for element in ("C", "H") if element in counts] if "C" in counts else []
    order = leading + sorted(set(counts) - set(leading))
    return "".join(
        element + (str(counts[element]) if counts[element] > 1 else "")
        for element in order
    )
