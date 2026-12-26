"""``cavitas install`` and ``cavitas feature``."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import author, store
from .bundle import Refused

VERBS = ("install", "feature")


def add_verbs(subparsers: argparse._SubParsersAction) -> None:
    install = subparsers.add_parser("install", help="install a feature from its zip", description=(
        "Install the feature in a zip, for the app and for notebooks. An installed feature can do anything you can do on "
        "this computer: it is not checked for what it does."))
    install.add_argument("zip", type=Path)
    feature = subparsers.add_parser("feature", help="the installed features, and writing one")
    verbs = feature.add_subparsers(dest="verb", required=True)
    listed = verbs.add_parser("list", help="the features installed here")
    listed.add_argument("--json", action="store_true")
    for verb, about in (("on", "turn a feature on"), ("off", "turn a feature off"), ("remove", "remove a feature, its Python included")):
        verbs.add_parser(verb, help=about).add_argument("id")
    new = verbs.add_parser("new", help="write a feature that runs as it is, in a folder of its name")
    new.add_argument("name")
    dev = verbs.add_parser("dev", help="run the feature in a folder, again whenever a file of it changes")
    dev.add_argument("folder", type=Path)
    dev.add_argument("structure", nargs="?", help="a structure or a run to open; an example run when left out")
    dev.add_argument("--port", type=int, default=0)
    pack = verbs.add_parser("pack", help="check the feature in a folder and write its zip")
    pack.add_argument("folder", type=Path)


def run(options: argparse.Namespace) -> int:
    try:
        if options.command == "install":
            print(said(store.install(options.zip)))
            return 0
        if options.verb == "dev":
            return author.dev(options.folder, options.structure, port=options.port)
        print(_answer(options))
    except (Refused, OSError) as refused:
        print(f"cavitas: {refused}", file=sys.stderr)
        return 2
    return 0


def said(feature: store.Installed) -> str:
    if feature.next:
        return f"{feature.name} {feature.next} is installed; it replaces {feature.version} once it has started in a viewer"
    return f"{feature.name} {feature.version} is installed"


def _answer(options: argparse.Namespace) -> str:
    match options.verb:
        case "list":
            held = store.installed()
            if options.json:
                return json.dumps([feature.as_dict() for feature in held])
            lines = [f"{feature.id}  {feature.next or feature.version}  {'on' if feature.on else 'off'}  {feature.name}" for feature in held]
            return "\n".join(lines) or "no feature is installed; cavitas install x.zip installs one"
        case "new":
            folder = author.new(options.name)
            return f"{folder}\ncavitas feature dev {folder}"
        case "pack":
            return str(author.pack(options.folder))
        case "remove":
            store.remove(options.id)
            return f"{options.id} is removed"
    store.turn(options.id, options.verb == "on")
    return f"{options.id} is {options.verb}"
