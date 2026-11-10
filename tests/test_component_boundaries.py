"""The three components and the core import one way only (spec/library/components.md)."""

import ast
import importlib
import re
import sys
import warnings
from pathlib import Path

import pytest

PACKAGE = Path(__file__).resolve().parents[1] / "cavitas"


def _imports(path: Path) -> list[str]:
    """Every module a file imports, as an absolute dotted name."""
    package = ".".join(path.relative_to(PACKAGE.parent).with_suffix("").parts[:-1])
    found = []
    for node in ast.walk(ast.parse(path.read_text())):
        if isinstance(node, ast.ImportFrom):
            if node.level:
                base = package.split(".")[: len(package.split(".")) - node.level + 1]
                found.append(".".join(base + ([node.module] if node.module else [])))
            else:
                found.append(node.module or "")
        elif isinstance(node, ast.Import):
            found.extend(alias.name for alias in node.names)
    return found


def test_the_agent_never_imports_the_studio():
    for path in (PACKAGE / "agent").glob("*.py"):
        for module in _imports(path):
            assert not module.startswith("cavitas.studio"), f"{path.name} imports {module}"
            assert not module.startswith("cavitas.viewer"), f"{path.name} imports {module}"


def test_the_core_identity_imports_no_component():
    for module in _imports(PACKAGE / "identity.py"):
        assert not module.startswith(("cavitas.studio", "cavitas.agent", "cavitas.cavity")), module


def test_the_studio_supplies_everything_the_agent_needs():
    import cavitas  # noqa: F401 - importing the package is what supplies the channel
    from cavitas.agent import target

    assert all(target.need(name) for name in target.NEEDS)


@pytest.mark.parametrize("old, new", [
    ("cavitas.components.cavity", "cavitas.cavity.engine"),
    ("cavitas.viewer.web", "cavitas.studio.web"),
])
def test_a_retired_spelling_still_imports_and_says_what_replaced_it(old, new):
    for name in [name for name in sys.modules if name == old or name.startswith(old.rsplit(".", 1)[0])]:
        if name.startswith(("cavitas.components", "cavitas.viewer")):
            del sys.modules[name]
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        retired = importlib.import_module(old)
    if old == "cavitas.viewer.web":
        assert retired is importlib.import_module(new)
        assert importlib.import_module("cavitas.viewer") is importlib.import_module("cavitas.studio")
    else:
        assert retired.from_ase is importlib.import_module(new).from_ase
    assert any(issubclass(warning.category, DeprecationWarning) for warning in caught)


def test_importing_the_engine_loads_nothing_else_of_cavitas():
    """The engine is independently importable at run time, not only in its source (user, 2026-11-04)."""
    import subprocess

    probe = ("import sys, cavitas.cavity.engine; "
             "print(sorted(m for m in sys.modules if m.startswith('cavitas') and not m.startswith('cavitas.cavity.engine')))")
    loaded = subprocess.run([sys.executable, "-c", probe], capture_output=True, text=True, check=True).stdout.strip()
    assert loaded == "['cavitas', 'cavitas.cavity', 'cavitas.show']"  # show: the root's one eager name


def test_importing_the_package_root_loads_no_component():
    import subprocess

    probe = "import sys, cavitas; print(sorted(m for m in sys.modules if m.startswith('cavitas')))"
    assert subprocess.run([sys.executable, "-c", probe], capture_output=True, text=True, check=True).stdout.strip() == "['cavitas', 'cavitas.show']"


def test_the_settings_component_imports_no_other_component():
    """The settings component imports nothing of studio, cavity or agent; they import it (spec/settings/component.md)."""
    for module in _imports(PACKAGE / "settings.py"):
        assert not module.startswith("cavitas"), f"settings.py imports {module}"


def test_importing_the_settings_component_loads_nothing_else_of_cavitas():
    import subprocess

    probe = ("import sys, cavitas.settings; "
             "print(sorted(m for m in sys.modules if m.startswith('cavitas')))")
    loaded = subprocess.run([sys.executable, "-c", probe], capture_output=True, text=True, check=True).stdout.strip()
    assert loaded == "['cavitas', 'cavitas.settings', 'cavitas.show']"


# --- The engine never imports a cavity module (spec/engine/README.md, "The boundary"). ---

WEB = Path(__file__).resolve().parents[1] / "web"

_CAVITY_MARKERS = ("cavit", "region", "channel")

# Each pattern captures the module specifier in group 1.
_SPECIFIER_PATTERNS = (
    re.compile(r"""import\s*\(\s*['"]([^'"]+)['"]"""),  # import("./x")
    re.compile(r"""\bimport\b[^'"()]*?from\s*['"]([^'"]+)['"]"""),  # import ... from "./x" (incl. import type)
    re.compile(r"""\bimport\s+['"]([^'"]+)['"]"""),  # import "./x"
    re.compile(r"""\bexport\b[^'"()]*?from\s*['"]([^'"]+)['"]"""),  # export ... from "./x"
)


def _is_cavity_name(name: str) -> bool:
    lowered = name.lower()
    return any(marker in lowered for marker in _CAVITY_MARKERS)


def _strip_comments(source: str) -> str:
    """Blank out comments, keeping newlines, so match indexes keep their line numbers."""
    out = list(source)
    n = len(source)
    i = 0
    while i < n:
        ch = source[i]
        if ch in ('"', "'", "`"):
            i += 1
            while i < n:
                if source[i] == "\\":
                    i += 2
                    continue
                if source[i] == ch:
                    i += 1
                    break
                i += 1
        elif ch == "/" and i + 1 < n and source[i + 1] == "/":
            out[i] = out[i + 1] = " "
            i += 2
            while i < n and source[i] != "\n":
                out[i] = " "
                i += 1
        elif ch == "/" and i + 1 < n and source[i + 1] == "*":
            out[i] = out[i + 1] = " "
            i += 2
            while i < n and not (source[i] == "*" and i + 1 < n and source[i + 1] == "/"):
                if source[i] not in ("\n", "\r"):
                    out[i] = " "
                i += 1
            if i < n:
                out[i] = out[i + 1] = " "
            i += 2
        else:
            i += 1
    return "".join(out)


def _resolve_specifier(specifier: str, from_file: Path) -> Path | None:
    """Resolve a relative import specifier against a file; try .ts/.tsx/index.ts. Non-relative -> None."""
    if not (specifier.startswith("./") or specifier.startswith("../")):
        return None
    candidate = (from_file.parent / specifier).resolve()
    for attempt in (
        candidate,
        Path(f"{candidate}.ts"),
        Path(f"{candidate}.tsx"),
        candidate / "index.ts",
        candidate / "index.tsx",
    ):
        if attempt.is_file():
            return attempt
    return None


def _is_cavity_module(resolved: Path, src: Path) -> bool:
    try:
        rel = resolved.resolve().relative_to(src.resolve())
    except ValueError:
        return False  # outside the source root
    return any(_is_cavity_name(part) for part in rel.parts)


def _engine_boundary_offenses(src: Path, engine: Path) -> list[str]:
    """Every engine import that resolves to a cavity module, as "file:line: specifier" (deduped)."""
    offenses = []
    for path in sorted(engine.rglob("*")):
        if path.suffix not in (".ts", ".tsx"):
            continue
        stripped = _strip_comments(path.read_text())
        for pattern in _SPECIFIER_PATTERNS:
            for match in pattern.finditer(stripped):
                resolved = _resolve_specifier(match.group(1), path)
                if resolved and _is_cavity_module(resolved, src):
                    line = stripped[: match.start()].count("\n") + 1
                    offenses.append(f"{path.relative_to(src.parent)}:{line}: {match.group(1)}")
    return list(dict.fromkeys(offenses))


def test_the_engine_never_imports_a_cavity_module():
    src = WEB / "src"
    offenses = _engine_boundary_offenses(src, src / "engine")
    assert not offenses, "\n".join(offenses)


def test_the_engine_boundary_reports_every_import_kind(tmp_path):
    """Direct, type-only, re-export and dynamic imports of a cavity module are all reported."""
    src = tmp_path / "src"
    engine = src / "engine"
    viewer = src / "viewer"
    engine.mkdir(parents=True)
    viewer.mkdir()

    # The reverse edge, feature -> engine, is allowed and stays clean.
    (engine / "smoother.ts").write_text("export function smoother() {}\n")
    (viewer / "feature.ts").write_text('import { smoother } from "../engine/smoother";\n')
    assert _engine_boundary_offenses(src, engine) == []

    (viewer / "cavity-text.ts").write_text("export const x = 1;\n")
    (engine / "direct.ts").write_text('import { x } from "../viewer/cavity-text";\n')
    (engine / "type.ts").write_text('import type { X } from "../viewer/cavity-text";\n')
    (engine / "reexport.ts").write_text('export * from "../viewer/cavity-text";\n')
    (engine / "dynamic.ts").write_text('const load = import("../viewer/cavity-text");\n')

    offenses = _engine_boundary_offenses(src, engine)
    assert len(offenses) == 4, offenses
    for name in ("direct", "type", "reexport", "dynamic"):
        assert any(f"engine/{name}.ts:" in offense for offense in offenses), offenses
