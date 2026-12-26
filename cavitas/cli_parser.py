"""Command-line argument declarations, kept beside the dispatch entry."""
from __future__ import annotations

import argparse
from pathlib import Path
from .agent.app_cli import add_verbs as add_app_verbs
from .agent.cli import add_verbs as add_agent_verbs
from .features.cli import add_verbs as add_feature_verbs

def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="cavitas")
    subparsers = parser.add_subparsers(dest="command", required=True)
    view = subparsers.add_parser(
        "show",
        help="put structures on screen, locally or over SSH",
        description=(
            "One path is the single view. Several are a set to step through -- with --query "
            "saying what produced it -- or, when they are frames of one structure, a sequence "
            "played at --fps. Over SSH the page is served on a loopback port and the ssh -L "
            "line to reach it is printed; inside a batch job the reverse forward to the login "
            "node is attempted first, so the line a laptop types does not change. --link asks "
            "instead for an address that needs no forward: the editor opens one, and over "
            "plain SSH the page is served read-only, behind a secret path, on the address "
            "your ssh came in on."
        ),
    )
    view.add_argument("cif", type=Path, nargs="+", metavar="path", help="structure files to show")
    view.add_argument(
        "--cavities",
        action=argparse.BooleanOptionalAction,
        default=True,
        help="find and draw labelled cavities (on by default; --no-cavities draws the structure alone)",
    )
    view.add_argument("--bonding", type=Path, help="JSON Bonding file used by search and viewer")
    view.add_argument("--guest", help="size cavity detection to a guest such as CO2")
    view.add_argument(
        "--auto-guests",
        action="store_true",
        help="detect finite guest molecules and omit them from the cavity search",
    )
    view.add_argument(
        "--guest-start",
        type=int,
        help="treat this zero-based site index and every later site as guest atoms",
    )
    view.add_argument(
        "--mode",
        choices=("auto", "popup", "serve"),
        default="auto",
        help="how to show it; auto pops up a window locally and serves a page over SSH",
    )
    view.add_argument("--port", type=int, help="serve on this port (implies --mode serve)")
    view.add_argument(
        "--host",
        help="interface to serve on (default loopback, or the address --link decides)",
    )
    view.add_argument(
        "--link",
        action="store_true",
        help=(
            "serve the page at an address you can click. In an editor's terminal the editor "
            "forwards the port and opens it; over plain SSH the page is served read-only, "
            "behind a secret path, on the address your ssh came in on. Implies --mode serve"
        ),
    )
    view.add_argument(
        "--backend",
        choices=("auto", "native"),
        default="native",
        help="which engine finds the Voronoi vertices cavities are drawn from",
    )
    view.add_argument(
        "--query",
        help="what produced this set, such as 'margin < 0.2 A'; naming it makes several paths a set",
    )
    view.add_argument("--of", type=int, help="how many structures the set was filtered out of")
    view.add_argument("--fps", type=float, help="frames a second, for a sequence of frames")
    view.add_argument("--autoplay", action="store_true", help="start a sequence playing")
    view.add_argument(
        "--kind",
        choices=("structure", "frames"),
        help="settle the dispatch by hand, when the guess is wrong",
    )

    batch = subparsers.add_parser(
        "batch", help="run cavity detection over a directory of structures and print one table"
    )
    batch.add_argument("directory", type=Path, help="folder of structures to read")
    batch.add_argument("--guest", help="mark which cavities admit this guest, such as CO2")
    batch.add_argument("--pattern", default="*.cif", help="which files to read (default *.cif)")
    batch.add_argument("--recursive", action="store_true", help="descend into subdirectories")
    batch.add_argument("--top-k", type=int, help="keep only the k largest cavities per structure")
    batch.add_argument("--min-radius", type=float, help="ignore cavities below this free radius")
    batch.add_argument(
        "--auto-guests",
        action="store_true",
        help="detect finite guest molecules and omit them from each cavity search",
    )
    batch.add_argument("--bonding", type=Path, help="JSON Bonding file used by every search")
    batch.add_argument(
        "--backend",
        choices=("auto", "native"),
        default="native",
        help="which engine finds the Voronoi vertices cavities are drawn from",
    )
    batch.add_argument("-o", "--output", type=Path, help="write the table here instead of to stdout")

    export = subparsers.add_parser(
        "export",
        help="find cavities and place a guest in each, over a corpus, as an OPTIMADE pose vocabulary",
        description=(
            "One cavity search and one guest insertion per structure, written as the guest-pose "
            "vocabulary: nested records in poses.jsonl, one flat row per guest in "
            "guest_poses.parquet, the frame scalars in frames.parquet and poses.csv. "
            "Runs one process per core, so run it in a job and not on a login node. A re-export "
            "of an unchanged corpus reads the cache and does no geometry."
        ),
    )
    export.add_argument("directory", type=Path, help="folder of structures to read")
    export.add_argument("--guest", required=True, help="the molecule to place, such as CO2, or a path to one")
    export.add_argument("-o", "--output", type=Path, required=True, help="directory to write the store into")
    export.add_argument("--pattern", default="*.cif", help="which files to read (default *.cif)")
    export.add_argument("--recursive", action="store_true", help="descend into subdirectories")
    export.add_argument(
        "--top-k",
        type=int,
        default=3,
        help="fill this many of the widest cavities per structure (default 3, 0 for all)",
    )
    export.add_argument("--bonding", type=Path, help="JSON Bonding file recorded in every export")
    export.add_argument(
        "--poses",
        choices=("searched", "existing"),
        default="searched",
        help=(
            "searched places a fresh guest in each cavity; existing reports the guest each frame "
            "already had, where it already sits, which is the question a loaded corpus asks"
        ),
    )
    export.add_argument("--cache", type=Path, help="where finished records are kept (default from cavitas.json)")
    export.add_argument("--workers", type=int, help="processes to run (default $NCPUS, then the core count)")
    export.add_argument("--timeout", type=float, help="seconds one structure may take before it is abandoned")
    export.add_argument(
        "--documents",
        type=Path,
        help="also write one <stem>.guest_pose.json per structure here, for optimade-maker",
    )
    export.add_argument(
        "--backend",
        choices=("auto", "native"),
        default="native",
        help="which engine finds the Voronoi vertices cavities are drawn from",
    )

    describe = subparsers.add_parser(
        "describe",
        help="draw four plates over an exported pose store",
        description=(
            "What a store holds: the poses by group as rings, the groups against how many "
            "guests each structure carries, each group's share of the poses against its "
            "share of the structures, and margin, closest contact and free radius as "
            "densities over quantile strips. Every composite's panels are written on their "
            "own as well, each plate's numbers land in a CSV beside it, and describe.json "
            "carries the store's own settings digest -- which is how a reader proves the "
            "figures describe the search that produced the records. Given no --by, the "
            "store decides: cavitas wrote those columns and knows how many values each "
            "holds."
        ),
    )
    describe.add_argument("store", type=Path, help="a directory 'cavitas export -o' wrote")
    describe.add_argument("-o", "--output", type=Path, help="directory to write the figures into")
    describe.add_argument(
        "--by",
        action="append",
        default=[],
        help=(
            "the column to group by, such as closest_contact_framework_element or "
            "cavity_label. Given twice, the second is the inner ring of the first plate"
        ),
    )
    describe.add_argument(
        "--presentation",
        type=Path,
        help="a presentation file: titles, units, colours, heights and type sizes",
    )
    describe.add_argument(
        "--write-presentation",
        type=Path,
        help="write every appearance key at its built-in value here, and draw nothing",
    )

    tolerance = subparsers.add_parser(
        "tolerance",
        help="check what the symmetry tolerance does to these structures' cavity labels",
        description=(
            "A cavity label's letter is the symmetry family the search put the cavity in, "
            "and which cavities count as one family is decided by label_symprec. The same "
            "eight cavities group into two families at one tolerance and eight at another, "
            "and nothing warns you: the labels come back well formed either way. This finds "
            "the cavities once per structure, regroups them at every tolerance on a ladder, "
            "and draws where your material's answer stops changing. The tolerance to use is "
            "a question about the material, so run this before trusting a letter."
        ),
    )
    tolerance.add_argument("directory", type=Path, help="folder of structures to read")
    tolerance.add_argument("-o", "--output", type=Path, help="directory to write the plate into")
    tolerance.add_argument("--guest", help="size the search to this guest, such as CO2")
    tolerance.add_argument("--pattern", default="*.cif", help="which files to read (default *.cif)")
    tolerance.add_argument("--recursive", action="store_true", help="descend into subdirectories")
    tolerance.add_argument(
        "--limit",
        type=int,
        default=0,
        help="scan only the first this many structures, in sorted order (default all)",
    )
    tolerance.add_argument("--bonding", type=Path, help="JSON Bonding file used by every search")
    tolerance.add_argument(
        "--symprec",
        type=float,
        action="append",
        default=[],
        help="a tolerance to scan, in angstroms; repeat for a ladder of your own",
    )
    tolerance.add_argument(
        "--top-k",
        type=int,
        help="group only this many of the widest cavities per structure (default all)",
    )
    tolerance.add_argument("--min-radius", type=float, help="ignore cavities below this free radius")
    tolerance.add_argument(
        "--include-guests",
        action="store_true",
        help=(
            "leave any guest molecules in the framework. Off by default: the symmetry a "
            "label groups by is the host's, and a framework still holding its guests is "
            "read as P1 whatever the tolerance"
        ),
    )
    tolerance.add_argument(
        "--backend",
        choices=("auto", "native"),
        default="native",
        help="which engine finds the Voronoi vertices cavities are drawn from",
    )
    tolerance.add_argument(
        "--presentation",
        type=Path,
        help="a presentation file: titles, units, colours, heights and type sizes",
    )

    trace = subparsers.add_parser(
        "trace",
        help="draw a band as one still, at the poses a reader can tell apart",
        description=(
            "cavitas.trace_band on the command line. A pose is drawn again once the moving "
            "molecule has slid --shift angstroms or turned --turn degrees since the last one; "
            "either is enough. --remember keeps each picture's settings in a JSON file under "
            "its file name, so the same command with no options draws the same picture."
        ),
    )
    trace.add_argument("source", type=Path, help="a directory of NN.cif images")
    trace.add_argument("-o", "--output", type=Path, required=True, help="the picture to write, e.g. band.png")
    trace.add_argument("--shift", type=float, help="angstroms the centre must slide to be drawn again (1.2)")
    trace.add_argument("--turn", type=float, help="degrees it must turn on the spot to be drawn again (35)")
    trace.add_argument("--no-snap", dest="snap", action="store_false", help="keep the camera angles as given")
    trace.add_argument("--remember", type=Path, help="JSON file keeping each picture's settings")
    trace.add_argument("--axes", help="a corner such as bottom-left, 'box top-right', or off")
    trace.add_argument("--light", type=float, nargs=2, metavar=("RIGHT", "UP"), help="degrees from the camera")
    trace.add_argument("--theme", choices=("light", "dark", "print"))
    trace.add_argument("--size", help="1280x960 pixels, or 85mm, or 85mmx60mm with --dpi")
    trace.add_argument("--dpi", type=float, help="the printed resolution a size in mm is written at")
    trace.add_argument("--length-scale", help="the drawn length of one angstrom: 2mm (or cm, in, pt) with --dpi, or 40px")
    trace.add_argument("--margin", type=float, help="pixels of air around the cropped picture (8)")
    trace.add_argument("--camera-angles", type=float, nargs=3, metavar=("X", "Y", "Z"))
    trace.add_argument("--camera-zoom", type=float)
    trace.add_argument("--outline", choices=("none", "merged", "frame"))
    trace.add_argument("--ghost", type=float, help="how far the earliest pose recedes, from 0 to 1")
    trace.add_argument("--title", help="the caption drawn on the picture")
    add_feature_verbs(subparsers)
    add_agent_verbs(subparsers)
    add_app_verbs(subparsers)
    device = subparsers.add_parser(
        "device",
        help="measure how this machine's browser draws large scenes fastest",
        description=(
            "test serves a page that draws generated scenes only, times each layout on this "
            "machine's GPU, and keeps the result in ~/.config/cavitas/devices.json for every "
            "viewer opened afterwards. A layout changes speed, never the picture."
        ),
    )
    device.add_argument("action", choices=("test",))
    device.add_argument("--port", type=int, default=0, help="loopback port to serve the page on (any free one)")
    static = subparsers.add_parser("static", help="freeze a saved scene for offline viewing")
    static.add_argument("scene", type=Path, help="saved .cavitas.json scene")
    static.add_argument("destination", type=Path, help="new folder, or .html for a small inline scene")
    embed = subparsers.add_parser("embed", help="write a structure as a small sealed HTML embed, with the features chosen")
    embed.add_argument("structure", type=Path, help="any structure file cavitas reads, or a saved .cavitas.json scene")
    embed.add_argument("out", type=Path, help="the .html page to write")
    embed.add_argument("--features", nargs="+", default="auto", help='features to take, or "auto" (the default: what the scene uses)')
    embed.add_argument("--exclude", nargs="+", default=(), help="features to leave out")
    embed.add_argument("--parts", action="store_true", help="write the data apart, beside the page as OUT.state.json, for a host that keeps an embed's state")
    return parser


