"""One setting, known by every layer that has to know it.

A panel setting is not one thing in one file. It is a field in the browser's
``Settings`` type, a number in its defaults, a control somewhere on a tab, a key
in the record the viewer remembers itself by, a keyword ``View`` accepts so
the view can be written down as Python, and — for the four that decide how large
an atom is drawn — a number the model exporter has to draw at too. A setting
that is in five of those and not the sixth is not broken anywhere: it simply
stops being the same setting somewhere along the way, and what the user sees is
a slider that moves and a scene, a file or a rerun that does not follow.

That is the defect this file was written for. The classic viewer drew sticks at
0.12 and wrote 0.105 into every model saved from it, because it attached its
scene to the exporter with no style at all and the exporter's floor was a third
number belonging to neither renderer. Every existing test passed: each layer was
self-consistent, and nothing anywhere compared them. The sizes have since been
named where they are drawn — so what is checked here is never one setting. It is
the rule that the layers agree, over whatever the settings happen to be today,
so the next one added is covered by a test written before it existed.

**The browser's sources are read as text, deliberately.** There is no Node here
and the bundle in the wheel is minified, so the honest thing to read is
``web/src``, which is the source both the bundle and these assertions are about.
The parsing is shallow — top-level keys and scalar values — because everything
asserted is a top-level key or a scalar value, and a parser that understood more
would be a second TypeScript compiler to keep working.

Run it on its own with::

    pytest tests/test_viewer_settings_sync.py
"""

from __future__ import annotations

import ast
import json
from pathlib import Path
import re
from typing import Any

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas
import cavitas.studio.web
from cavitas.studio.export import ExportStyle
from cavitas.studio.panel_export import _style as panel_export_style
from cavitas.studio.web import STYLE_ARGUMENTS, View

WEB = Path(cavitas.__file__).parents[1] / "web"

#: Settings the panel deliberately never writes into a Python snippet: two are
#: the panel's own geometry and the third is a live animation nobody wants
#: pinned into a figure script. Asserted against the browser's own list rather
#: than trusted; see :func:`test_the_panel_and_python_agree_on_what_is_not_written`.
NOT_WRITTEN = frozenset({"panelOpen", "panelWidth", "spin"})

#: The settings that decide how large an atom and a stick are drawn, and the
#: field of :class:`cavitas.studio.export.ExportStyle` each one has to reach for
#: an exported model to be the picture it came from.
DRAWN_SIZES = {
    "atomScale": "atom_scale",
    "guestAtomScale": "guest_atom_scale",
    "stickRadius": "stick_radius",
    "guestStickRadius": "guest_stick_radius",
}

#: The two that name a table rather than a size, and the one place a fallback is
#: deliberately not the panel's default. The tables were *added* to the request:
#: a drawing built before them was drawn at van der Waals, because that was the
#: only table there was, so its silence dates it, and reading that silence as
#: covalent would shrink an export nobody touched. The sizes have been in every
#: request since the first, so their silence dates nothing and they follow the
#: panel. That is the whole of the difference, and it is why this list is two.
CHOSEN_TABLES = {"atomRadii": "atom_radii", "guestAtomRadii": "guest_atom_radii"}


# ------------------------------------------------- reading the schema ----
#
# This section used to be two regular-expression parsers over TypeScript: one
# reading `DEFAULT_SETTINGS` out of `defaults.ts`, one reading the fields of the
# `Settings` interface out of `types.ts`. Both are gone. `settings/schema.ts` is
# the registry now, the build writes it out as JSON beside the bundle, and this
# reads that -- so the thing Python checks against is the thing the browser is
# actually built from, rather than a second reading of the same file that could
# quietly match nothing.


def _source(*parts: str) -> str:
    path = WEB.joinpath(*parts)
    if not path.exists():
        pytest.skip(f"{path} is not in this checkout, so there is nothing to compare against")
    return path.read_text(encoding="utf-8")


def _object_body(text: str, name: str) -> str:
    """The text inside the braces of one top-level object literal."""
    body = text.split(name, 1)[1].split("{", 1)[1]
    depth, kept = 0, []
    for line in body.splitlines(keepends=True):
        kept.append(line)
        depth += line.count("{") + line.count("[") - line.count("}") - line.count("]")
        if depth < 0:
            break
    return "".join(kept)


def _top_level_entries(body: str) -> dict[str, str]:
    """Each top-level ``key: value`` of an object body, the value unparsed."""
    entries: dict[str, str] = {}
    depth = 0
    for line in body.splitlines():
        if depth == 0:
            found = re.match(r"([A-Za-z][A-Za-z0-9]*)\??\s*:\s*(.*?),?\s*$", line.strip())
            if found:
                entries[found.group(1)] = found.group(2)
        depth += line.count("{") + line.count("[") - line.count("}") - line.count("]")
        if depth < 0:
            break
    return entries


def browser_schema() -> dict[str, Any]:
    """The settings registry the `web/` build wrote out."""
    path = Path(cavitas.studio.web.SETTINGS_SCHEMA_PATH)
    if not path.exists():
        pytest.skip(f"{path} has not been built, so there is nothing to compare against")
    return json.loads(path.read_text(encoding="utf-8"))["properties"]


def browser_defaults() -> dict[str, Any]:
    """Every setting's opening value, as the schema records it."""
    return {key: field.get("default") for key, field in browser_schema().items()}


def browser_settings_type() -> set[str]:
    """Every setting there is."""
    return set(browser_schema())


def snake(name: str) -> str:
    return {
        "background": "background_color",
        "projection": "camera_projection",
        "imageMargin": "margin",
    }.get(name, re.sub(r"([A-Z])", lambda found: f"_{found.group(1).lower()}", name))


# ------------------------------------------------- the browser's own two ----


def test_every_setting_has_a_default_and_every_default_is_a_setting() -> None:
    """The defaults are the schema. Nothing may be declared and left unset.

    ``settings/remember.ts`` restores a remembered value only when it still has the
    shape of the default standing beside it, so a field with no default is a
    field nothing is ever restored into: it would read as a setting, move a
    slider, and be gone on the next reload.
    """
    declared = browser_settings_type()
    defaulted = set(browser_defaults())

    assert declared == defaulted, (
        f"declared with no default: {sorted(declared - defaulted)}; "
        f"defaulted but not declared: {sorted(defaulted - declared)}"
    )


@pytest.mark.heavy
def test_every_setting_is_reachable_by_hand_somewhere_in_the_panel() -> None:
    """A setting nobody can reach is a setting that is in sync with nothing.

    Every assertion in this file is about a value travelling from the panel to
    somewhere else, and none of them means anything for a setting the panel
    draws no control for.
    """
    panels = "\n".join(
        path.read_text(encoding="utf-8")
        for pages in ("panels", "features")
        for path in (WEB / "src" / pages).rglob("*.tsx")
    )
    # Named rather than reached through `settings.`, because a tab that reads
    # several at once destructures them and the name is all that is left.
    unreachable = sorted(
        key for key in browser_defaults() if not re.search(rf"\b{re.escape(key)}\b", panels)
    )

    assert not unreachable, (
        f"no control anywhere in web/src/panels or web/src/features reads {unreachable}; "
        "give each one a control or take the setting out"
    )


def test_every_setting_is_carried_by_the_record_the_viewer_remembers() -> None:
    """The persistence check in the browser reads the registry rather than a list.

    ``web/scripts/settings.test.mjs`` asserts that a scene's snapshot carries
    every setting. It used to hold seventy names by hand to check that against,
    which is a second copy of the settings list standing next to the one check
    whose whole purpose is that nothing is missing -- and a stale list cannot
    tell you that. It reads the built schema now. This is the check that it
    still does, because the day it goes back to a literal is the day it starts
    passing for the wrong reason.
    """
    source = _source("scripts", "settings.test.mjs")

    assert "settings.schema.json" in source, (
        "web/scripts/settings.test.mjs no longer reads the settings registry, so "
        "what it checks the snapshot against is a list that can go stale"
    )
    assert "const ALL_SETTINGS = [" not in source, (
        "web/scripts/settings.test.mjs is holding a hand-written list of settings again"
    )


# ------------------------------------------------ the browser and Python ----


def test_every_setting_the_panel_writes_is_a_keyword_python_accepts() -> None:
    """"Copy this view as Python" writes the canonical Python keyword.

    The rule rather than the eleven settings that once broke it, because the
    next setting added would have been the twelfth.
    """
    named = set(View.__wrapped__.__code__.co_varnames) if hasattr(View, "__wrapped__") else set()
    import inspect

    named |= set(inspect.signature(View).parameters)
    missing = sorted(
        snake(key)
        for key in browser_defaults()
        if key not in NOT_WRITTEN and snake(key) not in STYLE_ARGUMENTS and snake(key) not in named
    )

    assert not missing, (
        f"the panel would write {missing} and View accepts none of them; "
        "add each canonical name to STYLE_ARGUMENTS"
    )


def test_the_panel_and_python_agree_on_what_is_not_written() -> None:
    """The one exemption list, kept in one place rather than two that drift.

    A setting quietly added to the browser's skip list stops being written into
    a snippet, and the test above would go on passing because the same list told
    it not to look.
    """
    skipped = _source("src", "lib", "snippet.ts").split("const skip = new Set(", 1)[1]
    listed = set(re.findall(r'"([A-Za-z0-9]+)"', skipped.split(")", 1)[0]))

    assert listed == set(NOT_WRITTEN), (
        f"web/src/lib/snippet.ts skips {sorted(listed)} and this file exempts "
        f"{sorted(NOT_WRITTEN)}"
    )


def test_every_client_key_python_names_is_a_setting_that_exists() -> None:
    """A keyword that sets nothing is worse than one that is refused.

    ``View`` checks its keywords against ``STYLE_ARGUMENTS`` by name, so a
    client key that has been renamed in the browser goes on being accepted and
    goes on doing nothing at all.
    """
    defaults = set(browser_defaults())
    stray = sorted({key for key in STYLE_ARGUMENTS.values() if key not in defaults})

    assert not stray, f"STYLE_ARGUMENTS names {stray}, which the panel has no setting for"


# ------------------------------------------- the panel and what it saves ----


def test_a_panel_export_that_names_no_sizes_draws_what_the_panel_draws() -> None:
    """The reading that stands in for a page too old to have said.

    ``ExportStyle``'s own defaults are deliberately nobody's picture: a floor
    for a caller that has not said, where every caller that draws anything is
    expected to say. ``panel_export`` is the one place that has to name a
    reading for a request carrying none — an older page, a request built by hand
    — and the only honest reading is what the panel of that release drew, which
    is the panel's defaults. A number that drifts from them here is a saved
    model that is quietly not the picture, and nothing else would notice.
    """
    defaults = browser_defaults()
    fallback = panel_export_style({})
    differing = {
        key: (getattr(fallback, field), defaults[key])
        for key, field in DRAWN_SIZES.items()
        if getattr(fallback, field) != defaults[key]
    }

    assert not differing, (
        "panel_export falls back to sizes the panel does not draw at, as "
        f"{{setting: (exported, drawn)}}: {differing}"
    )
    # The tables are the exception and are pinned outright, so the exemption
    # above stays a decision somebody made rather than a gap nobody noticed.
    assert fallback.atom_radii == "vdw" and fallback.guest_atom_radii == "vdw"


# A test stood here holding the py3Dmol viewer's drawn stick radii to the ones
# it handed the exporter: for one release it drew 0.12 and wrote 0.105, because
# the scene was attached with no style at all. That renderer is gone, and the
# only place left that names a stick radius outright is the PowerPoint export,
# where `tests/test_export_ppt_models.py` holds it to the same rule.


def test_the_exporter_sizes_a_sphere_from_the_table_the_drawing_named() -> None:
    """A scale means nothing without the table it is a fraction of.

    Two radius tables are choosable now, so a drawing carries which one sized it
    and the exporter has to read that rather than assume. An exporter that took
    the scale and its own table would write a covalent scene at van der Waals
    sizes — the same atom, twice the diameter.
    """
    from cavitas.studio.export import _atom_radius

    site = Structure(Lattice.cubic(10.0), ["C"], [[0.0, 0.0, 0.0]])[0]
    vdw = _atom_radius(site, False, ExportStyle(atom_radii="vdw", atom_scale=1.0))
    covalent = _atom_radius(site, False, ExportStyle(atom_radii="covalent", atom_scale=1.0))

    assert vdw > covalent > 0, (
        "the two tables give one carbon the same radius, so the table a drawing "
        "names is not reaching the exporter"
    )


def test_everything_the_panel_says_it_drew_is_read_at_the_other_end() -> None:
    """A field the panel sends and Python never reads is a slider that is lost.

    ``DrawingRequest`` is the panel's description of the picture it drew, and
    every field of it exists because the model cannot be rebuilt without it.
    """
    body = _object_body(_source("src", "lib", "exportRequest.ts"), "export interface DrawingRequest")
    sent = set(_top_level_entries(body))
    read = Path(cavitas.__file__).parent.joinpath("studio", "panel_export.py").read_text(encoding="utf-8")
    unread = sorted(key for key in sent if f'"{key}"' not in read)

    assert not unread, (
        f"the panel sends {unread} in its drawing and cavitas/studio/panel_export.py "
        "reads none of them, so the model is not the picture"
    )


# ------------------------------------------------ the record on the wire ----


def test_the_linked_window_is_sent_the_whole_of_the_settings() -> None:
    """Two windows on one scene are only the same scene while they agree.

    The reading that travels between them carries ``settings`` whole rather than
    a chosen few, which is the one arrangement that cannot fall behind a setting
    added later. This asserts it stays that way.
    """
    source = _source("src", "link", "sync.ts")
    body = _object_body(source.split("function sceneState()", 1)[1], "return")

    assert "settings: state.settings" in body, (
        "web/src/link/sync.ts no longer sends the settings object whole, so a "
        "setting added later will not reach the second window"
    )


def test_a_reading_that_arrives_is_merged_rather_than_assigned() -> None:
    """A partial reading must not revert the keys it does not name.

    The linked window and the frame that opened it publish diffs, so a reading
    carries what moved and not the whole panel. Assigning one wholesale would
    set every key it is silent about back to whatever the sender's object
    happened to hold -- which is the mechanism of the oscillation that started
    this: a value overtaken on one leg re-entered on another as news, and two
    settings chased each other round the ring.
    """
    source = _source("src", "link", "sync.ts")
    body = source.split("function applyScene(", 1)[1].split("\n}", 1)[0]

    assert "...state.settings" in body.replace("s.settings", "state.settings"), (
        "web/src/link/sync.ts assigns an arriving scene rather than merging its "
        "settings onto the ones this window holds, so a diff reverts every key "
        "it does not mention"
    )


def test_every_setting_declares_where_it_lives() -> None:
    """A setting with no scope is a setting that travels by accident.

    The schema the browser writes out carries a ``scope`` per key, and Python
    reads the same file. ``figure`` is this cell's picture and is never
    remembered or shared; ``opening`` is taken by a viewer as it opens;
    ``live`` reaches every viewer that is already open. A key that declared none
    is how ``repeat`` came to be a personal preference and put every cell in a
    notebook at nine cells deep.
    """
    scopes = {key: field.get("scope") for key, field in browser_schema().items()}
    unscoped = sorted(key for key, scope in scopes.items() if scope not in {"figure", "opening", "live"})

    assert not unscoped, f"declare no scope in web/src/settings/schema-*.ts: {unscoped}"
    # The repeat is the one the user reported, and the one the whole scoping
    # exists for; naming it here is what makes a silent rescoping loud.
    assert scopes["repeat"] == "figure"
    assert scopes["atomScale"] == "live"
    assert scopes["panelWidth"] == "opening"


def test_every_setting_declares_where_it_lives_across_the_link() -> None:
    """The link's question, answered beside the scope (`spec/settings/component.md`).

    A key with no place would be one the link cannot decide whether to send.
    """
    places = {key: field.get("place") for key, field in browser_schema().items()}
    unplaced = sorted(key for key, place in places.items() if place not in {"scene", "workspace", "machine"})

    assert not unplaced, f"declare no place in web/src/settings/schema-*.ts: {unplaced}"
    assert places["atomScale"] == "scene"
    assert places["panelWidth"] == "machine"
    assert places["syncSettings"] == "workspace"


def test_a_figure_setting_is_still_a_keyword_View_accepts() -> None:
    """Scoping decides what is remembered, never what Python can ask for.

    A repeat that no viewer shares has to remain something a cell can state, or
    the panel's "Copy this view as Python" writes a line that does not run --
    and that snippet is the whole answer to "how do I keep this repeat".
    """
    named = {key for key, field in browser_schema().items() if field.get("scope") == "figure"}
    # ``STYLE_ARGUMENTS`` maps the Python keyword to the browser's key, and the
    # repeat is a parameter of ``View`` in its own right rather than a style.
    accepted = set(STYLE_ARGUMENTS.values()) | {"repeat"}
    missing = sorted(key for key in named if key not in accepted)

    assert not missing, (
        f"figure settings {missing} are not keywords of View, so a cell "
        "cannot state what it can no longer inherit"
    )


def test_the_record_and_the_reading_name_the_settings_the_same_way() -> None:
    """One spelling for a setting, from the slider to the file on disk.

    Everything here works by key: the record merges by key, the reading applies
    by key, and Python's table maps a keyword to a key. A renamed key on one
    side is a setting that silently stops arriving on the other, and this is the
    smallest check that would notice — the schema is the only list of keys, and
    the module that decides what is restored reads them off it rather than
    holding a list of its own.
    """
    sanitize = _source("src", "settings", "remember.ts")

    assert "SETTING_KEYS" in sanitize, (
        "web/src/settings/remember.ts no longer walks the schema's keys, so what is "
        "restored is a second list of settings that can fall out of step"
    )


# ----------------------------------------------------- the file is honest ---


def test_the_parser_reads_the_browser_s_defaults_rather_than_finding_nothing() -> None:
    """Every assertion above is vacuous if the parsing quietly returns nothing.

    Reading TypeScript with a regular expression is a compromise, and the way a
    compromise like this fails is by matching nothing and passing everything.
    """
    defaults = browser_defaults()

    assert len(defaults) > 40
    # One of each shape `_scalar` has to get right, checked as a shape rather
    # than as a value. A default is the panel's to move -- it moved twice this
    # week -- and pinning the number here only means a product decision lands as
    # a second failure in a test that is not about it. What this one is about is
    # a parser that matched nothing, and `_scalar` answers None when it fails,
    # so a shape is the whole of the evidence. The test above is what notices
    # when Python stops following the browser, which is the drift worth a name.
    assert isinstance(defaults["atomScale"], (int, float)) and 0 < defaults["atomScale"] <= 1
    assert defaults["atomRadii"] in {"covalent", "vdw"}
    assert isinstance(defaults["showUnitCell"], bool)
    assert re.fullmatch(r"#[0-9a-fA-F]{6}", defaults["background"])
    # The one nested setting, which is a setting and not three.
    assert set(defaults["repeat"]) == {"a", "b", "c"}


def test_python_is_not_the_only_side_of_this_that_is_checked() -> None:
    """A reminder in assertion form, for whoever adds a setting next.

    The browser has a persistence test of its own that drives a real panel, and
    what is checked here is that its list agrees with the defaults — not that
    what it asserts about them is true. Both are needed: this one runs in CI on
    every commit, that one runs where there is a browser.
    """
    assert (WEB / "scripts" / "settings.test.mjs").exists(), (
        "web/scripts/settings.test.mjs is what actually drives the panel and "
        "checks a setting survives a reload; nothing here replaces it"
    )


def test_the_table_python_exposes_is_spelled_the_way_the_panel_writes_it() -> None:
    """Every browser setting maps to one canonical Python keyword.

    The few settings whose browser names need context use an explicit mapping;
    the three the panel never writes are exempt because nothing spells them.
    """
    unwritable = sorted(
        key
        for key in set(STYLE_ARGUMENTS.values())
        if key not in NOT_WRITTEN and snake(key) not in STYLE_ARGUMENTS
    )

    assert not unwritable, (
        f"the panel would write {[snake(key) for key in unwritable]}, which "
        "View does not accept; add each canonical name"
    )


def test_this_file_parses_the_sources_it_claims_to() -> None:
    """The paths are literals, and a moved file must fail loudly rather than skip."""
    for parts in (
        ("src", "state", "defaults.ts"),
        ("src", "settings", "remember.ts"),
        ("src", "types.ts"),
        ("src", "lib", "snippet.ts"),
        ("src", "lib", "exportRequest.ts"),
        ("src", "link", "sync.ts"),
        ("scripts", "settings.test.mjs"),
    ):
        assert WEB.joinpath(*parts).exists(), f"web/{'/'.join(parts)} has moved"

    # The Python half is imported rather than read, so a rename is an ImportError
    # at collection. This only asserts the module the paths above are compared to
    # is the one that is installed.
    assert ast.parse(Path(cavitas.__file__).parent.joinpath("studio", "export.py").read_text())
