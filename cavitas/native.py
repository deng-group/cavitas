"""The one place ``cavitas`` reaches its compiled layer, ``cavitas_native`` (``spec/rust/workspace.md``).

Absent, every caller keeps its Python path; a feature that exists only natively asks for it by name through
:func:`required`.
"""

from __future__ import annotations

from typing import Any

try:
    import cavitas_native as native
except ImportError:
    native = None

INSTALL = "pip install 'cavitas[native]'"


def required(feature: str) -> Any:
    """``cavitas_native``, or a refusal naming the feature that needs it and the install command."""
    if native is None:
        raise ImportError(f"{feature} needs cavitas's compiled layer, cavitas_native: {INSTALL}")
    return native


_warned = False


def without_native(sites: int) -> None:
    """Say once, for a scene large enough that it matters, that the compiled layer would build it several times faster.

    A user on the slow path who is never told blames the viewer.
    """
    global _warned
    if native is not None or _warned or sites < 10_000:
        return
    _warned = True
    import warnings

    warnings.warn(f"cavitas_native is not installed, so this {sites:,}-site scene is built in Python, several times "
                  f"slower: {INSTALL}", RuntimeWarning, stacklevel=3)
