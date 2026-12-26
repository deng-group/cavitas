"""A feature's own Python as a wheel, made from the module that stands in its folder's ``python/`` (``spec/engine/extensions.md``)."""

from __future__ import annotations

import hashlib
import io
import zipfile
from base64 import urlsafe_b64encode
from pathlib import Path

from .bundle import Manifest, own_python


def own_wheel(folder: Path, manifest: Manifest) -> tuple[str, bytes] | None:
    """The name and the bytes of that module's wheel, or None where it does not stand in ``folder``."""
    held = own_python(folder, manifest)
    if not held:
        return None
    top = manifest.module.split(".")[0]
    version = manifest.version.split("-")[0].split("+")[0]
    info = f"{top}-{version}.dist-info"
    files = {path.relative_to(folder / "python").as_posix(): path.read_bytes() for path in held}
    files[f"{info}/METADATA"] = f"Metadata-Version: 2.1\nName: {top}\nVersion: {version}\n".encode()
    files[f"{info}/WHEEL"] = b"Wheel-Version: 1.0\nGenerator: cavitas\nRoot-Is-Purelib: true\nTag: py3-none-any\n"
    record = ""
    for name, data in files.items():
        digest = urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b"=").decode()
        record += f"{name},sha256={digest},{len(data)}\n"
    files[f"{info}/RECORD"] = f"{record}{info}/RECORD,,\n".encode()
    written = io.BytesIO()
    with zipfile.ZipFile(written, "w", zipfile.ZIP_DEFLATED) as wheel:
        for name, data in files.items():
            add(wheel, name, data)
    return f"{top}-{version}-py3-none-any.whl", written.getvalue()


def add(archive: zipfile.ZipFile, name: str, data: bytes) -> None:
    """Write one file, dated 1980, so that the same files make the same archive."""
    entry = zipfile.ZipInfo(name)
    entry.external_attr = 0o644 << 16
    archive.writestr(entry, data, zipfile.ZIP_DEFLATED)
