"""The state message the page reports and the settings message it is sent: its version, its check, and the key its record is kept under."""

from __future__ import annotations

from typing import Any, Mapping


#: The shape of the message the page sends. Bumped when a field's meaning
#: changes, so a page cached from an older wheel is refused rather than misread.
PANEL_STATE_VERSION = 2

#: Where the browser keeps everything the viewer remembers. Named here because
#: both halves of the storage bridge in `frame_scripts` have to agree on it, and the page's
#: own half is compiled into the bundle. See `web/src/state/storage.ts`.
STATE_KEY = "cavitas:viewer-state:v3"


def _settings_message(message: Mapping[str, Any]) -> dict[str, Any]:
    """The part of a ``settings`` message the page reads: the patch, and what goes beside it."""
    return {key: message[key] for key in ("patch", "anchor", "pane") if key in message}


def _validate(payload: Any) -> dict[str, Any] | None:
    """Accept one reported state, or nothing at all if it is not one."""
    if not isinstance(payload, Mapping):
        return None
    if int(payload.get("version", 0)) != PANEL_STATE_VERSION:
        return None
    poses = payload.get("poses")
    if not isinstance(poses, Mapping):
        return None
    if "framePoses" in payload and not isinstance(payload["framePoses"], Mapping):
        return None
    return dict(payload)
