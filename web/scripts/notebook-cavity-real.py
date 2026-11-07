"""Reproduce the user's exact 55i cells in a real JupyterLab/widget, without editing Research."""
from __future__ import annotations

import argparse
import importlib.util
import io
import json
import os
import sys
import time
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
NOTEBOOK = Path(os.environ["CAVITAS_NOTEBOOK"])  # the notebook to open, which this check does not ship
spec = importlib.util.spec_from_file_location("transport_notebook_helpers", ROOT / "tests/test_transport_notebook.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)

parser = argparse.ArgumentParser()
parser.add_argument("mode", choices=["main", "branch"])
parser.add_argument("--seconds", type=int, default=45)
parser.add_argument("--port", type=int, default=9870)
parser.add_argument("--tag")
parser.add_argument("--remembered-auto", action="store_true")
parser.add_argument("--cavity-panel", action="store_true")
parser.add_argument("--gpu", action="store_true")
parser.add_argument("--press-find", action="store_true")
parser.add_argument("--rounds", type=int, default=0)
args = parser.parse_args()
out = ROOT / ".scratch/real-notebook" / (args.tag or args.mode)
out.mkdir(parents=True, exist_ok=True)
os.chdir(out)  # Jupyter's collaboration database belongs with this scratch run.
source_root = ROOT / ".scratch/main393" if args.mode == "main" else ROOT
original = json.loads(NOTEBOOK.read_text())
first = "".join(original["cells"][0]["source"]).replace('Path("..").resolve()', f"Path({str(NOTEBOOK.parent.parent)!r}).resolve()")
instrument = '''
import sys, json, time, threading
from pathlib import Path
sys.path.insert(0, SOURCE_ROOT)
import cavitas
assert Path(cavitas.__file__).resolve().is_relative_to(Path(SOURCE_ROOT)), cavitas.__file__
_trace_lock = threading.Lock()
def _trace(**values):
    with _trace_lock:
        with open(TRACE_PATH, "a") as output:
            output.write(json.dumps({"time": time.time(), "thread": threading.current_thread().name, **values}, default=str) + "\\n")
_trace(event="import", file=cavitas.__file__)
from cavitas.studio.view_search import SceneSearch
_search_request = SceneSearch.search_request
def _traced_search(self, request):
    _trace(event="search-start", request=dict(request))
    answer = _search_request(self, request)
    if request.get("track") and answer.get("ok"):
        Path(FINAL_PATH).write_text(json.dumps(answer["document"]["frames"]["cavityTrack"], sort_keys=True))
        Path(FINAL_DOCUMENT_PATH).write_text(json.dumps(answer["document"]))
    if HOLD_PREFIX and request.get("prefetch", [None])[0] == 0:
        _trace(event="prefix-held", request=dict(request))
        while not Path(RELEASE_PATH).exists():
            time.sleep(0.01)
    from cavitas.studio import cavity_track
    pool = cavity_track._pool
    _trace(event="search-end", request=dict(request), ok=answer.get("ok"), error=answer.get("error"),
           seconds=answer.get("seconds"), cavities=len(self.document.get("cavities", ())),
           pool=type(pool).__name__, workers=list(getattr(pool, "_processes", {}) or {}))
    return answer
SceneSearch.search_request = _traced_search
_redisplay = cavitas.View._redisplay
def _traced_redisplay(self):
    _trace(event="redisplay")
    return _redisplay(self)
cavitas.View._redisplay = _traced_redisplay
_view_init = cavitas.View.__init__
def _traced_view(self, *values, **options):
    _view_init(self, *values, **options)
    globals()["_real_view"] = self
    _trace(event="view-built", cavities_argument=options.get("cavities"), style=self.document.get("style"),
           cavities=len(self.document.get("cavities", ())), frames=self.document.get("frames", {}).get("count"),
           analysis=self.analysis is not None)
    Path(DOCUMENT_PATH).write_text(json.dumps(self.document))
cavitas.View.__init__ = _traced_view
'''.replace("SOURCE_ROOT", repr(str(source_root))).replace("TRACE_PATH", repr(str(out / "kernel.jsonl"))).replace("FINAL_DOCUMENT_PATH", repr(str(out / "final-document.json"))).replace("DOCUMENT_PATH", repr(str(out / "scene.json"))).replace("FINAL_PATH", repr(str(out / "final-track.json"))).replace("HOLD_PREFIX", repr(args.rounds > 0)).replace("RELEASE_PATH", repr(str(out / "release-prefix")))
cells = [instrument + "\n" + first, "".join(original["cells"][1]["source"])]


def log(**values):
    text = json.dumps({"at": time.time(), **values}, default=str)
    print(text, flush=True)
    with (out / "browser.jsonl").open("a") as target:
        target.write(text + "\n")


def current_frame(page):
    for frame in reversed(page.frames):
        try:
            if frame.evaluate("() => Boolean(window.cavitas?.settings)"):
                return frame
        except Exception:
            pass
    return None


def red_pixels(data):
    picture = Image.open(io.BytesIO(data)).convert("RGB")
    pixels = picture.crop((60, 80, max(61, picture.width - 350), max(81, picture.height - 120)))
    return sum(r > 80 and r > 1.3 * g and r > 1.3 * b for r, g, b in pixels.getdata())


def sample(page, phase, turn):
    frame = current_frame(page)
    if not frame:
        log(phase=phase, turn=turn, frame=False)
        return None
    try:
        info = frame.evaluate('''() => {
          const api = window.cavitas;
          if (!window._readyHooked) {
            window._readyHooked = true;
            api.ready().then(() => {window._readyDone = true;});
          }
          const host = document.querySelector('.viewer-host');
          const settings = api.settings();
          return {frames: api.frames, points: api.points().length, ready: Boolean(window._readyDone),
            camera: api.renderer()?.getView(), drawn: host?.hasAttribute('data-drawn'),
            gpu: api.gpu(), lost: api.renderer()?.lost,
            backend: api.renderedBy(), cavityMode: settings.cavityMode,
            opacity: host ? getComputedStyle(host).opacity : null,
            find: settings.findCavitiesOnOpen, show: settings.showCavities,
            cut: settings.cut, box: settings.window,
            progress: [...document.querySelectorAll('[role=progressbar]')].map(node => ({
              label: node.getAttribute('aria-label'), value: node.getAttribute('aria-valuenow')})),
            text: document.body.innerText.slice(0, 1200)};
        }''')
        if turn in (0, 3, 7, 15, 30, args.seconds - 1):
            data = frame.locator("body").screenshot(timeout=10000)
            (out / f"{phase}-{turn}.png").write_bytes(data)
            info["red_pixels"] = red_pixels(data)
        log(phase=phase, turn=turn, **info)
        return frame
    except Exception as error:
        log(phase=phase, turn=turn, error=str(error))
        return None


def trace_events():
    path = out / "kernel.jsonl"
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []


def until(page, condition, timeout=30):
    began = time.monotonic()
    while time.monotonic() - began < timeout:
        if condition():
            return
        page.wait_for_timeout(50)
    raise AssertionError("real notebook condition did not become true")


def drawn_frame(page, timeout=30):
    began = time.monotonic()
    while time.monotonic() - began < timeout:
        frame = current_frame(page)
        try:
            if frame and frame.evaluate("() => window.cavitas.points().length > 0"):
                return frame
        except Exception as error:
            if not any(message in str(error) for message in ("Frame was detached", "Execution context was destroyed")):
                raise
        page.wait_for_timeout(50)
    raise AssertionError("the real widget never drew atom positions")


def regressions(page):
    for turn in range(args.rounds):
        gate = out / "release-prefix"
        gate.unlink(missing_ok=True)
        start = len(trace_events())
        helpers.run_cell(page, 1)
        page.locator(".jp-CodeCell").nth(1).locator(".jp-OutputArea").scroll_into_view_if_needed()
        live = drawn_frame(page)
        # Preserve the real first-preview redisplay; wait for it instead of
        # disabling PreviewKeeper as performance-only notebook fixtures do.
        until(page, lambda: any(event["event"] == "redisplay" for event in trace_events()[start:]), 20)
        opening = time.monotonic()
        while True:
            live = current_frame(page)
            if live is None:
                assert time.monotonic() - opening < 15, "the redisplayed widget never became available"
                page.wait_for_timeout(50)
                continue
            try:
                live.wait_for_function("() => window.cavitas.points().length > 0")
                live.evaluate("() => window.cavitas.setPanel(true)")
                find = live.locator('button:has-text("Find cavities")').first
                if not find.is_visible():
                    home = live.locator('.panel-home')
                    if home.is_visible():
                        home.click()
                    live.locator('.panel-pane nav button:has-text("Cavities")').click()
                break
            except Exception as error:
                if "Frame was detached" not in str(error) or time.monotonic() - opening > 15:
                    raise
                page.wait_for_timeout(50)
        if not live.evaluate("() => window.cavitas.settings().findCavitiesOnOpen"):
            live.locator('button:has-text("Find cavities")').first.click()
        until(page, lambda: any(event["event"] == "prefix-held" for event in trace_events()[start:]), 60)
        live = drawn_frame(page)
        live.wait_for_selector('.buffering-badge[data-buffering] [data-ring="progress"]')
        assert live.locator('.buffering-badge[data-buffering]').count() == 1
        ring = live.locator('.buffering-badge[data-buffering] [role=progressbar]')
        assert ring.get_attribute("aria-valuemax") == "80"
        assert ring.get_attribute("aria-valuenow") == "0"
        live.locator('.buffering-badge[data-buffering]').hover()
        card = live.get_by_role("dialog", name="Loading details")
        assert "Cavities: 0 of 80 frames searched" in card.inner_text()
        for at in (37, 79, 0):
            live.evaluate("at => window.cavitas.setFrame(at)", at)
            live.wait_for_function("at => document.querySelector('[role=slider][aria-valuenow]')?.getAttribute('aria-valuenow') === String(at + 1)", arg=at)
            assert live.evaluate("() => window.cavitas.points().length") >= 243
        before = live.locator('[role=slider][aria-valuenow]').first.get_attribute('aria-valuenow')
        live.locator('button[aria-label="Play frames (space)"]').click()
        live.wait_for_function("before => document.querySelector('[role=slider][aria-valuenow]')?.getAttribute('aria-valuenow') !== before", arg=before)
        live.locator('button[aria-label="Stop playback (space)"]').click()
        assert sample(page, "held-real-round", 7) is not None
        assert red_pixels((out / "held-real-round-7.png").read_bytes()) > 10, "the real widget canvas must contain atoms before the first batch returns"
        assert not any(event["event"] == "search-end" and event.get("request", {}).get("prefetch", [None])[0] == 0 for event in trace_events()[start:])
        gate.write_text("release")
        until(page, lambda: any(event["event"] == "search-end" and event.get("request", {}).get("track") for event in trace_events()[start:]), 90)
        live = drawn_frame(page)
        live.wait_for_function("() => !document.querySelector('.buffering-badge[data-buffering]')", timeout=30000)
        pools = [event["pool"] for event in trace_events()[start:] if event["event"] == "search-end" and event.get("request", {}).get("prefetch")]
        assert pools and set(pools) <= {"ProcessPoolExecutor", "FramePool"}, pools
        log(event="real-regression-pass", round=turn + 1, frames=80, points=live.evaluate("() => window.cavitas.points().length"))


with helpers.Lab(out, args.port, cells), sync_playwright() as driver:
    flags = os.environ.get("CHROME_ARGS", "--use-angle=vulkan --enable-features=Vulkan,VulkanFromANGLE --ignore-gpu-blocklist --enable-gpu").split() if args.gpu else helpers.SWIFTSHADER
    browser = driver.chromium.launch(args=flags)
    context = browser.new_context(viewport={"width": 1400, "height": 1000})
    if args.remembered_auto:
        memory = {"version": 4, "enabled": True, "settings": {"findCavitiesOnOpen": True}, "scenes": {}}
        if args.cavity_panel:
            memory["settings"]["panelOpen"] = True
            memory["place"] = "cavities"
        context.add_init_script("if(window===window.top) { try { localStorage.setItem('cavitas:viewer-state:v3', "
                                + json.dumps(json.dumps(memory)) + "); } catch {} }")
    page = context.new_page()
    page.on("pageerror", lambda error: log(event="pageerror", error=error.stack))
    page.on("console", lambda message: log(event="console", level=message.type, text=message.text)
            if message.type == "error" else None)
    context.route("**/frames/**", lambda route: route.abort())
    try:
        helpers.open_notebook(page, args.port)
        helpers.run_cell(page, 0)
        log(event="loaded-data", output=page.locator(".jp-OutputArea-output").all_text_contents())
        if args.rounds:
            regressions(page)
            browser.close()
            sys.exit(0)
        helpers.run_cell(page, 1)
        page.locator(".jp-CodeCell").nth(1).locator(".jp-OutputArea").scroll_into_view_if_needed()
        for turn in range(args.seconds if args.remembered_auto and not args.press_find else 10):
            sample(page, "exact-opening-auto" if args.remembered_auto else "exact-clean", turn)
            page.wait_for_timeout(1000)
        frame = current_frame(page)
        if not frame:
            raise RuntimeError("exact cell produced no widget viewer")
        if args.press_find:
            frame.evaluate("() => window.cavitas.setPanel(true)")
            frame.locator('.panel-pane nav button:has-text("Cavities")').click()
            frame.locator('button:has-text("Find cavities")').first.click()
        if args.press_find or not args.remembered_auto:
            if not args.press_find:
                frame.evaluate("() => window.cavitas.setSettings({findCavitiesOnOpen: true})")
            for turn in range(args.seconds):
                live = sample(page, "manual-find" if args.press_find else "auto-enabled", turn)
                if args.press_find and live and turn in (1, 3, 5):
                    at = {1: 37, 3: 79, 5: 0}[turn]
                    live.evaluate("at => window.cavitas.setFrame(at)", at)
                    log(event="seek-during-follow", frame=at, points=live.evaluate("() => window.cavitas.points().length"))
                if args.press_find and live and turn == 7:
                    badge = live.locator('.buffering-badge[data-buffering]')
                    if badge.count():
                        badge.hover()
                        log(event="loading-card", text=live.get_by_role("dialog", name="Loading details").inner_text())
                page.wait_for_timeout(1000)
        # Re-run the exact unmodified expression with the device preference now remembered.
        helpers.run_cell(page, 1)
        page.locator(".jp-CodeCell").nth(1).locator(".jp-OutputArea").scroll_into_view_if_needed()
        for turn in range(15):
            sample(page, "exact-remembered", turn)
            page.wait_for_timeout(1000)
        page.screenshot(path=str(out / "notebook.png"), full_page=True)
    finally:
        (out / "release-prefix").write_text("release")
        browser.close()
