"""A set of independent structures an agent hands a person, with why.

The primary use of this is not a trajectory and not a gallery. It is an agent
that has filtered a corpus down to a handful of structures and has to show them
to somebody: "here are the twelve frames whose margin went negative." That is
an *unordered set of independent structures*, and the thing that makes it a
result rather than a file listing is that each member carries **why it is in the
list**.

So a selection is three things and not one: the members, the predicate that
produced them, and the values that predicate was about. The first two are the
caller's -- cavitas cannot know what a pandas filter tested -- and everything
else the product works out: which value is primary, how to sort, how many
decimals, whether the page is embedded or served.

It is deliberately not a trajectory. The members have different formulas,
different atom counts and different cavities, so there is no union site list and
no shared anything; each member is its own scene document. See
:mod:`cavitas.studio.trajectory` for the other half of that split.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Iterable, Mapping

from ..bondcheck import once_for
from ..cavity.detection import Cavity
from ..formula import hill_formula
from .selection_members import (
    LOCATOR_COLUMNS,  # noqa: F401 - re-exported for the split module's API
    PREFERRED,  # noqa: F401 - re-exported for the split module's API
    TITLE_COLUMN,  # noqa: F401 - re-exported for the split module's API
    UNINTERESTING,  # noqa: F401 - re-exported for the split module's API
    Selection,
    SelectionItem,
    _resolved,  # noqa: F401 - re-exported for the split module's API
    build_selection,  # noqa: F401 - re-exported for the split module's API
    primary_value,  # noqa: F401 - re-exported for the split module's API
)
from .selection_view import _build_frames, _build_selection  # noqa: F401 - re-exported for the split module's API

#: How many bytes of member documents ride inside the page before the rest are
#: left to be asked for.
#:
#: A member's scene is about twenty kilobytes, so the set an agent actually
#: hands over -- five to fifty members -- is well inside this and the page is
#: self-contained: it works in a saved notebook, in a written HTML file, and
#: over one forwarded port with nothing fetched afterwards. A set of ten
#: thousand would be two hundred megabytes, and a page that size is not a page.
#: So the manifest is always embedded -- eighty bytes a row, under a megabyte
#: for a whole corpus -- and the documents stop here.
#:
#: This is the product's decision and never the caller's. The caller has no way
#: to know the answer and cavitas has every fact it needs, so there is no
#: argument to get wrong; ``embed`` forces one mode when somebody deliberately
#: wants a self-contained page or deliberately wants none.
EMBED_BUDGET = 20 * 1024 * 1024


def member_document(
    item: SelectionItem,
    *,
    cavities: bool | Iterable[Cavity] = False,
    guest: str | None = None,
    fps: float | None = None,
    autoplay: bool = False,
    min_radius: float | None = None,
    min_separation: float | None = None,
    pressed: bool = True,
    accuracy: str = "low",
    title: str | None = None,
    **options: Any,
) -> dict[str, Any]:
    """One member's whole scene, built on demand.

    ``title`` is accepted and not passed on: a title the caller gave names the
    set, and each member is titled by its own name.

    This is what the page asks for when the set was too large to carry. It is
    the same call the embedded documents came out of, so a member fetched and a
    member embedded are the same scene either way.

    **A member may itself be a sequence.** A set whose members are trajectories
    is the composition of the two features, and it needs no special case in
    either: the member is built as a playable scene and the page's playhead
    follows whichever member is open. That the two compose without either
    knowing about the other is the evidence the split between them is in the
    right place.
    """
    from .trajectory import FrameSet, _build_trajectory
    from .web import _build_web

    if isinstance(item.target, FrameSet):
        # A rate is the sequence member's alone. It travels named rather than
        # in ``options`` because a member that is a structure has no playhead
        # to give it to, and a set may hold both.
        playback = {} if fps is None else {"fps": float(fps)}
        return _build_trajectory(
            item.target, title=item.title or item.name, autoplay=autoplay, **playback, **options
        ).document
    structure, found = _structure_of(
        item,
        cavities=cavities,
        guest=guest,
        min_radius=min_radius,
        min_separation=min_separation,
        bonding=options.get("bonding"),
        bonds=options.get("bonds"),
        pressed=pressed,
        accuracy=accuracy,
    )
    return _build_web(structure, cavities=found, title=item.title or item.name, **options).document


def _number(rows: list[dict[str, Any]]) -> None:
    """Number the rows of one compound with no names and no values, as the frames of a run are: its formula on every one tells none from another."""
    if len(rows) > 1 and not any(row["name"] or row["title"] or row["values"] for row in rows) and len({row["formula"] for row in rows if row["formula"]}) < 2:
        for at, row in enumerate(rows):
            row.update(title=str(at), formula="")


def selection_document(
    selection: Selection,
    *,
    cavities: bool | Iterable[Cavity] = False,
    guest: str | None = None,
    fps: float | None = None,
    autoplay: bool = False,
    embed: bool | None = None,
    **options: Any,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """The manifest, and the member documents the page can carry.

    The manifest is tiny -- a name, a formula, the values -- about eighty bytes
    a row, so the whole of a ten-thousand-record corpus is under a megabyte and
    the strip scales to any set an export can produce. The documents are what
    cost, so they ride in the page while they fit :data:`EMBED_BUDGET` and are
    left to be asked for after that. Which happened is reported, never asked
    for: see :data:`EMBED_BUDGET`.

    ``cavities`` runs a cavity search per member, and ``guest`` places one in
    each cavity found. Both are off by default and that is deliberate: a
    half-second search per member, spent silently, is not what somebody asked
    for when they asked to look at twelve structures. The numbers in the strip
    are what say why the members are there.

    Adjacent members preserve their atom indices. A set whose ordering carries
    no shared identity cuts between members instead of guessing one.
    """
    budget = _budget(embed)
    documents: list[dict[str, Any] | None] = []
    rows = []
    with once_for(len(selection.items)):
        for item in selection.items:
            # The first member is always carried: it is the scene the page opens
            # on, and a page that opened on nothing would be a page waiting for a
            # server it may not have.
            if budget <= 0 and documents:
                documents.append(None)
                rows.append(
                    {"name": item.name, "title": item.title, "formula": "", "values": item.values}
                )
                continue
            document = member_document(
                item, cavities=cavities, guest=guest, fps=fps, autoplay=autoplay, **options
            )
            budget -= len(json.dumps(document, separators=(",", ":")))
            documents.append(document)
            rows.append(
                {
                    "name": item.name,
                    "title": item.title,
                    "formula": _formula(document),
                    "values": item.values,
                }
            )
    _number(rows)
    from .periodic_context import prepare_selection
    from .together import link

    prepare_selection(documents)
    link(documents)
    manifest = {
        "query": selection.query,
        "of": selection.of,
        "value": selection.value,
        "sort": selection.sort,
        "items": rows,
        # Every member's scene that fits the page. A `null` is a member the
        # page will ask for when somebody opens it; see `EMBED_BUDGET`.
        "documents": documents,
    }
    return manifest, documents


def embedded_members(manifest: Mapping[str, Any]) -> int:
    """How many of a set's members ride in the page, counted off its documents.

    Derived rather than stored. It was a field beside the documents it counts,
    and the packed manifest -- every document ``None``, every member in the page
    as a frame -- wrote the member count into it, so the field and its own
    definition disagreed on the one path anybody had added since. A number two
    lines can produce is a number that only needs one of them.
    """
    return sum(1 for document in manifest["documents"] if document is not None)


def _budget(embed: bool | None) -> float:
    """How many bytes of documents may ride in the page.

    ``None`` is the product deciding, which is the case that matters.
    ``True`` carries them all however large, for somebody who wants one
    self-contained file and has said so; ``False`` carries only the scene the
    page opens on.
    """
    if embed is None:
        return float(EMBED_BUDGET)
    return float("inf") if embed else 0.0


def _site_count(structure: Any) -> int | None:
    """How many atoms a member has, without building its scene.

    An insertion result is not itself a site list and carries its structure
    beside it; anything that answers to neither is something this cannot size,
    and a set it cannot size is one it declines to pack rather than load whole
    to find out.
    """
    for candidate in (structure, getattr(structure, "structure", None)):
        try:
            return len(candidate)
        except TypeError:
            continue
    return None


def pack_selection(
    selection: Selection,
    *,
    cavities: bool | Iterable[Cavity] = False,
    guest: str | None = None,
    fps: float | None = None,
    autoplay: bool = False,
    embed: bool | None = None,
    width: int | str = "100%",
    height: int = 620,
    **options: Any,
) -> Any | None:
    """The same set as one document and a block of coordinates, or ``None``.

    **Storage is read off whether the members correspond, and is never asked
    for.** A set whose structures share a cell and an atom-for-atom identity is
    a sequence however it was produced, and carrying it packed is what lets the
    playhead draw the motion between two members instead of cutting to each in
    turn -- twelve bytes an atom per frame, one scene solved once, no member
    rebuilt as the hand moves. A set whose members do not correspond has no
    motion between them to draw, so it keeps its documents and cuts, which is
    the honest picture of what it is.

    The identity is unchanged either way. This is still the selection that was
    asked for: its query, its sort, the value its rows lead with and the rows
    themselves ride on the packed page exactly as they ride on the other, and
    the strip is the same strip. Only the coordinates moved.

    ``None`` means "not packable", and every caller falls through to
    :func:`selection_document`. Returning rather than raising is the point:
    nothing here is a failure, and a ragged set is not a worse set.
    """
    from .trajectory import FrameSet, _build_trajectory, build_trajectory

    if len(selection) < 2:
        return None
    # Per-member analysis is member data, and a shared scene has one of each:
    # one cavity menu, one guest placement. A set that asked for either keeps
    # its documents, where the answer can differ member by member.
    if cavities or guest:
        return None
    # `embed=False` is somebody saying they want the page to fetch its members,
    # and a packed page has none to fetch.
    budget = _budget(embed)
    if budget <= 0:
        return None
    # A member that is itself a sequence composes with the document path and
    # not with this one: the page's playhead already follows whichever member
    # is open, and there is no one axis to pack two of them onto.
    if any(isinstance(item.target, FrameSet) for item in selection.items):
        return None

    structures: list[Any] = []
    for index, item in enumerate(selection.items):
        try:
            structure, _ = _structure_of(
                item,
                cavities=False,
                guest=None,
                bonding=options.get("bonding"),
                bonds=options.get("bonds"),
            )
        except Exception:
            return None
        if index == 0:
            # Sized from the first member alone, before the rest are touched.
            # The whole saving is in not building ten thousand scenes to
            # discover that ten thousand scenes do not fit, so the estimate
            # comes first and the loading stops here when it fails.
            count = _site_count(structure)
            if count is None:
                return None
            # Three floats an atom a frame, and base64 is four bytes for three.
            if len(selection) * count * 12 * 4 / 3 > budget:
                return None
        structures.append(structure)

    try:
        frames = build_trajectory(
            structures,
            labels=[item.title or item.name or str(at) for at, item in enumerate(selection.items)],
            bonding=options.get("bonding"),
            bonds=options.get("bonds"),
        )
    except ValueError:
        # Differing cells, nothing corresponding anywhere, an empty sequence.
        # Each of those is a real answer about the data and none of them is an
        # error here: the set is drawn the way a set that does not correspond
        # is drawn.
        return None

    # One frame per row, or the strip and the playhead are counting different
    # things. `_union` never drops a frame, so this is a guard rather than a
    # case; it is here because everything below reads a row and a frame as the
    # same index.
    if len(frames) != len(selection.items):
        return None
    # A gap nothing corresponds across has no motion to draw, and a set full of
    # them would be packed into a union as tall as all its members put together
    # with almost every slot empty. That is what documents are for. A union
    # that merely *grew* is fine and stays -- a loading series adds a guest a
    # rung, and the presence mask is exactly how a frame says it has not got one
    # yet.
    if any(step.cut for step in frames.steps):
        return None

    playback = {} if fps is None else {"fps": float(fps)}
    viewer = _build_trajectory(
        frames, autoplay=autoplay, width=width, height=height, **playback, **options
    )
    # Each row's own formula, from the sites that frame actually holds rather
    # than from the union they are all laid into. A loading series is the case
    # that makes the difference: its rungs are one guest, two guests, three,
    # and a strip that gave them all the union's formula would be saying every
    # rung is the full one.
    formulae = [
        hill_formula(
            symbol for symbol, here in zip(frames.symbols, frames.present[at]) if here
        )
        for at in range(len(frames))
    ]
    rows = [{"name": item.name, "title": item.title, "formula": formula, "values": item.values} for item, formula in zip(selection.items, formulae)]
    _number(rows)
    viewer.selection = {
        "query": selection.query,
        "of": selection.of,
        "value": selection.value,
        "sort": selection.sort,
        "items": rows,
        # Every member is in the page, as a frame. None of them is a document,
        # so there is nothing here for the page to open or to ask for, and
        # `bind_members` is deliberately never called: a request for a member
        # should fail by name rather than hand back a scene with no frames in
        # it. See `showMember` in `web/src/state/member.ts`.
        "documents": [None] * len(selection.items),
        "packed": True,
    }
    return viewer


def _structure_of(
    item: SelectionItem,
    *,
    cavities: bool | Iterable[Cavity],
    guest: str | None,
    min_radius: float | None = None,
    min_separation: float | None = None,
    bonding: Any = None,
    bonds: Any = None,
    pressed: bool = True,
    accuracy: str = "low",
) -> tuple[Any, Any]:
    """One member as something the scene builder takes, and its cavity list.

    A member searched here and a member searched from the panel afterwards are
    the same search -- :func:`cavitas.studio.web.search_cavities` is what both
    go through -- so opening a set with its cavities and pressing for them one
    member at a time cannot disagree about what this structure contains.

    Cavities the caller found are not searched for again: they are the list
    every member draws, so a picture's text, markers and colours name the
    cavities its caller labelled whichever member is on screen.
    """
    from ..files import load_structure
    from ..guest.insertion import InsertionResult, MultiInsertionResult, insert_guest
    from .trajectory import _as_structure
    from .web import search_cavities

    target = item.target
    if isinstance(target, (str, Path)):
        target = load_structure(target, bonding=bonding, bonds=bonds).structure
    if isinstance(target, (InsertionResult, MultiInsertionResult)):
        return target, ()
    # A member handed in as an ase.Atoms is searched as the Structure the scene was drawn from.
    target = _as_structure(target)
    if not (cavities or guest):
        return target, ()
    found = tuple(cavities) if not isinstance(cavities, bool) else search_cavities(
        target,
        guest=guest,
        bonding=bonding,
        bonds=bonds,
        min_radius=min_radius,
        min_separation=min_separation,
        pressed=pressed,
        accuracy=accuracy,
    )
    if not guest or not found:
        return target, found
    placed = insert_guest(
        target, guest, cavity=[cavity.label for cavity in found], cavity_analysis=found
    )
    return (placed if placed.structure is not None else target), found


def _formula(document: Mapping[str, Any]) -> str:
    """The member's elements and counts, from the document already built.

    In Hill order and through the package's own function, because the export
    store writes ``guest_formula`` that way and a viewer that spelled the same
    compound in a different order would be a second convention nobody asked
    for.
    """
    return hill_formula(str(site["symbol"]) for site in document["sites"])
