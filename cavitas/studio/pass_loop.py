"""A sequence's loop played as passes: ``loop_rest=``, ``loop_fade=``, ``loop_ease=`` and ``loop_cycle=``.

Each pass fades the guests (and their edges) and the cavity display in on the first frame, rests there, crosses the frames to the last, holds it, fades out, and the next pass begins with the next settings of the cycle applied while nothing of them is visible. The viewer plays it on the clock its play button drives (``web/src/state/pass-loop.ts``), so the button shows it playing and pauses it.

This writes the ``frames.loop`` block of the scene document and refuses, by name, a value it cannot play. See ``spec/rendering/pass-loop.md``.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from typing import Any

#: Figure settings that are resolved against the structure or rebuild the scene, and so are not cycled pass by pass.
NOT_CYCLED = ("window", "cut", "repeat")
#: Settings outside the figure scope that still only say what is drawn, so a pass may cycle them: the cavity names and the cavity display's opacity, which belong with the cavity display a pass switches to.
ALSO_CYCLED = ("label_cavities", "cavity_opacity")


def _seconds(name: str, value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
        raise ValueError(f"{name} must be a number of seconds, at least 0, not {value!r}")
    return float(value)


def _rest(value: Any) -> list[float]:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        held = _seconds("loop_rest", value)
        return [held, held]
    if isinstance(value, Sequence) and not isinstance(value, str) and len(value) == 2:
        return [_seconds("loop_rest's first entry", value[0]), _seconds("loop_rest's second entry", value[1])]
    raise ValueError(
        f"loop_rest must be the seconds held on the first and the last frame of each pass: one number for both, "
        f"or (first, last), not {value!r}"
    )


def cycled_keywords() -> dict[str, str]:
    """The keywords ``loop_cycle`` takes, and the setting each sets: the figure settings, which say what is drawn."""
    from .style_arguments import STYLE_ARGUMENTS, settings_schema

    rules = settings_schema()["properties"]
    taken = {}
    for name, key in STYLE_ARGUMENTS.items():
        if (rules[key].get("scope") == "figure" and name not in NOT_CYCLED) or name in ALSO_CYCLED:
            taken[name] = key
    return taken


def _cycle(value: Any) -> list[dict[str, Any]]:
    from .style_arguments import _refusal, settings_schema

    if isinstance(value, Mapping) or isinstance(value, str) or not isinstance(value, Sequence):
        raise ValueError(
            "loop_cycle must be a list of settings, one applied a pass, such as "
            '[{"show_cavities": False}, {"show_cavities": True, "cavity_mode": "regions"}], '
            f"not {value!r}"
        )
    keywords = cycled_keywords()
    rules = settings_schema()["properties"]
    patches = []
    for at, patch in enumerate(value):
        if not isinstance(patch, Mapping):
            raise ValueError(f"loop_cycle[{at}] must be a dict of settings, such as {{\"show_cavities\": True}}, not {patch!r}")
        written: dict[str, Any] = {}
        for name, setting in patch.items():
            if name not in keywords:
                raise ValueError(
                    f"loop_cycle[{at}] names {name!r}, which a pass cannot cycle; loop_cycle takes the keywords that "
                    f"say what is drawn: {', '.join(sorted(keywords))}"
                )
            key = keywords[name]
            rule = rules[key]
            kind = rule.get("type")
            if kind == "boolean" and not isinstance(setting, bool):
                raise ValueError(f"loop_cycle[{at}] {name} must be True or False, not {setting!r}")
            if kind in ("number", "integer") and (isinstance(setting, bool) or not isinstance(setting, (int, float))):
                raise ValueError(f"loop_cycle[{at}] {name} must be a number, not {setting!r}")
            refusal = _refusal(f"loop_cycle[{at}] {name}", setting, rule)
            if refusal:
                raise ValueError(refusal)
            written[key] = setting
        patches.append(written)
    return patches


def loop_document(
    *,
    rest: Any = None,
    fade: Any = None,
    ease: Any = False,
    cycle: Any = None,
    playback_mode: str = "loop",
) -> dict[str, Any] | None:
    """The ``frames.loop`` block for these keywords, or ``None`` when none of them asks for passes."""
    if rest is None and fade is None and not ease and cycle is None:
        return None
    if not isinstance(ease, bool):
        raise ValueError(f"loop_ease must be True or False, not {ease!r}")
    if playback_mode != "loop":
        raise ValueError(
            f"loop_rest, loop_fade, loop_ease and loop_cycle play a loop, and playback_mode={playback_mode!r} does not "
            "loop; leave playback_mode out or give playback_mode='loop'"
        )
    return {
        "rest": [0.0, 0.0] if rest is None else _rest(rest),
        "fade": 0.0 if fade is None else _seconds("loop_fade", fade),
        "ease": ease,
        "cycle": [] if cycle is None else _cycle(cycle),
    }
