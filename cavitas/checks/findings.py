"""What a check reports: a named finding, and the atoms it is about as selections (``spec/rust/columns.md``)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from ..identity import Selection


@dataclass(frozen=True, slots=True)
class Finding:
    """One thing a check found, with the atoms that show it."""

    check: str
    severity: str
    message: str
    evidence: tuple[Selection, ...]

    def record(self) -> dict[str, Any]:
        """The agent channel's shape: ``{check, severity, message, evidence: [Selection]}``."""
        return {"check": self.check, "severity": self.severity, "message": self.message, "evidence": list(self.evidence)}

    def to_json(self) -> dict[str, Any]:
        return {**self.record(), "evidence": [selection.to_json() for selection in self.evidence]}
