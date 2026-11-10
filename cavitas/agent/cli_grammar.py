"""Argument grammar for the agent CLI; execution stays in cli.py."""
from __future__ import annotations
import argparse
from pathlib import Path
import json
from typing import Any

def add_verbs(subparsers: Any) -> None:
    """Every verb's parser, under the ``cavitas`` command line."""
    from .cli import common, VIEW_HELP, SELECTION_JSON, SELECTION_HELP
    def verb(name: str, help: str, description: str) -> argparse.ArgumentParser:
        parser = subparsers.add_parser(name, help=help, description=description,
                                       formatter_class=argparse.RawDescriptionHelpFormatter)
        if name not in ("check",):
            parser.add_argument("--view", "--pane", dest="view", help=VIEW_HELP)
        common(parser)
        return parser

    from .layers_cli import register
    register(verb)
    viewing = verb("viewing", "the views open on this machine and what each shows",
                   "Every view a cavitas session on this machine has open: its id, title, RunId, frame count and "
                   "sites, and, from its page, the frame on screen, the camera, the settings that differ from the "
                   "defaults, the human's selection and the frame card; and each cavitas app's windows, groups and "
                   "tabs (`state` is `viewing --json`).\n\n" + SELECTION_JSON +
                   "\nExit 0 whether or not anything is open.")
    viewing.add_argument("--json", action="store_true", help="one JSON object {views: [...]} instead of text")

    watch = verb("watch", "print the human's picks and frame changes as they happen",
                 "Blocks, printing one JSON line per event: {seq, event, view, frame, at} and, for "
                 "event \"selection.changed\", the human's picks as `selections` (" + SELECTION_JSON + ") "
                 "\"frame.changed\" is a move to another frame. Ends on Ctrl-C (exit 0), after the first event "
                 "with --once, or at --timeout (exit 4).")
    watch.add_argument("--once", action="store_true", help="exit after the first event")
    watch.add_argument("--timeout", type=float, help="seconds to wait before giving up (exit 4)")

    set_ = verb("set", "move the frame, the camera or settings of a view",
                "Moves the playhead, the camera, or panel settings on every page of the view, as a hand would. "
                "The camera values are those the frame card's `view` line writes.\n\nExample: cavitas set "
                "--frame 12 --camera-angles 30 -20 0 --settings '{\"stickRadius\": 0.2}'")
    set_.add_argument("--frame", type=int, help="the 0-based frame to stand on")
    set_.add_argument("--camera-angles", type=float, nargs=3, metavar=("X", "Y", "Z"), help="degrees")
    set_.add_argument("--camera-offset", type=float, nargs=3, metavar=("X", "Y", "Z"), help="angstroms")
    set_.add_argument("--camera-zoom", type=float, help="1 is the opening framing")
    set_.add_argument("--settings", type=json.loads, help="a JSON object of panel settings (camelCase keys, as "
                                                          "settings.schema.json names them)")
    set_.add_argument("--option", action="append", default=[], metavar="KEYWORD=VALUE",
                      help="one of View's typed keywords, as Python names it; VALUE is JSON, or else a string "
                           "(repeat it; `cavitas keywords` lists them all)")
    set_.add_argument("pairs", nargs="*", metavar="KEYWORD=VALUE", help="the same as --option, without the flag")
    keywords = verb("keywords", "list every keyword `cavitas set --option` takes",
                    "Every typed View keyword the page takes, with its kind, type, default and help: the same "
                    "names `cavitas.View(...)` and `view.agent.set(...)` take.")
    keywords.add_argument("--json", action="store_true", help="the full records rather than one line each")

    select = verb("select", "pick atoms on the human's screen",
                  "Shows the given atoms to the human as the Selection tab's picks, replacing theirs. "
                  + SELECTION_HELP + "\n\n--mode highlight picks them; frame also moves the playhead to their "
                  "frame; isolate is refused (the page cannot hide the other atoms yet).\n\n"
                  "Example: cavitas select 12 40@3+1,0,0 --mode frame")
    select.add_argument("atoms", nargs="*", metavar="SITE[@FRAME][+i,j,k]", help="atoms to pick (none clears)")
    select.add_argument("--mode", choices=("highlight", "isolate", "frame"), default="highlight")

    verb("selection", "what the human has picked in a view",
         "The atoms picked in the view, as {selections: [Selection]}. " + SELECTION_JSON)

    annotate = verb("annotate", "lay arrows, text or atom text over every picture of a view",
                    "The picture annotations cavitas.View and cavitas.stills take, each as JSON in the same "
                    "vocabulary: --arrows as arrows=, --text as text=, --atom-text as atom_text=. They are drawn "
                    "on every picture of the view from now on, `cavitas shot` included.\n\n"
                    "Example: cavitas annotate --atom-text '{\"sites\": [12, 40]}' --text '[{\"text\": \"CO2\", "
                    "\"sites\": [104, 105, 106]}]'")
    for flag in ("--arrows", "--text", "--atom-text"):
        annotate.add_argument(flag, type=json.loads, help="JSON, as the Python keyword takes it")

    covering = verb("covering", "list what stands in front of atoms, a part, shapes or a cavity in a view",
                    "Asks the view's page what is nearer the camera than the target where it overlaps the target's "
                    "footprint on the canvas, for the camera the page holds now (spec/figure/covering.md). Prints "
                    "JSON: covering (one record a covering atom, bond, shape or cavity marker, with pixels, fraction, "
                    "front_pixels and in_front), sites (the covering atoms' sites), target, camera, size.\n\n"
                    "A target is a site index, {\"site\": i, \"image\": [a, b, c]}, {\"sites\": [...]}, "
                    "{\"part\": NAME}, {\"shape\": INDEX | LABEL | \"all\"}, {\"cavity\": LABEL}, or a list of these."
                    "\n\nExample: cavitas covering --target '[240, 241, 242, {\"shape\": \"all\"}]' --margin 2")
    covering.add_argument("--target", type=json.loads, required=True, help="JSON: the target, as above")
    covering.add_argument("--margin", type=float, default=0, help="CSS pixels the target's footprint is grown by")
    covering.add_argument("--margin-angstrom", type=float, default=0, help="Å the target's footprint is grown by")

    shot = verb("shot", "an exact picture of a view as the human sees it",
                "Draws the view at the frame, camera, settings, selection and annotations its page holds, "
                "through the exact still path (cavitas.stills), and writes a PNG.\n\n"
                "Example: cavitas shot --size 1600x1200 -o view.png")
    shot.add_argument("--size", help="WIDTHxHEIGHT in CSS pixels (1200x900; the app's pane as it stands)")
    shot.add_argument("-o", "--output", type=Path, help="the PNG to write")
    shot.add_argument("out", nargs="?", type=Path, metavar="OUT.png", help="the same as -o")
    shot.add_argument("--window", action="store_true", help="the app's whole window, every pane as it shows them")

    check = verb("check", "run cavitas.checks on a view or a file",
                 "Findings as JSON: {findings: [{check, severity, message, evidence: [Selection]}]}. "
                 + SELECTION_JSON)
    target = check.add_mutually_exclusive_group()
    target.add_argument("--view", "--pane", dest="view", help="an open view (default: the only open view)")
    target.add_argument("path", nargs="?", type=Path, help="a structure or trajectory file instead of a view")
    check.add_argument("--names", nargs="+", help="only these checks")

    signoff = verb("signoff", "record a decision about a view, as JSON",
                   "Writes one JSON record: who, when, host, the decision and note, the RunId and source file, "
                   "the view as `cavitas viewing` reads it, and the findings the last `cavitas check` returned. "
                   "Written to --out, else to the config's `signoffs` directory ($CAVITAS_SIGNOFFS, or "
                   "cavitas.json's \"signoffs\", default ./cavitas-signoffs in the session's working directory). "
                   "Prints the path.\n\nExample: cavitas signoff --decision accept --note 'pose 3 is sound'")
    signoff.add_argument("--decision", required=True, help="what was decided, e.g. accept or reject")
    signoff.add_argument("--note", default="", help="why")
    signoff.add_argument("--out", type=Path, help="the JSON file to write")

    call_ = verb("call", "send any message by name",
                 "One message of spec/agent/channel.md, by name, with its params as JSON. A view.*, selection.*, "
                 "checks.* or signoff.* message goes to a view (--view); any other goes to the app (--app).\n\n"
                 "Example: cavitas call group.set '{\"distribution\": \"normalize\"}'")
    call_.add_argument("method", help="the message, such as view.state or app.windows")
    call_.add_argument("params", nargs="?", default="{}", help="its params as a JSON object ({})")



def _app_of(options: argparse.Namespace) -> int | None:
    return getattr(options, "app", None)


def common(parser: argparse.ArgumentParser) -> None:
    """``--app`` and ``--present``, which every verb takes."""
    from .cli import PRESENT_MODES
    parser.add_argument("--app", type=int, metavar="PID", help="the cavitas app to ask, when more than one runs "
                                                               "(`cavitas apps` lists them)")
    parser.add_argument("--present", choices=PRESENT_MODES, help="how the app presents itself for this command: pop "
                                                                 "brings it forward, quiet (an agent's default) never "
                                                                 "does, hidden keeps it off screen")
