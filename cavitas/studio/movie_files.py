"""Captured frames made into files: trimmed to what they draw, and assembled into a GIF, a WebM or an MP4 by an ffmpeg that can."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path
from typing import Any


#: Suffixes this writes, and what assembles each. A path with no suffix is a
#: directory of numbered frames, assembled by nobody -- which is the route out
#: when there is no ffmpeg and a GIF is not good enough.
FORMATS = {".gif": "pillow", ".webm": "ffmpeg", ".mp4": "ffmpeg"}

#: What each video format needs an encoder for, and the arguments it takes.
#:
#: Both need an ffmpeg on the path. The one playwright ships cannot assemble
#: either: it is built for recording playwright's own sessions, and it has no
#: PNG *decoder* and no numbered-file input at all -- only a pipe of raw
#: frames -- so it cannot read what this writes. Checked rather than assumed;
#: see :func:`_ffmpeg`.
CODECS = {".webm": ("libvpx", ["-c:v", "libvpx", "-b:v", "3M"]), ".mp4": ("libx264", [])}


def _trimmer() -> Any:
    """The trim, or a refusal naming what it needs.

    Asked for before the browser starts rather than after every frame is drawn,
    so a missing Pillow costs a second instead of the whole capture.
    """
    try:
        from PIL import Image  # noqa: F401
    except ImportError as missing:
        raise ImportError(
            "trimming the stills needs Pillow, which cavitas does not depend on. "
            "Install it with: pip install Pillow, or pass crop=False to keep the window's margin"
        ) from missing
    return _trim


def _trim(written: list[Path], *, transparent: bool, padding: int) -> tuple[tuple[int, int, int, int], tuple[int, int]] | None:
    """Cut every frame to the union of what they all draw, in place; return that box and the frames' size before the cut."""
    from PIL import Image, ImageChops

    box: tuple[int, int, int, int] | None = None
    for path in written:
        with Image.open(path) as frame:
            drawn = frame.convert("RGBA")
        if not transparent:
            ground = Image.new("RGBA", drawn.size, drawn.getpixel((0, 0)))
            drawn = ImageChops.difference(drawn, ground)
        found = drawn.getbbox()
        if found is None:
            continue
        box = found if box is None else (
            min(box[0], found[0]),
            min(box[1], found[1]),
            max(box[2], found[2]),
            max(box[3], found[3]),
        )
    if box is None:
        return None
    size = (0, 0)
    for path in written:
        with Image.open(path) as frame:
            width, height = frame.size
            frame.crop(
                (
                    max(0, box[0] - padding),
                    max(0, box[1] - padding),
                    min(width, box[2] + padding),
                    min(height, box[3] + padding),
                )
            ).save(path)
        size = (width, height)
    return box, size


def _write_gif(frames: list[Path], destination: Path, *, fps: float) -> None:
    from PIL import Image

    images = [Image.open(frame).convert("P", palette=Image.ADAPTIVE) for frame in frames]
    images[0].save(
        destination,
        save_all=True,
        append_images=images[1:],
        duration=max(1, round(1000.0 / fps)),
        loop=0,
        optimize=True,
    )


def _write_video(directory: Path, destination: Path, *, fps: float) -> None:
    codec, arguments = CODECS[destination.suffix.lower()]
    binary = _ffmpeg(codec)
    finished = subprocess.run(
        [
            binary,
            "-y",
            "-framerate",
            f"{fps:g}",
            "-i",
            str(directory / "frame-%05d.png"),
            # An odd pixel dimension is what most encoders refuse, and a canvas
            # is whatever size the caller asked for.
            "-vf",
            "pad=ceil(iw/2)*2:ceil(ih/2)*2",
            "-pix_fmt",
            "yuv420p",
            *arguments,
            str(destination),
        ],
        check=False,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    if finished.returncode:
        detail = finished.stderr.decode("utf-8", "replace").strip().splitlines()
        raise RuntimeError(
            f"{binary} could not write {destination.name}: {detail[-1] if detail else 'no reason given'}"
        )


def _ffmpeg(codec: str) -> str:
    """An ffmpeg that can do this job, or a refusal naming one that can.

    Two things are checked rather than assumed, because the ffmpeg most likely
    to be found here cannot do either: the encoder the format needs, and a PNG
    *decoder*, since PNG frames are what there is to read. Playwright's own
    build fails the second -- it takes a pipe of raw frames and nothing else --
    and a refusal that did not say so would send somebody looking for a bug in
    their frames.
    """
    for candidate in _candidates():
        if _supports(candidate, codec):
            return candidate
    raise FileNotFoundError(
        f"no ffmpeg on the path can assemble {codec} from PNG frames. Write a .gif instead, "
        "which needs only Pillow and nothing external, or give a path with no suffix to get the "
        "numbered frames and assemble them yourself -- or install ffmpeg"
    )


def _candidates() -> list[str]:
    """Every ffmpeg worth trying, most likely to work first."""
    found = shutil.which("ffmpeg")
    cache = Path.home() / ".cache" / "ms-playwright"
    shipped = [str(path) for path in sorted(cache.glob("ffmpeg-*/ffmpeg-*"), reverse=True) if path.is_file()]
    return ([found] if found else []) + shipped


def _supports(binary: str, codec: str) -> bool:
    return _lists(binary, "-encoders", codec) and _lists(binary, "-decoders", "png")


def _lists(binary: str, question: str, wanted: str) -> bool:
    try:
        answered = subprocess.run(
            [binary, "-hide_banner", question], capture_output=True, check=False, timeout=30
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return wanted.encode("ascii") in answered.stdout
