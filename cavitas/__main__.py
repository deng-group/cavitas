"""Command-line entry for structures, corpus analysis and offline players.

One verb per job, and the same name on both surfaces -- ``cavitas show`` does
what :func:`cavitas.show` does, so whatever an operator learns in one place is
already true in the other.

``show``
    Put structures on screen. One path is the single view; several are a set to
    step through or a sequence to play, and which of those it is follows the
    same rule the Python call uses: naming a query makes it a set, because a
    query is what a filtered set has and a sequence does not.
``batch``
    One cavity table over a directory, one row per structure.
``export``
    The guest-pose vocabulary over a corpus, as OPTIMADE.
``describe``
    Seven plates over a store the export wrote, saying what is in it.
``tolerance``
    What the symmetry tolerance does to the cavity labels of these structures.
``static``
    Freeze a saved scene and its library player for offline viewing.
``install``, ``feature``
    Install a feature from its zip; list, switch and remove the installed ones; write, try and pack one.
``device``
    Measure how this machine's browser draws large scenes fastest, once for every viewer on it.

And the agent channel's verbs, the same on every machine (``spec/desktop/cloud-link.md``, "One command:
``cavitas``"): those on a view (``viewing``, ``set``, ``select``, ``shot`` ...) in :mod:`cavitas.agent.cli`, the
app's own (``launch``, ``open``, ``group`` ...) in :mod:`cavitas.agent.app_cli`. The app's native client answers
them alike where there is no Python.

"""

from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from pymatgen.core import Structure

from .agent.cli import VERBS as AGENT_VERBS, add_verbs as add_agent_verbs, hoist, run as run_agent_verb  # noqa: F401 - re-exported for the split module's API
from .agent.app_cli import APP_VERBS, RESERVED, run as run_app_verb
from .features.cli import VERBS as FEATURE_VERBS, run as run_feature_verb
from .batch import format_table, scan_directory
from .cli_parser import _parser
from .bonding import Bonding
from .cavity.analysis import CavitySearchSettings
from .cavity.detection import find_cavities
from .topology import find_guest_molecules
from .studio import reach
from .studio.present import auto_mode
from .studio.run_files import run_in
from .studio.web import View


#: The port a served viewer claims when nobody names one. A fixed number is the
#: whole point: an ephemeral port cannot be forwarded in advance, so a user would
#: have to read a new number and rebuild their tunnel on every run. With this,
#: one ``LocalForward`` line in ~/.ssh/config is configured once and works for
#: every session afterwards. The number itself is arbitrary and chosen to avoid
#: the ports the neighbouring tools claim, the way Jupyter claims 8888 and
#: TensorBoard 6006.
DEFAULT_SERVE_PORT = 8765


def _side_by_side_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="cavitas",
        usage="cavitas PATH [PATH ...] [--port PORT]",
        description=(
            "Every path in its own pane of one split page, turned and stepped together. The page "
            "is served until Ctrl-C at an address that is printed, and opened in a browser "
            "wherever one can be reached: on this machine's desktop, or through the editor whose "
            "terminal this is. Over plain SSH the address is served read-only on the interface "
            "your ssh came in on. The other commands are: " + ", ".join(COMMANDS)
        ),
    )
    parser.add_argument("paths", type=Path, nargs="+", metavar="PATH", help="structure or trajectory files")
    parser.add_argument("--port", type=int, default=DEFAULT_SERVE_PORT, help=f"serve on this port ({DEFAULT_SERVE_PORT})")
    return parser


#: The first word that makes a command line one of these rather than a list of files.
COMMANDS = ("show", "batch", "export", "describe", "tolerance", "trace", "static", "embed", "device", *FEATURE_VERBS, *AGENT_VERBS,
            "state", *APP_VERBS, *RESERVED)


def main(argv: Sequence[str] | None = None) -> int:
    arguments = hoist(list(sys.argv[1:] if argv is None else argv))
    if arguments and arguments[0] not in COMMANDS and not arguments[0].startswith("-"):
        return _side_by_side(arguments)
    options = _parser().parse_args(arguments)
    if options.command == "static":
        try:
            print(View(options.scene).export(options.destination))
        except (ValueError, OSError) as refused:
            raise SystemExit(str(refused)) from refused
        return 0
    if options.command == "embed":
        features = "auto" if options.features in ("auto", ["auto"]) else options.features
        try:
            view = View(options.structure, cavities=())
            if options.parts:
                page, state = view.embed_parts(features=features, exclude=options.exclude)
                options.out.write_text(page, encoding="utf-8")
                beside = options.out.with_suffix(".state.json")
                beside.write_text(state, encoding="utf-8")
                print(f"{options.out}\n{beside}")
            else:
                view.embed(options.out, features=features, exclude=options.exclude)
                print(options.out)
        except (ValueError, OSError) as refused:
            raise SystemExit(str(refused)) from refused
        return 0
    if options.command == "device":
        from .studio.device_page import test_device

        return test_device(options.port)
    if options.command == "batch":
        return _batch(options)
    if options.command == "export":
        return _export(options)
    if options.command == "describe":
        return _describe(options)
    if options.command == "tolerance":
        return _tolerance(options)
    if options.command == "trace":
        return _trace(options)
    if options.command in FEATURE_VERBS:
        return run_feature_verb(options)
    if options.command in (*AGENT_VERBS, "state"):
        return run_agent_verb(options)
    if options.command in (*APP_VERBS, *RESERVED):
        return run_app_verb(options)
    if len(options.cif) > 1 or options.query or options.fps is not None or options.kind:
        return _many(options)
    return _one(options)


def _side_by_side(arguments: Sequence[str]) -> int:
    """``cavitas A B``: one pane a path, served until Ctrl-C, opened where a browser can be reached."""
    import webbrowser

    from .studio.split import Split

    options = _side_by_side_parser().parse_args(arguments)
    views = [View(str(path), title=path.name) for path in options.paths]
    page = views[0] if len(views) == 1 else Split(*views)
    link = reach.route()
    try:
        page.serve(host=reach.bind_host(link), port=options.port, link=link)
    except OSError as refused:
        raise SystemExit(
            f"port {options.port} is already in use ({refused}); "
            f"stop the viewer already serving on it, or pass --port to name another"
        ) from refused
    if link == reach.TUNNEL and auto_mode() == "popup":
        webbrowser.open_new(page.open_url)
    print(f"Serving {page.open_url} -- Ctrl-C to quit", flush=True)
    if page.wait():
        print("", flush=True)
    page.stop()
    return 0


def _trace(options: Any) -> int:
    """``cavitas trace``: the flags given, and nothing else, handed to :func:`cavitas.trace_band`."""
    from .studio.band import trace_band

    given = {
        name: getattr(options, name)
        for name in ("shift", "turn", "axes", "light", "theme", "dpi", "length_scale", "margin", "camera_angles",
                     "camera_zoom", "outline", "ghost", "title")
        if getattr(options, name) is not None
    }
    if given.get("axes") == "off":
        given["axes"] = False
    if options.size:
        sides = options.size.lower().split("x")
        given["size"] = tuple(side if side.endswith("mm") else int(side) for side in sides)
        if len(given["size"]) == 1:
            given["size"] = given["size"][0]
    trace_band(options.source, options.output, snap=options.snap, remember=options.remember, **given)
    return 0


def _delivery(options: Any) -> tuple[str, str, int, str]:
    """Where the page goes, what it binds, which port, and how the address travels.

    The mode is settled before the port is, because a fixed port is only right
    for a page somebody has to reach from another machine: a popup on the user's
    own desktop has no tunnel to configure and should not squat a well-known
    number for the next session that does.

    ``--link`` settles the last of the four, and the interface with it. Which
    route it picks is read off the machine rather than asked for -- see
    :mod:`cavitas.studio.reach` -- and a ``--host`` given by hand outranks it,
    because somebody naming an interface has said something the environment
    cannot contradict.
    """
    if options.link and options.mode == "popup":
        raise SystemExit(
            "--link serves the page and hands you its address, so it cannot be given with "
            "--mode popup, which opens a window on this machine. Drop one of the two"
        )
    mode = options.mode
    if mode == "auto":
        mode = "serve" if options.port is not None or options.link else auto_mode()
    if options.port is not None:
        port = options.port
    elif mode == "serve":
        port = DEFAULT_SERVE_PORT
    else:
        port = 0
    link = reach.route() if options.link and mode == "serve" else ""
    host = options.host or (reach.bind_host(link) if link else "127.0.0.1")
    return mode, host, port, link


def _one(options: Any) -> int:
    """Prepare one structure and deliver its :class:`cavitas.View`."""
    if options.guest and not options.cavities:
        raise SystemExit("--guest sizes the cavity search, so it cannot be given with --no-cavities")
    path = options.cif[0]
    if run_in(path) is not None:
        return _many(options)
    structure = Structure.from_file(path)
    bonding = Bonding.read(options.bonding) if options.bonding is not None else None
    if options.guest_start is not None and not 0 <= options.guest_start <= len(structure):
        raise SystemExit(f"--guest-start must be between 0 and {len(structure)}")
    manual_guest_indices = range(options.guest_start, len(structure)) if options.guest_start is not None else ()
    detected_guest_indices = ()
    if options.auto_guests:
        detected_guest_indices = tuple(
            index
            for molecule in find_guest_molecules(structure, bonding=bonding)
            for index in molecule
        )
    guest_indices = tuple(dict.fromkeys((*manual_guest_indices, *detected_guest_indices)))
    cavities = (
        find_cavities(
            structure,
            guest=options.guest,
            top_k=None,
            excluded_indices=guest_indices,
            backend=options.backend,
            bonding=bonding,
        )
        if options.cavities
        # Not None: the viewer reads that as "you decide" and searches. This is
        # somebody saying they want the structure drawn and nothing else.
        else ()
    )
    viewer = View(
        structure,
        title=path.name,
        cavities=cavities,
        guest_indices=guest_indices,
        bonding=bonding,
        show_cavities=options.cavities,
    )
    mode, host, port, link = _delivery(options)
    try:
        # A served page is the whole point of the command, so it stays up until
        # Ctrl-C rather than dying with the process that built it.
        viewer.show(mode=mode, host=host, port=port, block=True, link=link)
    except OSError as refused:
        # Falling back to a free port would be worse than failing: the tunnel
        # the user configured points at this number, and a viewer that quietly
        # moved would have them debugging a forward that was never wrong.
        raise SystemExit(
            f"port {port} is already in use ({refused}); "
            f"stop the viewer already serving on it, or pass --port to name another"
        ) from refused
    return 0


def _many(options: Any) -> int:
    """Several structures: a set to step through, or a sequence to play.

    It goes through :func:`cavitas.show`, so the dispatch, the delivery and the
    summary line are the same ones the Python call produces -- there is one
    implementation of "what is this and how should it reach somebody", not two.
    """
    from .show import show

    mode, host, port, link = _delivery(options)
    try:
        shown = show(
            [str(path) for path in options.cif] if len(options.cif) > 1 else str(options.cif[0]),
            query=options.query,
            of=options.of,
            fps=options.fps,
            autoplay=options.autoplay,
            kind=options.kind,
            guest=options.guest,
            cavities=options.cavities,
            mode=mode,
            host=host,
            port=port,
            block=True,
            link=link,
            bonding=Bonding.read(options.bonding) if options.bonding is not None else None,
        )
    except ValueError as refused:
        # Every refusal here names the call that works, so it is the whole
        # message rather than a traceback with the message buried in it.
        raise SystemExit(str(refused)) from refused
    print(repr(shown))
    return 0


def _batch(options: Any) -> int:
    """Screen a folder and write the table, to a file or to standard output."""
    settings = CavitySearchSettings(
        top_k=options.top_k,
        min_radius=options.min_radius,
        auto_exclude_guests=options.auto_guests,
        backend=options.backend,
        bonding=Bonding.read(options.bonding) if options.bonding is not None else CavitySearchSettings().bonding,
    )
    rows = scan_directory(
        options.directory,
        guest=options.guest,
        settings=settings,
        pattern=options.pattern,
        recursive=options.recursive,
    )
    table = format_table(rows)
    if options.output is not None:
        options.output.write_text(table, encoding="utf-8")
    else:
        print(table, end="")
    # A folder every file of which failed is a run worth flagging to a shell,
    # but one bad file among many is exactly what the table is for.
    return 1 if rows and all(row.error for row in rows) else 0


def _export(options: Any) -> int:
    """Export the pose vocabulary over a folder, and say what it did."""
    from dataclasses import replace

    from .export import export, plan_for, read_directory
    from .export.store import materialise_documents, read_jsonl

    plan = plan_for(
        options.guest,
        top_k=options.top_k or None,
        pose_kind=options.poses,
        bonding=Bonding.read(options.bonding) if options.bonding is not None else None,
    )
    plan = replace(plan, settings=replace(plan.settings, backend=options.backend))
    report = export(
        read_directory(options.directory, pattern=options.pattern, recursive=options.recursive),
        plan=plan,
        directory=options.output,
        cache=options.cache,
        workers=options.workers,
        timeout=options.timeout,
    )
    if options.documents is not None:
        materialise_documents(read_jsonl(options.output / "poses.jsonl"), options.documents)
    print(
        f"{report.structures} structures, {report.poses} poses "
        f"({report.cached} cached, {report.computed} computed, {report.failed} failed, "
        f"{len(report.skipped)} without a pose) "
        f"in {report.seconds.get('total', 0.0):g}s on {report.workers} workers -> {options.output}"
    )
    for locator, error in list(report.errors.items())[:10]:
        print(f"  {locator}: {error}")
    # Nothing read at all is a run worth flagging to a shell; one bad file
    # among many is what the report is for.
    return 1 if report.failed and not report.structures else 0


def _describe(options: Any) -> int:
    """Draw the plates over a store, or write the presentation and stop.

    The refusals reach the shell as their own sentence rather than as a traceback:
    every one of them names the column, the count or the install command that fixes
    it, and a traceback buries that in the last line.
    """
    from .figures import default, describe, refuse_uninstalled
    from .figures.presentation import Presentation

    try:
        if options.write_presentation is not None:
            refuse_uninstalled()
            default(options.by).save(options.write_presentation)
            print(f"wrote {options.write_presentation}")
            return 0
        if options.output is None:
            raise SystemExit("describe needs -o DIR: the figures have to go somewhere")
        described = describe(
            options.store,
            options.output,
            by=options.by,
            presentation=(
                Presentation.load(options.presentation) if options.presentation else None
            ),
        )
    except ValueError as refused:
        raise SystemExit(str(refused)) from refused
    print(repr(described))
    return 0


def _tolerance(options: Any) -> int:
    """Scan the ladder over a folder of structures, and draw what it found.

    A file that cannot be read is reported and skipped rather than ending the run,
    the way `batch` treats one: a folder with one bad CIF in it is exactly the case
    somebody is trying to get a look at.
    """
    from pymatgen.core import Structure

    from .batch import _structure_files
    from .cavity.analysis import CavitySearchSettings
    from .cavity.scan import TOLERANCES, scan_tolerances
    from .figures import draw_tolerances
    from .figures.presentation import Presentation

    if options.output is None:
        raise SystemExit("tolerance needs -o DIR: the plate has to go somewhere")
    settings = CavitySearchSettings(
        top_k=options.top_k,
        guest=options.guest,
        min_radius=options.min_radius,
        auto_exclude_guests=not options.include_guests,
        backend=options.backend,
        bonding=Bonding.read(options.bonding) if options.bonding is not None else CavitySearchSettings().bonding,
    )
    paths = list(_structure_files(options.directory, options.pattern, options.recursive))
    if options.limit:
        paths = paths[: options.limit]
    sources, failures = [], {}
    for path in paths:
        try:
            sources.append((path.stem, Structure.from_file(path)))
        except Exception as failure:  # noqa: BLE001 - one bad file must not end the run
            failures[path.name] = f"{type(failure).__name__}: {failure}"
    bar = _bar(len(sources), "scanning")
    try:
        rows = scan_tolerances(
            sources,
            settings=settings,
            tolerances=[value for value in options.symprec] or TOLERANCES,
            progress=None if bar is None else (lambda locator: bar.update(1)),
        )
    finally:
        if bar is not None:
            bar.close()
    try:
        scanned = draw_tolerances(
            rows,
            options.output,
            presentation=(
                Presentation.load(options.presentation) if options.presentation else None
            ),
        )
    except ValueError as refused:
        raise SystemExit(str(refused)) from refused
    print(repr(scanned))
    for name, error in list(failures.items())[:10]:
        print(f"  {name}: {error}")
    return 1 if failures and not sources else 0


def _bar(total: int, label: str) -> Any:
    """A tqdm bar where stderr is a terminal, and nothing at all where it is not.

    A cavity search is about a second a structure, so a scan of a folder is a
    minute somebody is waiting through with no way to tell it from a hung command.
    """
    if not sys.stderr.isatty():
        return None
    try:
        from tqdm import tqdm
    except ImportError:
        return None
    return tqdm(total=total, desc=label, unit="structure", leave=False, file=sys.stderr)


if __name__ == "__main__":
    raise SystemExit(main())
