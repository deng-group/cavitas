"""Independent JSON Schema consumer for the proposed wire contract, not a View API."""
from copy import deepcopy
import json
from pathlib import Path

from jsonschema import Draft202012Validator
import pytest

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "cavitas/studio/assets"
FIXTURE = json.loads((ROOT / "web/scripts/layers-schema.fixture.json").read_text())


@pytest.fixture(scope="module")
def validator():
    schema = json.loads((ASSETS / "layers.schema.json").read_text())
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


def test_all_published_contracts_are_valid_json_schema():
    for path in ASSETS.glob("layers*.schema.json"):
        Draft202012Validator.check_schema(json.loads(path.read_text()))


def test_all_nine_primitives_round_trip(validator):
    description = FIXTURE["description"]
    validator.validate(description)
    assert len(description["time"]["data"]["primitives"]) == 9


@pytest.mark.parametrize("mutation", FIXTURE["invalidMutations"], ids=lambda m: m["label"])
def test_same_bad_payloads_are_refused(validator, mutation):
    description = deepcopy(FIXTURE["description"])
    target = description
    for key in mutation["path"][:-1]:
        target = target[key]
    target[mutation["path"][-1]] = mutation["value"]
    errors = list(validator.iter_errors(description))
    assert errors, mutation["label"]
    # anyOf errors contain branch context. Every shared bad field must be named.
    def messages(items):
        for error in items:
            yield ".".join(map(str, error.absolute_path)) + ": " + error.message
            yield from messages(error.context)
    assert mutation["field"] in "\n".join(messages(errors))


@pytest.mark.parametrize("mode", ["perFrame", "series"])
def test_pending_does_not_mean_empty(validator, mode):
    description = deepcopy(FIXTURE["description"])
    description["time"] = {"mode": mode, "frames": [None, {"primitives": []}]}
    validator.validate(description)


def test_python_reads_versioned_patch_and_operation_schemas():
    patch = json.loads((ASSETS / "layers-patch.schema.json").read_text())
    patch_validator = Draft202012Validator(patch)
    patch_validator.validate({"engineApi": "0.1.0", "window": None})
    assert not patch_validator.is_valid({"window": None})
    assert not patch_validator.is_valid({"engineApi": "0.1.0", "time": None})
    operation = json.loads((ASSETS / "layers-operation.schema.json").read_text())
    Draft202012Validator(operation).validate({"operation": "set", "id": "path", "description": FIXTURE["description"]})
