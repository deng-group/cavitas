"""The viewer API is intentionally a clean break at the ``View`` boundary."""

from __future__ import annotations

import cavitas
from cavitas.studio import web


def test_the_retired_viewer_names_are_not_importable() -> None:
    retired = (
        "WebViewer",
        "view_web",
        "show_web",
        "view_structure",
        "show_structure",
        "view_insertion",
        "show_insertion",
    )
    assert all(not hasattr(web, name) for name in retired)
    assert all(not hasattr(cavitas, name) for name in retired)


def test_the_public_surface_has_one_view_type_and_one_show_function() -> None:
    assert cavitas.View is web.View
    assert callable(cavitas.show)
    assert not hasattr(cavitas, "Shown")
