"""The three components and the core import one way only (spec/library/components.md)."""

import ast
import importlib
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
