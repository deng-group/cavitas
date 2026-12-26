"""The decorator, what a command is given and may return, and how its job is stopped."""

import numpy as np
import pytest

from cavitas import feature
from cavitas.feature import BadCall, Cancelled, Job, Run, call, command

RUN = Run("run", 1, 4, ["O", "H"], np.zeros((3, 2, 3)), np.stack([np.eye(3)] * 3))


@pytest.fixture(autouse=True)
def no_commands(monkeypatch):
    monkeypatch.setattr(feature, "_commands", {})


def returned(given):
    @command
    def give(run, job):
        return given

    return call("give", RUN, Job(), {})


def test_a_command_is_called_by_name_with_the_run_and_its_parameters():
    @command
    def frames(run, job, scale, offset=0):
        return {"values": {"frames": [scale * frame + offset for frame in run.frames]}}

    assert call("frames", RUN, Job(), {"scale": 2}).values == {"frames": [8, 10, 12]}
    assert frames(RUN, Job(), 1)["values"]["frames"] == [4, 5, 6]
    with pytest.raises(BadCall, match="missing a required argument: 'scale'"):
        call("frames", RUN, Job(), {})
    with pytest.raises(BadCall, match='no command "angles" here; the commands are: frames'):
        call("angles", RUN, Job(), {})


def test_a_feature_keeps_a_name_of_its_own_and_a_later_definition_replaces_an_earlier():
    @command(name="msd")
    def first(run, job):
        return {"values": {"by": "first"}}

    @command(name="msd", feature="org.example.msd")
    def owned(run, job):
        return {"values": {"by": "owned"}}

    @command(name="msd")
    def second(run, job):
        return {"values": {"by": "second"}}

    assert call("msd", RUN, Job(), {}, "org.example.msd").values["by"] == "owned"
    assert call("msd", RUN, Job(), {}, "org.example.other").values["by"] == "second"


@pytest.mark.parametrize("given, kind", [
    (np.zeros(2, np.float16), "<f4"), (np.zeros(2), "<f8"), ([1, 2], "<i4"), ([True], "<u4"), (np.zeros(2, np.uint8), "<u4"),
    ([2**40], "<f8"), (np.zeros((2, 2), ">f4").T, "<f4"),
])
def test_arrays_become_the_kinds_a_page_has(given, kind):
    array = returned({"arrays": {"a": given}}).arrays["a"]
    assert array.dtype == np.dtype(kind) and array.flags.c_contiguous
    assert np.array_equal(array, given)


def test_an_array_in_a_layer_is_taken_out_and_values_are_plain():
    answer = returned({"layers": {"path": {"points": np.zeros((2, 3)), "radius": np.float64(0.5)}}, "values": {"mean": np.float32(1), "list": np.arange(2)}})
    assert answer.layers == {"path": {"points": {"space": "cartesian", "values": {"$array": "0"}}, "radius": 0.5}}
    assert answer.layer_arrays["0"].shape == (2, 3)
    assert answer.values == {"mean": 1.0, "list": [0, 1]}
    assert returned(None).values == {}


def test_a_layer_whose_array_holds_the_runs_frames_says_so():
    from cavitas import shapes

    answer = returned({"layers": {"speeds": shapes.atom_colors(np.zeros((3, 2)), range=(0, 1))}})
    channel = answer.layers["speeds"]["time"]["data"]["atomChannels"][0]
    assert channel["values"] == {"frames": {"$array": "0"}}
    assert answer.layer_arrays["0"].shape == (3, 2)


@pytest.mark.parametrize("given, said", [
    ({"plot": 1}, 'not the keys plot'), ([1], "not list"), ({"arrays": {"a": np.zeros(1, complex)}}, 'the array "a" is of complex128'),
    ({"arrays": {"a": [2**60]}}, "beyond 2\\^53"), ({"values": {"e": [1.0, float("nan")]}}, "values.e.1 is nan"), ({"values": {"e": object()}}, "values.e is <object"),
])
def test_what_a_page_cannot_hold_is_refused_by_name(given, said):
    with pytest.raises((TypeError, ValueError), match=said):
        returned(given)


def test_progress_is_thinned_and_the_last_is_always_told():
    told = []
    job = Job(lambda done, total: told.append(done))
    for done in range(1, 1001):
        job.progress(done, 1000)
    assert told[0] == 1 and told[-1] == 1000 and len(told) < 100


def test_a_cancelled_job_stops_the_function_past_its_own_error_handling():
    job = Job()

    @command
    def stubborn(run, job):
        for step in range(3):
            if step == 1:
                job.cancel()
            try:
                job.progress(step, 3)
            except Exception:
                pass
        return {"values": {"finished": True}}

    with pytest.raises(Cancelled):
        call("stubborn", RUN, job, {})
