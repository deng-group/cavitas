"""Every machine's device profile, kept once for every viewer on it.

A profile says how a machine's GPU draws points fastest (``spec/rendering/device-profile.md``):
for each view kind and tile fill, the tiles a workgroup and the pixel writer the device test
measured. A page measures it, sends it here, and every page Python opens afterwards carries
all of them; the page uses the one whose key names the device it runs on.

The file is ``~/.config/cavitas/devices.json``, or ``$CAVITAS_DEVICES``. A profile only
changes speed, never a picture, so a missing or unreadable file costs nothing but the
measuring again.
"""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from typing import Any

VIEW_KINDS = ("ortho:whole", "ortho:cut", "perspective:whole", "perspective:cut")
WRITERS = ("direct", "guarded", "local")


def devices_file() -> Path:
    """Where the profiles are kept."""
    named = os.environ.get("CAVITAS_DEVICES")
    return Path(named).expanduser() if named else Path.home() / ".config" / "cavitas" / "devices.json"


def refusal(profile: Any) -> str | None:
    """Why ``profile`` is not one, by name, or None where it is."""
    if not isinstance(profile, dict) or profile.get("version") != 1:
        return "a device profile is a mapping with version 1"
    if not isinstance(profile.get("device"), str) or not profile["device"]:
        return "a device profile names its device"
    entries = profile.get("entries")
    if not isinstance(entries, list):
        return "a device profile lists its entries"
    for entry in entries:
        if not isinstance(entry, dict):
            return "each entry of a device profile is a mapping"
        if entry.get("view") not in VIEW_KINDS:
            return f"an entry's view is one of {', '.join(VIEW_KINDS)}"
        if entry.get("writer") not in WRITERS:
            return f"an entry's writer is one of {', '.join(WRITERS)}"
        batch, fill = entry.get("batch"), entry.get("fill")
        if not isinstance(batch, int) or not 1 <= batch <= 64 or batch & (batch - 1):
            return "an entry's batch is a power of two from 1 to 64"
        if not isinstance(fill, (int, float)) or not fill > 0:
            return "an entry's fill is a positive number"
    return None


def profiles() -> dict[str, dict[str, Any]]:
    """Every kept profile by device; a profile the file holds that is not one is left out."""
    try:
        held = json.loads(devices_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(held, dict):
        return {}
    return {device: profile for device, profile in held.items() if refusal(profile) is None and profile["device"] == device}


def keep(profile: Any) -> Path:
    """Keep ``profile`` in place of the device's earlier one; written whole, so a reader never sees half."""
    reason = refusal(profile)
    if reason is not None:
        raise ValueError(reason)
    path = devices_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    held = profiles() | {profile["device"]: profile}
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False, suffix=".tmp") as out:
        json.dump(held, out, indent=1)
    Path(out.name).replace(path)
    return path


def boot_script() -> str:
    """The profiles as a page's opening global, for the page to find its own."""
    encoded = json.dumps(profiles(), separators=(",", ":")).replace("</", "<\\/")
    return f"<script>window.__CAVITAS_DEVICES__={encoded};</script>"


def device_request(request: dict[str, Any]) -> dict[str, Any]:
    """A page's measured profile, kept: the answer to its ``device`` question."""
    try:
        path = keep(request.get("profile"))
    except (ValueError, OSError) as error:
        return {"id": request.get("id"), "ok": False, "error": str(error)}
    return {"id": request.get("id"), "ok": True, "path": str(path)}
