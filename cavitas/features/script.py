"""A feature's script: one ES module that exports the feature, and the same text as a page can hold it.

A page that Python writes cannot import a file: a notebook's frame has no address of its own, and VS Code's allows scripts
written into the page alone. So the module's exports are taken off and one line hands them to the viewer
(``web/src/feature/page-script.ts``). Bundlers end a module with ``export { feature as default };`` and a person starts
a line with ``export default``; both are read, and no JavaScript is parsed.
"""

from __future__ import annotations

import json
import re

_LAST = re.compile(r"(?:^|[;}\s])(export\s*\{([^{}]*)\}\s*;?)\s*(?://[^\n]*\s*)*\Z")
_DEFAULT = re.compile(r"^export\s+default\b", re.MULTILINE)
_NAMED = re.compile(r"^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)", re.MULTILINE)
_ACTIVATE = re.compile(r"^export\s+(?:(?:async\s+)?function|const|let|var)\s+activate\b", re.MULTILINE)
_IMPORT = re.compile(r"""^(?:import\s*["'{*]|import\s+[\w$]|export\s*(?:\*|\{[^{}]*\})\s*(?:as\s+[\w$]+\s*)?from\b)""", re.MULTILINE)


def refusal(script: str, name: str) -> str | None:
    """Why ``script`` is no feature's script, or None where it is one."""
    if _IMPORT.search(script):
        return f'"{name}" imports another file; a feature\'s script is one file, so bundle what it uses into it'
    if _handed(script) is None:
        return f'"{name}" exports no feature: it needs export default {{ id, name, engineApi, activate }} or export function activate(api)'
    return None


def _handed(script: str) -> str | None:
    """What the script exports, as the object an ``import`` of it would give."""
    last = _LAST.search(script)
    if last is not None:
        for specifier in last.group(2).split(","):
            words = specifier.split()
            if words and words[-1] in ("default", "activate"):
                return f"{{ {words[-1]}: {words[0]} }}"
    if _DEFAULT.search(script):
        return "{ default: cavitasFeatureDefault }"
    return "{ activate }" if _ACTIVATE.search(script) else None


def for_page(script: str, address: str) -> str:
    """The module without its exports, and one line that hands them to the viewer under ``address``."""
    handed = _handed(script)
    last = _LAST.search(script)
    if last is not None:
        script = script[: last.start(1)] + script[last.end(1) :]
    script = _NAMED.sub("", _DEFAULT.sub("const cavitasFeatureDefault =", script, count=1))
    return f"{script}\n;window.__CAVITAS_FEATURE__({json.dumps(address)}, {handed});\n//# sourceURL={address}\n"
