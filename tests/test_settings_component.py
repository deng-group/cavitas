"""The settings component read from Python: the built declaration, its doors and its ledger (spec/settings/component.md)."""

import pytest

from cavitas import settings
from cavitas.studio.style_arguments import STYLE_ARGUMENTS


def test_every_key_has_a_scope_a_place_and_a_python_name():
    keys = settings.keys()
    assert len(keys) > 40
    for key in keys:
        assert settings.scope(key) in {"figure", "opening", "live"}, key
        assert settings.place(key) in {"scene", "workspace", "machine"}, key
        assert settings.python_name(key), key


def test_which_keys_travel():
    assert settings.travels("atomScale") and settings.travels("repeat") and settings.travels("syncSettings")
    assert not settings.travels("panelWidth") and not settings.travels("ctrlScroll")
    assert not settings.travels("showCrossBonds")  # unknown here: the ledger passes it on as it came
    assert settings.travelling_keys() == [key for key in settings.keys() if settings.place(key) != "machine"]


def test_style_arguments_still_derive_from_the_one_declaration():
    names = settings.by_python_name()
    for python, key in STYLE_ARGUMENTS.items():
        assert names[python] == key
    assert names["margin"] == "imageMargin"


def test_a_record_is_applied_whole_or_refused_whole():
    good = settings.check({"atomScale": 0.7, "rendering": "matte", "cavityColorRange": [0.1, 0.9]})
    assert good.ok and good.values["atomScale"] == 0.7

    bad = settings.check({"atomScale": 0.7, "rendering": "glossy", "cavityTopK": "three", "cavityTopk": 3}, "agent")
    assert not bad.ok and bad.values == {}
    assert [refusal.key for refusal in bad.refused] == ["rendering", "cavityTopK", "cavityTopk"]
    with pytest.raises(settings.SettingsRefused, match=r"rendering: .*glossy"):
        bad.raise_if_refused()


@pytest.mark.parametrize("key, value", [
    ("atomScale", True),            # a boolean is not a number
    ("atomScale", float("nan")),
    ("cavityColorRange", [0.1, 2]),  # out of range
    ("cavityColorRange", [0.1]),
    ("light", [0, 0, 0]),
    ("polyhedraColor", "blue"),
    ("repeat", {"a": {"count": 0}}),
    ("repeat", {"a": {"count": 1.5}}),
    ("cut", {"distance": 1}),        # hkl is required
    ("axes", {"colour": "red"}),     # not a field
    ("showOutline", 1),
    ("cavityHidesBehind", "yes"),   # a nullable boolean: a type list in the schema
    ("periodicCavityOpacity", "half"),
])
def test_a_bad_value_is_refused_by_name(key, value):
    refusal = settings.check_value(key, value)
    assert refusal is not None and refusal.key == key and refusal.reason


@pytest.mark.parametrize("key, value", [
    ("polyhedraColor", None), ("polyhedraColor", "#4f9dde"), ("cut", None), ("cut", {"hkl": [1, 1, 0]}),
    ("repeat", {"a": {"count": 3, "mode": "positive"}, "b": {}, "c": {}}), ("axes", {"labels": "xyz"}),
    ("cavityHidesBehind", None), ("cavityHidesBehind", False), ("periodicCavityOpacity", 0.4),
    ("light", (24, 30)), ("cavityTopK", 3.0),
])
def test_a_good_value_passes(key, value):
    assert settings.check_value(key, value) is None


def test_an_unknown_key_is_kept_from_the_link_and_refused_from_a_hand():
    assert settings.check({"showCrossBonds": True}, "link").unknown == {"showCrossBonds": True}
    assert not settings.check({"showCrossBonds": True}, "panel").ok
    assert not settings.check(["atomScale"]).ok


def test_the_ledger_keeps_who_and_when_and_the_newest_wins():
    mac, cloud = settings.Ledger("mac-1", 1000), settings.Ledger("cluster", 1000)
    a = mac.set({"atomScale": 0.3}, "mac", "Jason", "panel", 2000)
    b = cloud.set({"atomScale": 0.9, "panelWidth": 500}, "cluster", "agent astra", "agent", 3000)
    assert mac.receive(b, 3100).applied == {"atomScale": 0.9}
    assert cloud.receive(a, 3100).applied == {}
    assert mac.values()["atomScale"] == cloud.values()["atomScale"] == 0.9
    why = mac.why("atomScale")
    assert why["record"]["by"] == "agent astra on cluster" and why["record"]["at"] == {"t": 3000, "c": 0, "peer": "cluster"}
    assert "panelWidth" not in mac.values()
    assert "panelWidth" not in cloud.outgoing()
    assert mac.why("fog") == {"key": "fog", "value": 1, "source": "default", "applied": True}


def test_the_ledger_passes_on_what_it_does_not_know_and_takes_nothing_from_a_bad_batch():
    mac = settings.Ledger("mac-1", 1000)
    at = {"t": 4000, "c": 0, "peer": "cluster"}
    report = mac.receive({"showCrossBonds": {"value": True, "at": at, "side": "cluster", "who": "x"},
                          "fog": {"value": 2, "at": at, "side": "cluster", "who": "x"}}, 4000)
    assert report.applied == {"fog": 2}
    assert [entry.key for entry in report.not_applied] == ["showCrossBonds"]
    assert mac.outgoing()["showCrossBonds"]["value"] is True

    report = mac.receive({"fog": {"value": 3, "at": {**at, "t": 5000}, "side": "f", "who": "x"},
                          "rendering": {"value": "glossy", "at": at, "side": "f", "who": "x"}}, 5000)
    assert [entry.key for entry in report.refused] == ["rendering"] and mac.values()["fog"] == 2
    with pytest.raises(settings.SettingsRefused):
        mac.set({"fog": "thick"}, "mac", "Jason", "panel")


def test_the_clock_matches_the_typescript_one():
    clock = settings.Clock("mac", 1000)
    a = clock.tick(1000)
    b = clock.tick(900)
    assert settings.stamp_key(b) > settings.stamp_key(a) and b == {"t": 1000, "c": 2, "peer": "mac"}
    clock.receive({"t": 5000, "c": 3, "peer": "cluster"}, 1000)
    assert clock.tick(1000) == {"t": 5000, "c": 5, "peer": "mac"}
