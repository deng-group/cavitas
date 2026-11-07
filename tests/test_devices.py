"""Device profiles kept per machine (`spec/rendering/device-profile.md`)."""

from __future__ import annotations

import json

import pytest

from cavitas import devices


def profile(device: str = "intel | xe | - | Chrome 141", batch: int = 4) -> dict:
    return {"version": 1, "device": device, "measured": "2026-10-27T00:00:00Z", "entries": [
        {"view": "ortho:cut", "fill": 35.4, "batch": batch, "writer": "guarded", "batches": {}, "writers": {}},
    ]}


@pytest.fixture(autouse=True)
def kept_in(tmp_path, monkeypatch):
    monkeypatch.setenv("CAVITAS_DEVICES", str(tmp_path / "devices.json"))
    return tmp_path / "devices.json"


def test_a_kept_profile_replaces_its_device_and_keeps_the_others(kept_in):
    devices.keep(profile(batch=4))
    devices.keep(profile(device="nvidia | blackwell | - | Chrome 151", batch=8))
    devices.keep(profile(batch=2))
    held = devices.profiles()
    assert sorted(held) == ["intel | xe | - | Chrome 141", "nvidia | blackwell | - | Chrome 151"]
    assert held["intel | xe | - | Chrome 141"]["entries"][0]["batch"] == 2
    assert json.loads(kept_in.read_text())["nvidia | blackwell | - | Chrome 151"]["entries"][0]["batch"] == 8


@pytest.mark.parametrize("change, named", [
    ({"version": 2}, "version 1"),
    ({"device": ""}, "names its device"),
    ({"entries": [{"view": "ortho:side", "fill": 1, "batch": 1, "writer": "direct"}]}, "view is one of"),
    ({"entries": [{"view": "ortho:cut", "fill": 1, "batch": 3, "writer": "direct"}]}, "power of two"),
    ({"entries": [{"view": "ortho:cut", "fill": 0, "batch": 1, "writer": "direct"}]}, "fill is a positive"),
    ({"entries": [{"view": "ortho:cut", "fill": 1, "batch": 1, "writer": "fast"}]}, "writer is one of"),
])
def test_a_profile_that_is_not_one_is_refused_by_name(kept_in, change, named):
    answer = devices.device_request({"id": "7", "profile": profile() | change})
    assert answer["id"] == "7" and not answer["ok"] and named in answer["error"]
    assert not kept_in.exists()


def test_an_unreadable_file_holds_no_profile(kept_in):
    kept_in.write_text("{not json")
    assert devices.profiles() == {}
    kept_in.write_text(json.dumps({"someone else": profile()}))
    assert devices.profiles() == {}


def test_every_page_carries_the_profiles_and_cannot_be_closed_by_one(kept_in):
    devices.keep(profile(device="</script><b>"))
    script = devices.boot_script()
    assert script.startswith("<script>window.__CAVITAS_DEVICES__=") and script.count("</script>") == 1
    answer = devices.device_request({"id": "1", "profile": profile()})
    assert answer == {"id": "1", "ok": True, "path": str(kept_in)}
