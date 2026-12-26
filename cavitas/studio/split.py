"""Several scenes side by side in one viewer, on one playhead.

A :class:`Split` lays :class:`~cavitas.studio.web.View` objects out as a tree of
rows and columns and draws them in one page. The list, the rail and the
transport down its left edge move every pane together — frame 7 is frame 7 in
each, and a pane with fewer frames holds its last — and the cameras are linked
by rotation, pan and zoom unless the call says otherwise. ``distribute="normalize"``
spreads every pane's frames over the whole playhead instead, and ``align``
places a pane's frames by hand; either way the page draws the steps between a
pane's own frames along a curve, marked as drawn rather than computed. ``show`` names the
panes drawn when the page opens; the rest wait, loaded, behind the page's
settings button. ``grid`` draws the shown panes in rows and columns, which the
settings can change to any other grid that holds them. Each pane keeps its
own right panel, and ``split[i]`` is the i-th pane's own ``View``, so
``split[1].to_ase(4)`` reads that pane's posed frame.

Which scenes stand beside which is decided here, in Python; the page only
rearranges what it was handed. The page contract is
``window.__CAVITAS_PANES__`` — see ``web/src/shell/protocol.ts`` — which the page
fills from the data blocks this module writes (``web/src/served.ts``).
"""

from __future__ import annotations

import json
from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from ..devices import boot_script
from ..features.page import features_block, features_question
from .document_codec import packed
from .page import Page
from .transport import LoopbackTransport, WidgetTransport, _validate
from .web import View, _new_instance_id, _SCENE_MARKER, bundle_html

# What ``link=`` may name: the camera's channels and the playhead, spelled as for a link group. A ``Split`` page
# has only the one playhead-linked set, so its panes always share the playhead; ``"playhead"`` is accepted so one
# spelling of ``link`` means the same here, in a link group and in the app's Workspace (``spec/desktop/workspace.md``).
from .link_group import CAMERA_CHANNELS, LINKS  # noqa: E402

#: How a series of frames is spread across the panes (``spec/split/playhead.md``).
DISTRIBUTIONS = ("leading", "normalize")

#: The version of ``window.__CAVITAS_PANES__`` this module writes.
PANES_VERSION = 1

_DIRECTIONS = ("row", "column")


def _grids(count: int) -> list[tuple[int, int]]:
    """Every (rows, columns) that holds ``count`` panes with no row or column to spare."""
    grids = []
    for columns in range(count, 0, -1):
        rows = -(-count // columns)
        if rows * (columns - 1) < count:
            grids.append((rows, columns))
    return grids


def _channels(link: bool | str | Iterable[str] | None) -> tuple[str, ...]:
    if link is True:
        return CAMERA_CHANNELS
    if link is False or link is None:
        return ()
    names = (link,) if isinstance(link, str) else tuple(link)
    unknown = [name for name in names if name not in LINKS]
    if unknown:
        raise ValueError(
            f"link names {', '.join(map(repr, unknown))}; a link carries "
            f"{', '.join(LINKS)}, or pass link=False for none"
        )
    return tuple(name for name in CAMERA_CHANNELS if name in names)


def _frames(view: View) -> int:
    """How many frames a pane steps through: a sequence's, or a set's members."""
    count = (view.document.get("frames") or {}).get("count") or 0
    if count > 1:
        return int(count)
    items = (view.selection or {}).get("items") or ()
    return max(1, len(items))


class _PaneChannel:
    """One pane's reading of the channel the whole split reports over."""

    #: A pane put away loads only when it is first shown, or when Python asks for its state.
    unheard = (
        "Display the split, then ask from a later cell; a pane put away starts when asked, "
        "so ask again once it has loaded."
    )

    def __init__(self, shared: Any, states: list[dict[str, Any] | None], index: int) -> None:
        self.shared = shared
        self.states = states
        self.index = index
        self.name = shared.name

    def available(self) -> bool:
        return self.shared.available()

    def send(self, message: Mapping[str, Any]) -> None:
        self.shared.send(message)

    def receive(self) -> dict[str, Any] | None:
        return self.states[self.index]

    def bind_export(self, handler: Any) -> None:
        return None

    bind_browse = bind_item = bind_search = bind_agent = bind_compute = bind_device = bind_export


class Split(Page):
    """Views laid out side by side, stepped and turned together.

    ``Split(a, b)`` puts two panes in a row; ``direction="column"`` stacks
    them. A child is a :class:`View`, another ``Split`` — which is how a pane
    comes to stand beside a column of two — or anything ``View`` accepts.
    ``sizes`` gives each child's share of the split. ``link`` is which camera
    channels travel between panes: ``True`` for rotation, pan and zoom, a
    subset such as ``("rotation",)``, or ``False`` for none. It may also name
    ``"playhead"``, which a split always shares: its panes are one
    playhead-linked set.

    ``distribute`` is how a series of frames is spread across the panes.
    ``"leading"`` (the default) stands frame i at i, and a shorter pane holds its
    last frame past its end, its badge saying "Ended". ``"normalize"`` spreads
    every pane over the whole playhead, so all stand at the same fraction of
    their run: on a playhead N long, a pane of n frames has frame k at
    k·(N − 1)/(n − 1), and between two of its frames the page draws the way
    from one to the next, marked as interpolated.

    ``show`` is which panes are drawn when the page opens, by index or title;
    every pane is by default. ``align`` maps a pane, by index or title, to the
    playhead position of each of its frames — ``{"VASP": [0, 5, 10, 15]}``
    puts a four-image band on a sixteen-frame one — and overrides
    ``distribute`` for the panes it names.

    ``grid=(rows, columns)`` draws the shown panes row by row in that grid, in
    place of ``direction`` and ``sizes``; ``grid=(2, 2)`` puts four panes in
    two rows of two. It must hold the shown panes with no row or column to
    spare, and the page's settings offer every other grid that does.

    Only the outermost split's ``show``, ``align``, ``distribute``, ``link``,
    ``height`` and ``width`` are read.

    A list is still the frames of one scene, as it is everywhere in cavitas,
    which is why a split is its own call rather than ``show([a, b])``.
    """

    frame_title = "Cavitas split viewer"

    def __init__(
        self,
        *panes: Any,
        show: Iterable[int | str] | None = None,
        align: Mapping[int | str, Sequence[int]] | None = None,
        distribute: str = "leading",
        direction: str = "row",
        sizes: Sequence[float] | None = None,
        grid: tuple[int, int] | None = None,
        link: bool | str | Iterable[str] | None = True,
        height: int = 620,
        width: int | str = "100%",
    ) -> None:
        if not panes:
            raise ValueError("a Split needs its panes: Split(View(neb), View(cineb))")
        if direction not in _DIRECTIONS:
            raise ValueError(f"direction is {direction!r}; a split runs in a 'row' or a 'column'")
        if distribute not in DISTRIBUTIONS:
            raise ValueError(f"distribute is {distribute!r}; frames are spread 'leading' or 'normalize'")
        self.distribute = distribute
        self.children: list[View | Split] = [
            child if isinstance(child, (View, Split)) else View(child) for child in panes
        ]
        if sizes is not None:
            sizes = [float(size) for size in sizes]
            if len(sizes) != len(self.children) or any(not size > 0 for size in sizes):
                raise ValueError(
                    f"sizes needs one positive share per pane: {len(self.children)} panes, "
                    f"{len(sizes)} sizes given"
                )
        self.direction = direction
        self.sizes = sizes
        self.link = _channels(link)
        self.title = None
        self._open_page(height=height, width=width, instance_id=_new_instance_id())
        self.states: list[dict[str, Any] | None] = [None] * len(self.views)
        self.shown = self._shown(show)
        self.at = self._placed(align or {})
        #: The panes whose ``at`` Normalize wrote, which never say "Ended".
        self.spread: tuple[int, ...] = ()
        if distribute == "normalize":
            self.at, self.spread = self._distributed(self.at)
        self.grid = self._grid(grid)

    @property
    def views(self) -> list[View]:
        """Every pane's view, in the order the layout numbers them."""
        found: list[View] = []
        for child in self.children:
            found.extend(child.views if isinstance(child, Split) else [child])
        return found

    def __getitem__(self, index: int) -> View:
        return self.views[index]

    def __len__(self) -> int:
        return len(self.views)

    def _index(self, key: int | str, argument: str) -> int:
        views = self.views
        if isinstance(key, int) and not isinstance(key, bool) and 0 <= key < len(views):
            return key
        titled = [index for index, view in enumerate(views) if view.title == key]
        if len(titled) == 1:
            return titled[0]
        titles = ", ".join(repr(view.title) for view in views if view.title) or "none"
        raise ValueError(
            f"{argument} names pane {key!r}; this split has panes 0 to {len(views) - 1}, titled {titles}"
        )

    def _shown(self, show: Iterable[int | str] | None) -> tuple[int, ...]:
        if show is None:
            return tuple(range(len(self.views)))
        keys = [show] if isinstance(show, (int, str)) else list(show)
        shown = sorted({self._index(key, "show") for key in keys})
        if not shown:
            raise ValueError("show names no pane; a split draws at least one")
        return tuple(shown)

    def _grid(self, grid: tuple[int, int] | None) -> tuple[int, int] | None:
        if grid is None:
            return None
        if any(isinstance(child, Split) for child in self.children) or self.sizes is not None or self.direction != "row":
            raise ValueError("grid lays the panes out itself; pass it Views alone, without direction, sizes or a nested Split")
        fitting = _grids(len(self.shown))
        grid = tuple(grid)
        if grid not in fitting:
            options = ", ".join(f"({rows}, {columns})" for rows, columns in fitting)
            raise ValueError(
                f"grid is {grid}; {len(self.shown)} shown panes fill {options} with no row or column to spare"
            )
        return grid

    def _placed(self, align: Mapping[int | str, Sequence[int]]) -> dict[int, list[int]]:
        placed: dict[int, list[int]] = {}
        for key, positions in align.items():
            index = self._index(key, "align")
            name = self.views[index].title or f"pane {index}"
            at = list(positions)
            count = _frames(self.views[index])
            if len(at) != count:
                raise ValueError(f"align gives {name} {len(at)} positions, one per frame, and it has {count} frames")
            if any(isinstance(value, bool) or not isinstance(value, int) or value < 0 for value in at):
                raise ValueError(f"align gives {name} {at}; a position is a whole frame number, 0 or more")
            if any(later <= earlier for earlier, later in zip(at, at[1:])):
                raise ValueError(f"align gives {name} {at}; each frame must come after the one before it")
            placed[index] = at
        return placed

    def _distributed(self, placed: dict[int, list[int]]) -> tuple[dict[int, list[float]], tuple[int, ...]]:
        """Normalize: every pane ``align`` does not name spread over the whole playhead.

        The playhead is as long as the longest pane, or as far as an aligned one reaches. A pane of ``n`` frames
        on a playhead ``N`` long has frame ``k`` at ``k * (N - 1) / (n - 1)`` (multiplied first, so its last frame
        lands exactly on the last position); a pane as long as the playhead stays frame for frame, and a pane of
        one frame stands at 0. Mirrors ``distributedAt`` in ``web/src/shell/protocol.ts``.
        """
        counts = [_frames(view) for view in self.views]
        length = max(placed[index][-1] + 1 if index in placed else count for index, count in enumerate(counts))
        spread: dict[int, list[float]] = dict(placed)
        named: list[int] = []
        for index, count in enumerate(counts):
            if index in placed:
                continue
            named.append(index)
            if count == length:
                continue
            spread[index] = [0] if count == 1 else [k * (length - 1) / (count - 1) for k in range(count)]
        return spread, tuple(named)

    def layout(self) -> dict[str, Any]:
        """The tree the page draws, with each pane named by its index."""
        counter = iter(range(len(self.views)))

        def node(split: Split) -> dict[str, Any]:
            children = [node(child) if isinstance(child, Split) else {"pane": next(counter)} for child in split.children]
            if len(children) == 1:
                return children[0]
            shares = split.sizes or [1.0] * len(children)
            return {"split": split.direction, "sizes": list(shares), "children": children}

        return node(self)

    def page_html(self, *, return_url: str | None = None) -> str:
        """Return the whole application with every pane's scene inside it, once."""
        from .together import joined, shown_with

        panes = []
        facts = shown_with(
            document
            for view in self.views
            for document in [view.document, *((view.selection or {}).get("documents") or [])]
        ) if len(self.views) > 1 else None
        # Every scene goes in a data block of its own, named from the payload: one script holding every pane's scene
        # passed what the page's engine can hold in one string at a million sites (two panes, 693 MB), and a script
        # that assigns it would keep its text alive after it ran (`web/src/served.ts`).
        blocks: list[str] = []

        def block(document: Any) -> dict[str, str]:
            name = f"cavitas-pane-{len(blocks)}"
            text = json.dumps(document, separators=(",", ":")).replace("</", "<\\/")
            blocks.append(f'<script type="application/json" id="{name}">{text}</script>')
            return {"$block": name}

        for index, view in enumerate(self.views):
            pane: dict[str, Any] = {"scene": block(packed(joined(view.document, facts), display=True))}
            if view.title:
                pane["title"] = view.title
            if view.selection is not None:
                documents = view.selection.get("documents") or []
                pane["selection"] = {**view.selection, "documents": [block(packed(joined(one, facts), display=True)) for one in documents]}
            if index in self.at:
                pane["at"] = self.at[index]
            if index in self.spread:
                pane["spread"] = True
            panes.append(pane)
        payload = {
            "version": PANES_VERSION,
            "layout": self.layout(),
            "show": list(self.shown),
            **({"grid": list(self.grid)} if self.grid else {}),
            "link": {"camera": list(self.link)},
            **({"distribute": self.distribute} if self.distribute != "leading" else {}),
            "panes": panes,
        }
        encoded = json.dumps(payload, separators=(",", ":")).replace("</", "<\\/")
        script = f'<script type="application/json" id="cavitas-panes">{encoded}</script>' + "".join(blocks) + features_block(self) + boot_script()
        if return_url is not None:
            script += f"<script>window.__CAVITAS_RETURN__={json.dumps(return_url)};</script>"
        page = bundle_html()
        index = page.find(_SCENE_MARKER)
        if index < 0:
            raise ValueError("the Cavitas viewer bundle has no <head> to attach the panes to")
        cut = index + len(_SCENE_MARKER)
        return page[:cut] + script + page[cut:]

    # ------------------------------------------------------------ requests ----

    def _pane(self, request: Mapping[str, Any]) -> View:
        index = request.get("pane")
        views = self.views
        if not isinstance(index, int) or not 0 <= index < len(views):
            raise ValueError(f"the request names pane {index!r}, and this split holds {len(views)}")
        return views[index]

    def export_request(self, request: Mapping[str, Any]) -> dict[str, Any]:
        return self._pane(request).export_request(request)

    def browse_request(self, request: Mapping[str, Any]) -> dict[str, Any]:
        return self._pane(request).browse_request(request)

    def item_request(self, request: Mapping[str, Any]) -> dict[str, Any]:
        return self._pane(request).item_request(request)

    def search_request(self, request: Mapping[str, Any]) -> dict[str, Any]:
        return self._pane(request).search_request(request)

    def agent_request(self, request: Mapping[str, Any]) -> dict[str, Any]:
        return self._pane(request).agent_request(request)

    def compute_request(self, request: Mapping[str, Any]) -> dict[str, Any]:
        told = features_question(self, request)
        if told is not None:
            return told
        return self._pane(request).compute_request(request)

    def _take(self, payload: Any) -> None:
        """File one reported state under the pane that reported it."""
        state = _validate(payload)
        pane = state.get("pane") if state is not None else None
        if isinstance(pane, int) and 0 <= pane < len(self.states):
            self.states[pane] = state

    def _record(self, body: bytes) -> None:
        try:
            self._take(json.loads(body.decode("utf-8")))
        except (UnicodeDecodeError, ValueError):
            return

    def _bind(self, transport: Any) -> None:
        super()._bind(transport)
        for index, view in enumerate(self.views):
            view.transports.append(_PaneChannel(transport, self.states, index))
        if isinstance(transport, WidgetTransport):
            transport.widget.observe(lambda change: self._take(change["new"]), names="state")

    def _state_sink(self, transport: LoopbackTransport) -> Any:
        return self._record

    def _caption(self) -> str:
        return " | ".join(view.title or f"pane {index + 1}" for index, view in enumerate(self.views))

    def __repr__(self) -> str:
        titles = ", ".join(view.title or f"pane {index + 1}" for index, view in enumerate(self.views))
        details = [f"{len(self.views)} panes: {titles}", f"link={'+'.join(self.link) or 'off'}"]
        if self.distribute != "leading":
            details.append(f"distribute={self.distribute}")
        if self.mode:
            details.append(f"mode={self.mode}")
        if self.open_url:
            details.append(self.open_url)
        return "Split(" + ", ".join(details) + ")"
