"""The public layer verb, over the existing agent carrier."""
import json
from pathlib import Path


def register(verb):
    parser = verb("layers", "set, update or remove an engine layer", "The same accepted layer description as View(layers=...) and handle.layers.")
    parser.add_argument("operation", choices=("set", "update", "remove"))
    parser.add_argument("id", help="the layer's id within this view")
    parser.add_argument("payload", nargs="?", help="description or patch JSON file")


def run(options):
    from .cli import call, printed, _app_of
    from .errors import Refused
    params = {"operation": options.operation, "id": options.id}
    if options.operation != "remove":
        if not options.payload:
            raise Refused("a description or patch JSON file is required", "cavitas layers set ID DESCRIPTION.json")
        try:
            params["description" if options.operation == "set" else "patch"] = json.loads(Path(options.payload).read_text())
        except (OSError, ValueError) as error:
            raise Refused(str(error), "supply a readable JSON file") from error
    printed(call(options.view, "view.layers", params, app=_app_of(options)))
    return 0
