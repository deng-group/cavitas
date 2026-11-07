"""The panelled viewer: the bundle, the scene it carries, and how it is shown."""

from __future__ import annotations

import inspect
import json
import re
import urllib.request

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

from cavitas import Cavity, InsertionResult, SearchResolution, View
from cavitas.studio.editor import CLI_SOCKET
from cavitas.studio.session import DEFAULT_LINK_PORT
from pathlib import Path

import cavitas
from cavitas.studio.web import (
    BUNDLE_PATH,
    STYLE_ARGUMENTS,
    View,
    bundle_html,
    scene_page,
)


def _framework() -> Structure:
    return Structure(
        Lattice.cubic(10.0),
        ["Al", "O", "C", "O"],
        [[0.0, 0.0, 0.0], [0.38, 0.5, 0.5], [0.5, 0.5, 0.5], [0.62, 0.5, 0.5]],
    )


def _result() -> InsertionResult:
    cavity = Cavity((0.5, 0.5, 0.5), (5.0, 5.0, 5.0), 2.5, 0, "A1")
    return InsertionResult(
        insertable=True,
        margin=0.5,
        closest_contact=(3.0, "O", "Al"),
        axis=(1.0, 0.0, 0.0),
        angles=(0.0, 90.0, 0.0),
        shift=(0.0, 0.0, 0.0),
        tilt_tolerance=90.0,
        translation_spacing=0.1,
        orientation_count=1000,
        resolution=SearchResolution(0.1, 10.0, 8, 8),
        warnings=[],
        structure=_framework(),
        cavity=cavity,
        rotation=np.eye(3),
        translation=(5.0, 5.0, 5.0),
        cavities=(cavity,),
        guest_indices=(1, 2, 3),
        inserted_guest_indices=(1, 2, 3),
    )


def _embedded_scene(page: str) -> dict:
    match = re.search(r'<script type="application/json" id="cavitas-scene">(.*?)</script>', page, re.S)
    assert match, "the page carries no scene document"
    return json.loads(match.group(1).replace("<\\/", "</"))


def test_the_built_bundle_ships_with_the_package() -> None:
    assert BUNDLE_PATH.exists(), (
        f"{BUNDLE_PATH} is missing; build it with 'pnpm install && pnpm run build' in web/"
    )
    page = bundle_html()
    assert "<head>" in page
    assert "cavitas-root" in page
    # The bundle is one file: no chunk a notebook cell would have to fetch.
    assert "<script" in page and 'src="./' not in page


def test_the_page_fetches_nothing_at_all_from_anywhere() -> None:
    """The renderer travels inside the page, which is the whole of the promise.

    It used to be a ``<script src>`` on ``cdn.jsdelivr.net``: a laptop without
    internet drew nothing, a saved notebook was only as durable as that URL, and
    every viewer opening was a request to a third party. This is asserted rather
    than trusted because the failure is silent -- the page still builds, still
    ships, and still passes every other test in this file.
    """
    page = bundle_html()

    assert "cdn.jsdelivr.net" not in page
    # Any absolute URL in a `src` or `href` is something the browser would go
    # and ask for. Nothing here may be.
    remote = re.findall(r'(?:src|href)\s*=\s*["\'](https?://[^"\']+)', page)
    assert not remote, f"the built page would fetch {remote}"


def test_the_page_carries_one_renderer_and_it_is_not_the_old_one() -> None:
    """3Dmol.js is gone from the panelled viewer, and this is what says so.

    It went because the two features the package cannot ship without --
    trajectory playback and the depth cue -- reached past its public API in
    fifty-two places, and every one of those failed by drawing wrong pixels
    rather than by throwing. The replacement is ``three`` on WebGL2 behind a
    seam this repository owns (``web/src/viewer/gl/``).

    The check is worth having because the failure it guards against is silent
    in exactly the same way the CDN one was: an import re-added anywhere under
    ``web/src`` would inline the whole library again, and the page would still
    build, still ship, and still pass every other test in this file. It is
    asserted on the built artefact rather than on ``package.json`` because what
    ships is the artefact.

    The removed legacy renderer is not part of this package; the shipped page
    owns the only interactive renderer and keeps it self-contained.
    """
    page = bundle_html()

    assert "$3Dmol" not in page, "3Dmol has come back into the panelled viewer"
    assert "WebGLRenderer" in page, "the page carries no three.js renderer"


def test_what_is_inlined_is_named_where_its_licence_can_be_read() -> None:
    """Inlining a library means shipping it, so the notices ship beside it."""
    notices = (BUNDLE_PATH.parent / "THIRD-PARTY.md").read_text(encoding="utf-8")

    assert "three.js" in notices and "MIT" in notices


def test_the_scene_is_readable_by_the_page_before_the_app_starts() -> None:
    page = scene_page({"version": 1, "title": "ALF", "cavities": []})

    assert _embedded_scene(page)["title"] == "ALF"
    # The scene must be assigned ahead of the module that reads it.
    assert page.index("cavitas-scene") < page.index("cavitas-root")


def test_a_closing_tag_inside_the_scene_cannot_end_the_script() -> None:
    page = scene_page({"version": 1, "title": "</script><b>x</b>", "cavities": []})

    assert "</script><b>" not in page
    assert _embedded_scene(page)["title"] == "</script><b>x</b>"


@pytest.mark.heavy
def test_View_takes_a_structure_and_its_cavities() -> None:
    cavity = Cavity((0.5, 0.5, 0.5), (5.0, 5.0, 5.0), 2.5, 0, "A1")

    viewer = View(_framework(), cavities=[cavity], title="ALF")

    assert isinstance(viewer, View)
    assert [entry["label"] for entry in viewer.cavities] == ["A1"]
    assert viewer.document["guests"] == []


@pytest.mark.heavy
def test_View_passes_the_requested_guest_to_its_search() -> None:
    viewer = View(_framework(), guest="CO2")

    assert viewer.analysis is not None
    assert viewer.analysis.settings.guest == "CO2"


@pytest.mark.heavy
def test_View_takes_an_insertion_result_whole() -> None:
    viewer = View(_result())

    assert viewer.document["guestIndices"] == [1, 2, 3]
    assert [guest["label"] for guest in viewer.document["guests"]] == ["A1"]
    assert viewer.document["cavities"][0]["occupied"] is True


@pytest.mark.heavy
def test_style_arguments_reach_the_panel_under_the_names_it_uses() -> None:
    viewer = View(
        _framework(),
        cavity_opacity=0.25,
        cavity_border_mode="none",
        background_color="#f7f6f3",
        camera_projection="orthographic",
        stretched_bond_threshold=0.12,
        panel_open=False,
    )

    assert viewer.document["style"] == {
        "cavityOpacity": 0.25,
        "cavityBorderMode": "none",
        "background": "#f7f6f3",
        "projection": "orthographic",
        "stretchedBondThreshold": 0.12,
        "panelOpen": False,
    }


@pytest.mark.heavy
def test_gap_border_mode_is_no_longer_accepted() -> None:
    with pytest.raises(ValueError, match="cavity_border_mode must be 'rim' or 'none'"):
        View(_framework(), cavity_border_mode="gap")


@pytest.mark.parametrize("mode", ["white", None])
def test_cavity_border_mode_refuses_an_unknown_value(mode) -> None:
    with pytest.raises(ValueError, match="cavity_border_mode must be 'rim' or 'none'"):
        View(_framework(), cavity_border_mode=mode)


@pytest.mark.heavy
def test_the_radius_table_is_a_keyword_and_a_named_set() -> None:
    """Which table sizes an atom is a choice Python can make and can get wrong.

    It reaches the page as a string like every other style setting, so the only
    thing standing between a typo and a scene silently drawn the default way is
    this refusal.
    """
    viewer = View(_framework(), atom_radii="vdw", guest_atom_radii="covalent")

    assert viewer.document["style"]["atomRadii"] == "vdw"
    assert viewer.document["style"]["guestAtomRadii"] == "covalent"

    with pytest.raises(ValueError, match="atom_radii must be 'vdw' or 'covalent'"):
        View(_framework(), atom_radii="bonded")


@pytest.mark.heavy
def test_image_export_settings_are_style_arguments_like_any_other() -> None:
    viewer = View(_framework(), image_scale=4, image_transparent=False, image_crop=True)

    assert viewer.document["style"] == {
        "imageScale": 4,
        "imageTransparent": False,
        "imageCrop": True,
    }


@pytest.mark.heavy
def test_python_can_disable_the_device_settings_profile() -> None:
    viewer = View(_framework(), remember_settings=False)

    assert viewer.document["style"] == {"rememberSettings": False}


@pytest.mark.heavy
def test_settings_have_one_readable_name() -> None:
    viewer = View(_framework(), remember_settings=False)

    assert viewer.document["style"] == {"rememberSettings": False}


@pytest.mark.heavy
def test_the_opening_camera_travels_beside_the_style_rather_than_inside_it() -> None:
    viewer = View(
        _framework(),
        camera_angles=(0.91, -1.57, -0.01),
        camera_offset=(0.0, 1.5, 0.0),
        camera_zoom=2.5,
        background_color="#f7f6f3",
    )

    assert viewer.document["style"] == {"background": "#f7f6f3"}
    assert viewer.document["camera"] == {
        "angles": [0.91, -1.57, -0.01],
        "offset": [0.0, 1.5, 0.0],
        "zoom": 2.5,
    }


@pytest.mark.heavy
def test_a_scene_that_asked_for_no_camera_carries_none() -> None:
    assert "camera" not in View(_framework()).document


@pytest.mark.heavy
def test_part_of_a_camera_is_enough_and_leaves_the_rest_to_the_panel() -> None:
    viewer = View(_framework(), camera_zoom=1.75)

    assert viewer.document["camera"] == {"zoom": 1.75}


def test_a_camera_that_cannot_mean_anything_is_an_error() -> None:
    with pytest.raises(ValueError, match="three numbers"):
        View(_framework(), camera_angles=(0.0, 90.0))
    with pytest.raises(ValueError, match="greater than zero"):
        View(_framework(), camera_zoom=0.0)


def _browser_settings() -> dict[str, object]:
    """Every setting the panel holds, read out of the browser's own defaults."""
    source = (Path(cavitas.__file__).parents[1] / "web" / "src" / "state" / "defaults.ts").read_text(
        encoding="utf-8"
    )
    body = source.split("DEFAULT_SETTINGS", 1)[1].split("{", 1)[1]
    # Top-level keys only: a nested object is one setting however many fields it
    # has, and `repeat` is the only one.
    depth, keys, at = 0, [], 0
    for line in body.splitlines():
        stripped = line.strip()
        if depth == 0:
            found = re.match(r"([A-Za-z][A-Za-z0-9]*)\s*:", stripped)
            if found:
                keys.append(found.group(1))
        depth += line.count("{") + line.count("[") - line.count("}") - line.count("]")
        at += 1
        if depth < 0:
            break
    return {key: None for key in keys}


def _snake(name: str) -> str:
    return {
        "background": "background_color",
        "projection": "camera_projection",
    }.get(name, re.sub(r"([A-Z])", lambda found: f"_{found.group(1).lower()}", name))


def test_every_setting_the_panel_can_write_is_a_keyword_View_accepts() -> None:
    """The invariant behind "Copy this view as Python", asserted over the table.

    The panel writes a call using the one canonical Python name for each setting,
    so a client key without a matching keyword produces a ``TypeError`` when it
    is pasted back. The table, rather than a list of examples, is the invariant.
    """
    # The panel does not write these: two are its own geometry and the third is
    # a live animation nobody wants pinned into a figure script.
    skipped = {"panelOpen", "panelWidth", "spin"}
    # A setting can be reachable either as a style argument or as a parameter of
    # `View` in its own right -- `repeat` is the latter, because it changes
    # what is built rather than how it is drawn.
    named = set(inspect.signature(View).parameters)
    missing = sorted(
        _snake(key)
        for key in _browser_settings()
        if key not in skipped and _snake(key) not in STYLE_ARGUMENTS and _snake(key) not in named
    )

    assert not missing, (
        f"the panel would write {missing} and View accepts none of them; "
        "add each canonical name to STYLE_ARGUMENTS"
    )


@pytest.mark.heavy
def test_style_settings_have_one_readable_keyword() -> None:
    with pytest.raises(TypeError):
        View(_framework(), background="#ffffff")
    viewer = View(_framework(), background_color="#ffffff")
    assert viewer.document["style"]["background"] == "#ffffff"


@pytest.mark.heavy
def test_the_settings_that_had_no_keyword_at_all_now_have_one() -> None:
    """Five panel controls were unreachable from Python outright.

    A view found by hand in the panel could be copied as Python and the Python
    would not run, which is the failure the whole snippet feature exists to
    prevent.
    """
    viewer = View(
        _framework(),
        cavity_probe_radius=1.4,
        cavity_top_k=12,
        find_cavities_on_open=True,
        scroll="zoom",
        twist=False,
    )

    style = viewer.document["style"]
    assert style["cavityProbeRadius"] == 1.4
    assert style["cavityTopK"] == 12
    assert style["findCavitiesOnOpen"] is True
    assert style["scroll"] == "zoom"
    assert style["twist"] is False


def test_an_unknown_style_argument_is_an_error_rather_than_a_silent_no_op() -> None:
    with pytest.raises(TypeError, match="cavity_oppacity"):
        View(_framework(), cavity_oppacity=0.25)


@pytest.mark.heavy
def test_repeat_reaches_the_document_and_is_validated() -> None:
    viewer = View(_framework(), repeat={"c": {"count": 3, "mode": "positive"}})

    assert viewer.document["repeat"]["c"] == {"count": 3, "mode": "positive"}
    with pytest.raises(ValueError, match="between 1 and 9"):
        View(_framework(), repeat={"c": {"count": 30}})


def test_View_refuses_an_insertion_that_placed_nothing() -> None:
    empty = _result().__class__(
        **{**{field: getattr(_result(), field) for field in _result().__dataclass_fields__}, "structure": None}
    )

    with pytest.raises(ValueError, match="no inserted structure"):
        View(empty)


def test_viewer_dimensions_must_be_positive() -> None:
    with pytest.raises(ValueError, match="dimensions must be positive"):
        View(_framework(), height=0)


@pytest.mark.heavy
def test_the_notebook_form_isolates_the_page_from_the_notebook() -> None:
    viewer = View(_framework(), height=480)
    html = viewer._repr_html_()

    assert "<iframe" in html and "srcdoc=" in html
    assert "height:480px" in html
    assert f'id="{viewer.instance_id}"' in html
    assert f'name="{viewer.instance_id}"' in html
    # Downloads are what Save CIF and Save PNG are, so the sandbox must allow them.
    assert "allow-downloads" in html and "allow-scripts" in html
    # A user-clicked linked view must become an ordinary local browser window,
    # including when this iframe came from a remote notebook kernel.
    assert "allow-popups-to-escape-sandbox" in html
    # The notebook interaction is scene-local; the frame only needs its normal
    # loopback delegation for the linked-window route.
    assert 'allow="local-network-access"' in html
    # The document is escaped into the attribute rather than closing it early.
    assert html.count("<iframe") == 1


@pytest.mark.heavy
def test_notebook_viewers_have_distinct_time_based_identities() -> None:
    first = View(_framework())
    second = View(_framework())

    assert first.instance_id != second.instance_id
    assert first.instance_id.startswith("cavitas-")
    assert second.instance_id in second._repr_html_()


@pytest.mark.heavy
def test_show_uses_a_distinct_notebook_display_handle(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    displays = []
    monkeypatch.setattr(
        "IPython.display.display",
        lambda viewer, **options: displays.append((viewer, options["display_id"])),
    )
    first = View(_framework())
    second = View(_framework())

    first.show(mode="notebook")
    second.show(mode="notebook")

    # Each viewer is displayed under its own handle, and as its own HTML rather
    # than as the object: `self` is what a notebook would ask to display itself,
    # and that request lands back in `show`. See `View._ipython_display_`.
    assert [handle for _payload, handle in displays] == [first.instance_id, second.instance_id]
    assert displays[0][0]["text/html"].startswith(f'<iframe id="{first.instance_id}"')
    assert displays[1][0]["text/html"].startswith(f'<iframe id="{second.instance_id}"')


@pytest.mark.heavy
def test_a_viewer_shown_as_a_cell_value_is_drawn_once_and_the_same_way(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A notebook draws the object; `show` draws it and then leaves it as a value.

    Both must reach the same drawing, or a viewer that arrived as a cell's value
    would be loose HTML with no kernel behind it — unable to report poses back or
    to serve the linked window — and a deliberate `show` would be drawn twice.
    """
    displays = []
    monkeypatch.setattr(
        "IPython.display.display",
        lambda payload, **options: displays.append(options["display_id"]),
    )
    viewer = View(_framework())

    viewer._ipython_display_()
    assert displays == [viewer.instance_id]

    viewer.show(mode="notebook")
    viewer._ipython_display_()
    assert displays == [viewer.instance_id] * 2

    viewer._ipython_display_()
    assert displays == [viewer.instance_id] * 3


@pytest.mark.heavy
def test_display_returns_the_panelled_page_rather_than_wrapping_it() -> None:
    viewer = View(_framework(), title="ALF")

    page = viewer.page_html()

    assert page.startswith("<!doctype html>")
    assert page.count("<html") == 1
    assert _embedded_scene(page)["title"] == "ALF"


# ---------------------------------------------- the window served for the panel ----


@pytest.mark.heavy
def test_the_link_session_claims_the_fixed_port_rather_than_an_ephemeral_one() -> None:
    """Nothing forwards this port for the user, so the number has to be knowable.

    VS Code opens a link clicked in a notebook output without ``allowTunneling``,
    which is the only flag that makes it forward one, so the address reaches the
    browser unchanged. A port that changed on every kernel restart could never be
    forwarded in advance and so could never be reached at all.

    **This test fails for an environmental reason and it is not a defect.** When
    a notebook viewer is already holding 8766 the server takes the next free
    port and the assertion below fails, having found nothing wrong with the
    code. Confirm with ``ss -ltnp | grep 8766`` before spending time on it, and
    **do not kill whatever is holding it: it is somebody's kernel.**
    """
    viewer = View(_framework())

    url = viewer.open_link({"scene": {"title": "ALF"}})
    try:
        assert viewer._link.port == DEFAULT_LINK_PORT
        assert url == f"http://127.0.0.1:{DEFAULT_LINK_PORT}/{viewer._link.token}/"
        # Pressing again is the same session, not a second one.
        assert viewer.open_link(None) == url
    finally:
        viewer._link.stop()


@pytest.mark.heavy
def test_two_viewers_in_one_notebook_share_the_port_and_differ_by_name() -> None:
    """A notebook draws several scenes, and the band used to run out at four.

    Every viewer in this interpreter is served from one port, so the one forward
    the first window needed covers every window after it, however many there are.
    """
    first, second = View(_framework()), View(_framework())

    here, there = first.open_link(None), second.open_link(None)
    try:
        assert first._link.port == second._link.port == DEFAULT_LINK_PORT
        assert first._link.token != second._link.token
        assert here != there
    finally:
        first._link.stop()
        second._link.stop()


@pytest.mark.heavy
def test_a_linked_page_answers_under_its_own_name_and_not_at_the_hub() -> None:
    """Every address the page builds has to land on the scene it belongs to.

    The browser resolves ``publish`` against the base in its bootstrap and
    ``state`` against the document's own URL, so both have to be written with
    the scene's name already in them or a second viewer's camera would arrive
    at the first viewer's session.
    """
    viewer = View(_framework())

    viewer.open_link(None)
    try:
        token = viewer._link.token
        page = urllib.request.urlopen(viewer._link.url, timeout=10).read().decode("utf-8")
    finally:
        viewer._link.stop()

    assert f'"base":"/{token}/"' in page
    assert f'__CAVITAS_RETURN__="/{token}/state"' in page


@pytest.mark.heavy
def test_the_reply_carries_the_ssh_line_when_the_kernel_is_reached_over_ssh(monkeypatch) -> None:
    monkeypatch.setenv("SSH_CONNECTION", "10.0.0.2 51000 10.0.0.9 22")
    # No editor to ask, so the line the user runs by hand is the remaining route.
    monkeypatch.delenv(CLI_SOCKET, raising=False)
    viewer = View(_framework())
    started_on = viewer.open_link(None)

    reply = viewer._link_reply(None)
    try:
        assert reply["kind"] == "opened"
        assert reply["url"] == viewer._link.url == started_on, "nobody is asked, so nothing moves"
        port = viewer._link.port
        assert f"-L {port}:127.0.0.1:{port}" in reply["tunnel"]
        assert "@10.0.0.9" in reply["tunnel"]
    finally:
        viewer._link.stop()


@pytest.mark.heavy
def test_the_reply_says_nothing_about_tunnels_on_the_machine_the_browser_is_on(monkeypatch) -> None:
    monkeypatch.delenv("SSH_CONNECTION", raising=False)
    monkeypatch.delenv("SSH_TTY", raising=False)
    monkeypatch.delenv(CLI_SOCKET, raising=False)
    viewer = View(_framework())

    reply = viewer._link_reply(None)
    try:
        assert "tunnel" not in reply
    finally:
        viewer._link.stop()


def _editor_that(behaviour, monkeypatch) -> list[str]:
    """Stand in for the editor's command line, and record what it was asked.

    ``behaviour`` is called with each address and says whether the editor
    accepted it; fetching the address from inside it is how a test plays the
    browser that a working forward would have delivered the page to.

    The reply imports ``open_external`` when it is asked for, so the module is
    where it has to be replaced.
    """
    from cavitas.studio import editor

    asked: list[str] = []

    def opened(url: str, **_options) -> bool:
        asked.append(url)
        return behaviour(url)

    monkeypatch.setattr(editor, "cli_socket", lambda: "/run/user/1000/vscode.sock")
    monkeypatch.setattr(editor, "open_external", opened)
    return asked


def _fetch(url: str) -> bool:
    urllib.request.urlopen(url, timeout=10).read()
    return True


@pytest.mark.heavy
def test_an_editor_that_opened_the_address_leaves_nothing_for_the_panel_to_do(monkeypatch) -> None:
    """The route that needs no configuration at all, and what it silences.

    Asked through its own command line the editor forwards the port before
    opening the address, so there is no line for the user to run and no link for
    the widget to follow — following it would open a second window at an address
    that was never tunnelled.

    The window here actually loads the page, which is what the reply now waits
    for: the editor reports that it issued the open, not that anything arrived.
    """
    monkeypatch.setenv("SSH_CONNECTION", "10.0.0.2 51000 10.0.0.9 22")
    asked = _editor_that(_fetch, monkeypatch)
    viewer = View(_framework())
    started_on = viewer.open_link(None)

    reply = viewer._link_reply(None)
    try:
        assert asked == [reply["url"]], "one address, asked for once"
        assert reply["url"] != started_on, "a port used before is usually behind a dead forward"
        assert reply["delivered"] is True
        assert "tunnel" not in reply
        assert "reachable" not in reply, "a window that loaded needs no field to say so"
        assert "moved" not in reply, "nothing was wrong, so nothing moved"
    finally:
        viewer._link.stop()


@pytest.mark.heavy
def test_a_forward_that_accepts_and_relays_nothing_moves_the_scene_and_asks_again(
    monkeypatch,
) -> None:
    """The repair, and the failure it repairs.

    A Remote-SSH session rebuilt under a kernel leaves its forwards behind: the
    listener on the user's own machine stays bound to the port and pipes it to a
    session that has gone. The editor asked to forward that port considers the
    job done and answers yes, and nothing is ever served. So the first address
    is abandoned, the scene moves to a port nothing is standing on, and the
    editor is asked once more — which is the whole of the repair, because the
    number was the whole of the fault.
    """
    from cavitas.studio import reach

    monkeypatch.setenv("SSH_CONNECTION", "10.0.0.2 51000 10.0.0.9 22")
    monkeypatch.setattr(reach, "FIRST_FETCH", 0.1)
    monkeypatch.setattr(reach, "SECOND_FETCH", 5.0)
    # The editor accepts both addresses, because it always does -- it reports
    # that it issued the open. Only the second is actually served, which is what
    # a port with a stale listener in front of it and one without look like.
    asked = _editor_that(lambda url: len(asked) < 2 or _fetch(url), monkeypatch)
    viewer = View(_framework())
    started_on = viewer.open_link(None)

    reply = viewer._link_reply(None)
    try:
        assert len(asked) == 2, "the first address is abandoned, not retried"
        assert len({started_on, *asked}) == 3, "two fresh ports, neither the one it started on"
        assert reply["url"] == asked[1] == viewer._link.url
        assert reply["delivered"] is True
        assert reply["moved"] is True
        assert "reachable" not in reply, "the window reached it in the end"
    finally:
        viewer._link.stop()


@pytest.mark.heavy
def test_an_address_neither_route_reached_says_so_and_carries_what_to_do(monkeypatch) -> None:
    """What the button wears when nothing on this side can fix it.

    Reported rather than papered over: the alternative is the blank window this
    check exists to end. The advice travels with it because Python is the side
    that knows which routes were tried, and the panel shows it on the control
    that was pressed.
    """
    from cavitas.studio import reach

    monkeypatch.setenv("SSH_CONNECTION", "10.0.0.2 51000 10.0.0.9 22")
    monkeypatch.setattr(reach, "FIRST_FETCH", 0.1)
    monkeypatch.setattr(reach, "SECOND_FETCH", 0.1)
    asked = _editor_that(lambda _url: True, monkeypatch)
    viewer = View(_framework())

    reply = viewer._link_reply(None)
    try:
        assert len(asked) == 2, "both routes are tried before giving up"
        assert reply["reachable"] is False
        assert reply["delivered"] is True, "a window was opened; it just cannot reach this"
        port = viewer._link.port
        assert f"-L {port}:127.0.0.1:{port}" in reply["tunnel"]
        assert reply["advice"], "a refusal names what to do about it"
        assert all(isinstance(line, str) and line for line in reply["advice"])
    finally:
        viewer._link.stop()
