"""Selection spelling shared by shell verbs and app adapters."""
from __future__ import annotations
from typing import Any
from .errors import Refused


def atom(text: str) -> dict[str, Any]:
    """``SITE[@FRAME][+i,j,k]`` as an app's page takes a pick: ``{site, image}``, and ``frame`` where one is named."""
    bad = Refused(f'"{text}" is not SITE[@FRAME][+i,j,k], such as 12, 12@3 or 12@3+1,0,0', "cavitas select --help")
    head, plus, image = text.partition("+")
    site, at, frame = head.partition("@")
    try:
        cell = [int(value) for value in image.split(",")] if plus else [0, 0, 0]
        pick: dict[str, Any] = {"site": _whole(site), "image": cell}
        if at:
            pick["frame"] = _whole(frame)
    except ValueError:
        raise bad from None
    if len(cell) != 3:
        raise bad
    return pick

def _whole(text: str) -> int:
    if not text.isdigit():
        raise ValueError(text)
    return int(text)

def show_params(atoms: list[str], mode: str) -> dict[str, Any]:
    """``view.show`` as an app's page takes it: the picks, the mode, and the frame ``--mode frame`` moves to."""
    if mode not in ("highlight", "frame", "isolate"):
        raise Refused(f"view.show takes mode highlight, frame, isolate; not '{mode}'", "cavitas select --help")
    if mode == "isolate":
        raise Refused("isolate needs the page to hide every atom outside a selection, which it cannot yet",
                      "cavitas select SITE ... --mode highlight  # or --mode frame")
    picks = [atom(text) for text in atoms]
    frames = sorted({pick["frame"] for pick in picks if "frame" in pick})
    if len(frames) > 1:
        raise Refused(f"the page picks atoms on one frame at a time; these name frames {frames}",
                      "cavitas select SITE@FRAME ...  # one frame a call")
    params: dict[str, Any] = {"picked": [{"site": pick["site"], "image": pick["image"]} for pick in picks], "mode": mode}
    if mode == "frame" and frames:
        params["frame"] = frames[0]
    return params
