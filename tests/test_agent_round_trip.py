"""The agent channel's round trip against a real headless page, on the ALF cell and the sample MOF.

Each verb goes through the hub to the served page and back: open (viewing), set camera and frame, select, a human's
click coming back to `watch` as the Selection of the atom clicked, annotate, shot, check and signoff.
"""

import json
import os
import queue
import struct
import threading
import time
import warnings
from pathlib import Path

import pytest

pytestmark = pytest.mark.slow

REPO = Path(__file__).resolve().parents[1]
CASES = {"alf-cell": REPO / "tests/data/Al_0co2_empty.cif", "sample-mof": REPO / "sample_data/Al_0co2-1.cif"}
BAND = 9190

ON_SCREEN = """(points) => {
  const host = document.querySelector('.viewer-host').getBoundingClientRect();
  return points.map((point) => { const at = window.cavitas.renderer().project(point); return [host.left + at.x, host.top + at.y]; });
}"""


@pytest.fixture
def channel(monkeypatch, tmp_path):
    from cavitas.agent import hub
    from cavitas.studio import session

    worker = int(os.environ.get("PYTEST_XDIST_WORKER", "gw0")[2:] or 0)
    monkeypatch.setattr(session, "DEFAULT_LINK_PORT", BAND + 4 * (worker % 2))
    monkeypatch.setenv("CAVITAS_AGENT_DIR", str(tmp_path / "agent"))
    monkeypatch.setenv("CAVITAS_SIGNOFFS", str(tmp_path / "signoffs"))
    interpreter = hub.Interpreter()
    monkeypatch.setattr(hub, "_INTERPRETER", interpreter)
    yield interpreter
    interpreter.stop()


def off_main(work):
    """Run ``work`` off the main thread, as the hub does, and hand back its value or its exception."""
    box = {}

    def run():
        try:
            box["value"] = work()
        except BaseException as failure:  # noqa: BLE001
            box["error"] = failure

    thread = threading.Thread(target=run)
    thread.start()
    thread.join(300)
    if "error" in box:
        raise box["error"]
    return box["value"]


@pytest.mark.parametrize("case", sorted(CASES))
def test_the_round_trip_through_the_verbs(chromium, own_driver, channel, tmp_path, case, capsys):
    from playwright.sync_api import sync_playwright

    import cavitas
    from cavitas.agent import cli

    warnings.simplefilter("ignore")
    view = cavitas.View(str(CASES[case]), title=case, cavities=False)
    view.serve(port=0)
    try:
        with sync_playwright() as driver:
            browser = driver.chromium.launch(args=["--use-gl=angle", "--enable-unsafe-swiftshader"])
            page = browser.new_context(viewport={"width": 1360, "height": 800}).new_page()
            page.goto(view.url)
            page.wait_for_selector("canvas", timeout=60_000)
            page.evaluate("async () => await window.cavitas.ready()")
            deadline = time.monotonic() + 20
            while not view.agent.describe()["pages"] and time.monotonic() < deadline:
                time.sleep(0.05)

            state = off_main(lambda: cli.call(case, "view.state"))
            assert state["view"] == view.instance_id and state["sites"] == 104 and len(state["run"]) == 64

            off_main(lambda: cli.call(case, "view.set", {"frame": 0, "camera": {"angles": [30, -20, 0], "zoom": 1.3},
                                                          "settings": {"stickRadius": 0.2}}))
            after = off_main(lambda: cli.call(case, "view.state"))
            assert [round(angle) for angle in after["camera"]["angles"]] == [30, -20, 0]
            assert after["settings"]["stickRadius"] == 0.2

            # The same route takes View's typed keywords by their Python names, and refuses one it lacks by name.
            took = off_main(lambda: view.agent.set(atom_scale=0.42, camera_view="z"))
            assert took["applied"] == ["atom_scale", "camera_view"]
            assert off_main(lambda: cli.call(case, "view.state"))["settings"]["atomScale"] == 0.42
            with pytest.raises(Exception, match="no keyword is called border_colour"):
                off_main(lambda: view.agent.set(border_colour="red"))
            assert any(entry["python"] == "cavity_overrides" for entry in off_main(view.agent.keywords))

            off_main(lambda: cli.call(case, "view.show", {"selections": ["3", "5+1,0,0"], "mode": "frame"}))
            shown = off_main(lambda: cli.call(case, "view.state"))["selection"]
            assert [(atom["site"], atom["image"]) for atom in shown] == [(3, [0, 0, 0]), (5, [1, 0, 0])]

            events: queue.Queue = queue.Queue()
            session = cli.sessions()[0]
            threading.Thread(target=cli._follow, args=(session, f"events?view={view.instance_id}", events),
                             daemon=True).start()
            time.sleep(0.5)
            home = page.locator(".panel-home")
            if home.is_visible():
                home.click()
            page.locator('nav[aria-label="Panel sections"] button:has-text("Selection")').click()
            screen = page.evaluate(ON_SCREEN, [list(map(float, site)) for site in view.structure.cart_coords])
            aimed = None
            for site, (x, y) in enumerate(screen):
                page.mouse.click(x, y)
                page.wait_for_timeout(200)
                if [int(row.get_attribute("data-site")) for row in page.query_selector_all("ol [data-site]")] == [site]:
                    aimed = site
                    break
            assert aimed is not None
            last = None
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                try:
                    last = json.loads(events.get(timeout=1))
                except queue.Empty:
                    continue
                if last.get("selections") and last["selections"][0]["site"] == aimed:
                    break
            assert last["event"] == "selection.changed"
            assert [{key: atom[key] for key in ("run", "frame", "site")} for atom in last["selections"]] == [
                {"run": state["run"], "frame": 0, "site": aimed}]

            off_main(lambda: cli.call(case, "view.annotate", {"atom_text": {"sites": [aimed]}}))
            png = off_main(lambda: view.agent.capture((640, 480)))
            assert png[:8] == b"\x89PNG\r\n\x1a\n" and struct.unpack(">II", png[16:24]) == (640, 480)

            options = __import__("argparse").Namespace(command="check", view=case, path=None, names=None)
            capsys.readouterr()
            assert off_main(lambda: cli.run(options)) == 0
            assert isinstance(json.loads(capsys.readouterr().out.splitlines()[-1])["findings"], list)

            written = off_main(lambda: cli.call(case, "signoff.record", {"decision": "accept", "note": "round trip"}))
            record = json.loads(Path(written["path"]).read_text())
            assert record["run"] == state["run"] and record["view"]["selection"] == last["selections"]
            browser.close()
    finally:
        view.stop()
