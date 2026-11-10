"""JSON and human-readable output for the agent CLI."""
from __future__ import annotations
import json
from typing import Any


def printed(value: Any) -> None:
    """An answer on stdout, as one line of JSON."""
    print(json.dumps(value))

def _quoted(text: str) -> str:
    """A title in quotes, as both implementations print it."""
    return f"'{text}'"
