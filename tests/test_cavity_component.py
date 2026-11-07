"""The cavity engine imports nothing from the rest of cavitas."""

import ast
from pathlib import Path

COMPONENT = Path(__file__).resolve().parents[1] / "cavitas" / "cavity" / "engine"


def test_cavity_component_imports_nothing_from_the_rest_of_cavitas():
    for path in COMPONENT.glob("*.py"):
        for node in ast.walk(ast.parse(path.read_text())):
            if isinstance(node, ast.ImportFrom):
                assert node.level <= 1, f"{path.name} imports from outside the component: level {node.level}"
                assert not (node.module or "").startswith("cavitas"), f"{path.name} imports {node.module}"
            elif isinstance(node, ast.Import):
                assert not any(a.name.startswith("cavitas") for a in node.names), f"{path.name} imports cavitas"
