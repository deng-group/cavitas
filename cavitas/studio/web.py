"""The panelled viewer: one built page, carrying one scene document.

This hands a scene to a small application that can change it: repeat the
lattice further, recolour a cavity, move a guest and read the structure back
out. It is the viewer; there was a second one that drew a fixed picture, and
the spellings that reached it are at the bottom of this file. Everything it needs travels inside the page, so it works the same way
inline in a notebook, in a browser popup and over an SSH tunnel.

The application is built from the TypeScript sources in ``web/`` into a single
self-contained HTML file, which ships inside the package. Nothing here knows
what is in it beyond the one line it substitutes: the scene document, as a JSON
data block (``<script type="application/json" id="cavitas-scene">``) the
application reads once and removes.
"""

from __future__ import annotations


import base64
import json
from collections.abc import Iterable, Mapping
from difflib import get_close_matches
from pathlib import Path
from typing import Any, Unpack

from .bundle import BUNDLE_PATH, _SCENE_MARKER, _new_instance_id, bundle_html, scene_page  # noqa: F401 - re-exported for the split module's API
from .document_codec import packed, packed_selection, unpacked, unpacked_selection
from .page import Page
from .embed import EMBED_LIMIT, embed_parts, write_embed
from .feature_requests import FeatureRequests
from .preview import PreviewKeeper, publish_between_cells
from .scene_search import SEARCHES_KEPT, forget_searches, search_cavities  # noqa: F401 - re-exported for the split module's API
from .style_arguments import (
    CAMERA_ARGUMENTS,  # noqa: F401 - re-exported for the split module's API
    SETTINGS_SCHEMA_PATH,  # noqa: F401 - re-exported for the split module's API
    STYLE_ARGUMENTS,  # noqa: F401 - re-exported for the split module's API
    _split_named,  # noqa: F401 - re-exported for the split module's API
    _split_style,  # noqa: F401 - re-exported for the split module's API
    settings_schema,  # noqa: F401 - re-exported for the split module's API
)
from .layer_binding import setting_keyword
from .transport import WidgetTransport
from .view_build import _build_web  # noqa: F401 - re-exported for the split module's API
from .view_panel import PanelRequests, _Sites  # noqa: F401 - re-exported for the split module's API
from .view_search import SceneSearch
from .view_extras import ViewOptions
from .. import __version__
from ..cavity.detection import Cavity
from ..features.page import PageFeatures, features_block
from ..features.settings import feature_settings, settings_by_keyword
from ..queries import Busy


#: What a written scene is called. The double suffix is deliberate: it is JSON,
#: and every tool that reads JSON should read it, while the stem says whose.
#: Whether a live page (the served page, the notebook widget) of a large scene is sent its polyhedra as none yet, with
#: ``polyhedraBuilt: false``, and asks ``polyhedra.json`` for them when they are shown (``spec/rendering/scene-document.md``):
#: ``web/src/html-main.tsx`` watches for them over the route its pages came by. Off, the hulls the document defers
#: (`records.DeferredPolyhedra`) are solved when the page is first built rather than at open.
LAZY_LIVE_POLYHEDRA = True

SCENE_SUFFIX = ".cavitas.json"

#: Bumped when the written file's shape changes, so an old one is refused
#: rather than read under the new shape.
SCENE_FILE_VERSION = 1


#: The search settings a view takes as ``cavity_<name>=``.
CAVITY_SHAPE = ("narrowing", "region_probe", "radii", "depth", "separation")


from .layers import LayerMethods


def _settings_of_features(chosen: PageFeatures | None, options: dict[str, Any], layers: Mapping[str, Any] | None) -> tuple[dict[str, dict[str, Any]], dict[str, Any]]:
    """Where the settings of features stand, given as ``feature_settings=`` or as keywords, and the other options."""
    given = options.get("feature_settings") or {}
    others = {name: value for name, value in options.items() if name not in ViewOptions.__annotations__}
    if not given and not others:
        return {}, options
    listed = (chosen or PageFeatures()).listed()
    keywords = settings_by_keyword(others, listed)
    settings = feature_settings({**given, **{id: {**given.get(id, {}), **values} for id, values in keywords.items()}}, listed)
    # A layer a feature drew carries the feature's settings, so a keyword may name both.
    taken = [name for name in others if settings_by_keyword({name: None}, listed)]
    carried = {setting_keyword(held.get("namespace", ""), name) for layer in (layers or {}).values() if isinstance(layer, Mapping) and (held := layer.get("settings"))
               for name in held.get("schema", {}).get("properties", {})}
    for name in others:
        if name not in taken and name not in carried:
            near = get_close_matches(name, ViewOptions.__annotations__, 3)
            raise TypeError(f"cavitas.View has no keyword {name!r}" + (f"; the nearest it has {'are' if len(near) > 1 else 'is'} {', '.join(near)}" if near else ""))
    return settings, {name: value for name, value in options.items() if name != "feature_settings" and (name not in taken or name in carried)}


class View(SceneSearch, PanelRequests, FeatureRequests, LayerMethods, Page):
    """A prepared Cavitas scene and the ways to present it.

    The document is kept beside the page so a caller can read what was sent —
    which cavities were serialized, which guests carried a pose — without
    parsing HTML back out again.
    """

    def __init__(
        self,
        target: Any,
        *,
        query: str | None = None,
        of: int | None = None,
        value: str | None = None,
        sort: str | None = None,
        fps: float | None = None,
        autoplay: bool = False,
        labels: Iterable[str] | None = None,
        kind: str | None = None,
        structures: str | Path | None = None,
        cavities: Any = None,
        guest: str | None = None,
        embed: bool | None = None,
        guest_indices: Iterable[int] = (),
        parts: Mapping[str, Any] | None = None,
        title: str | None = None,
        width: int | str = "100%",
        height: int = 620,
        repeat: Mapping[str, Any] | None = None,
        layers: Mapping[str, Any] | None = None,
        link_group: str | None = None,
        link_scope: str | None = None,
        link: bool | str | Iterable[str] | None = None,
        features: Iterable[str | Path] | None = None,
        **options: Unpack[ViewOptions],
    ) -> None:
        from ..show import _prepare
        from .volume_layer import with_volume

        chosen = PageFeatures(features) if features is not None else None
        settings_of_features, options = _settings_of_features(chosen, options, layers)
        if layers is not None:  # the settings those layers declare are keywords too (cavitas/studio/layer_settings.py)
            from .layer_settings import with_layer_settings

            layers = with_layer_settings(layers, options)
        volume = with_volume(options)
        vectors = options.pop("vectors", None)
        # What one cavity is, for every search this view runs: ``cavity_narrowing``, ``cavity_region_probe`` and
        # ``cavity_radii`` (:class:`cavitas.cavity.analysis.CavitySearchSettings`).
        shape = {name: options.pop(f"cavity_{name}") for name in CAVITY_SHAPE if f"cavity_{name}" in options}
        # How many frames a split, a merge or a closing must last to be one (:class:`TrackingPolicy`).
        event_frames = options.pop("cavity_event_frames", None)
        trail = options.pop("trail", None)
        place = options.pop("panel_place", None)
        if place is not None:  # the page the panel opens on (cavitas/studio/panel_place.py)
            from .panel_place import open_on_place

            place = open_on_place(place, options)
        scene_keywords = {}
        for name in ("cavity_tolerance", "cavity_overrides", "poses"):
            if name in options:
                scene_keywords[name] = options.pop(name)
        if trail is not None:  # copies of the moving molecule after every frame's atoms (spec/figure/trail.md)
            from .trail import with_trail

            target, parts, options, cavities, trail = with_trail(target, trail, parts, options, cavities)
        prepared = _prepare(
            target,
            query=query,
            of=of,
            value=value,
            sort=sort,
            fps=fps,
            autoplay=autoplay,
            labels=labels,
            kind=kind,
            structures=structures,
            cavities=cavities,
            guest=guest,
            embed=embed,
            guest_indices=guest_indices,
            parts=parts,
            title=title,
            width=width,
            height=height,
            repeat=repeat,
            options=options,
        )
        self.__dict__.update(prepared.__dict__)
        self._features = chosen
        self._cavity_shape = shape
        self._event_frames = event_frames
        for layer_id, description in (layers if layers is not None else self.document.get("layers", {})).items():
            self.layers.set(layer_id, description, notify=False)
        if shape and self.analysis is not None and self.structure is not None and not self.document.get("frames"):
            self._searched_scene(accuracy=self.analysis.settings.accuracy)
        if scene_keywords:
            from .scene_keywords import apply_scene_keywords

            apply_scene_keywords(self.document, **scene_keywords)
        if settings_of_features:
            self.document["featureSettings"] = settings_of_features
        if trail is not None:
            self.document["trail"] = trail
        if volume is not None:  # a probability density over the cell (spec/rendering/volume-data.md)
            self.document["volume"] = volume
        if vectors is not None:  # an arrow at every atom (cavitas/studio/vectors.py)
            from .vectors import site_count, vector_document

            self.document["vectors"] = vector_document(vectors, site_count(self.document))
        if place is not None:
            from .panel_place import place_in_scene

            place_in_scene(self.document, place)
        if link_group is not None:  # pages that move together (cavitas/studio/link_group.py)
            from .link_group import group_document

            self.document["linkGroup"] = group_document(link_group, link_scope, True if link is None else link)
        elif link_scope is not None or link is not None:
            raise ValueError("link_scope= and link= say how a link group is shared; name the group with link_group= as well")
        # A set's members are each titled by their own name, so the scene on
        # screen does not carry the one the caller gave the view as a whole.
        if title is not None:
            self.title = title
        # ``prepared`` is a temporary raw view. Its preview keeper holds a
        # bound callback to that temporary object, so rebuild the keeper after
        # copying the scene state onto this public instance.
        self._pictures = PreviewKeeper(self._redisplay)

    @classmethod
    def _from_document(
        cls,
        document: Mapping[str, Any],
        *,
        height: int = 620,
        width: int | str = "100%",
        structure: Any | None = None,
        analysis: Any | None = None,
        geometry: Mapping[str, Any] | None = None,
        selection: Mapping[str, Any] | None = None,
        build: Mapping[str, Any] | None = None,
    ) -> "View":
        """Create a view from an already serialized scene document.

        This is deliberately private. Public callers build a scene through
        :class:`View`; builders and scene-file readers use this seam after
        they have already done the geometry work.
        """
        self = cls.__new__(cls)
        if height <= 0 or (isinstance(width, int) and width <= 0):
            raise ValueError("viewer dimensions must be positive")
        self.document = document
        self.kind = "structure"
        self.storage = "one"
        # A set of independent structures this page can step through, or None
        # for the single scene that is the common case. See `viewer/selection.py`.
        self.selection = dict(selection) if selection is not None else None
        self._open_page(height=int(height), width=width, instance_id=_new_instance_id())
        self.title = document.get("title") or None
        # The object the scene was built from, kept so a structure asked for
        # later carries the species and site properties a document cannot.
        self.structure = structure
        # The search the markers came out of, or None where the cavities were
        # handed over as a plain list and where there are none. The document
        # carries them serialized; this is what the caller can insert a guest
        # with, and it is replaced when the panel searches. See
        # :meth:`search_request`.
        self.analysis = analysis
        # What the scene was built with, kept because a model saved from the
        # panel has to be bonded the way the document already is.
        self.geometry = dict(geometry or {})
        # Everything else :func:`build_scene_document` was given, so a scene
        # asked to find its own cavities is rebuilt as the same scene with them
        # in it rather than as a second, subtly different one. See
        # :meth:`search_request`.
        self._build = dict(build or {})
        # Where a panel Save lands. None means this session's working directory,
        # which is the machine the interpreter is on rather than the browser's.
        self.save_directory: str | Path | None = None
        # What it takes to build a member the page did not carry, and nothing
        # more: a set past the embed budget keeps its members unbuilt until
        # somebody opens one. See `viewer/selection.py`.
        self._members: Any | None = None
        self._member_options: dict[str, Any] = {}
        # The scene the widget's page was last built from. See :meth:`_redisplay`.
        self._paged: Any = None
        # The document whose large columns this view serves as binary pages, and those pages. See `_fetching_page`.
        self._pieces: tuple[Any, Any] | None = None
        # What decides when the panel's picture of itself is written into the
        # output the notebook saves. See :mod:`cavitas.studio.preview`.
        self._pictures = PreviewKeeper(self._redisplay)
        self.summary = ""
        return self

    @property
    def agent(self) -> Any:
        """The agent channel's message set for this view (``spec/agent/channel.md``); its page asks over ``agent``."""
        from ..agent import agent_of

        return agent_of(self)

    def covering(self, target: Any, *, margin: float = 0, margin_angstrom: float = 0) -> dict[str, Any]:
        """What stands in front of ``target`` in this view as its open page shows it now (``spec/figure/covering.md``).

        Asked over the agent channel, so the page measures its own camera, canvas and drawn scene; the target forms
        and the result are those of :func:`cavitas.covering`, which works the same out without a browser. From inside
        a running notebook cell the widget cannot answer until the cell ends: ask from a shell (``cavitas covering``)
        or use :func:`cavitas.covering` there.
        """
        return self.agent.covering(target, margin=margin, margin_angstrom=margin_angstrom)

    @property
    def cavities(self) -> list[dict[str, Any]]:
        """The cavities as they were serialized, in the order they were given."""
        return self.document["cavities"]

    def embed(
        self,
        path: str | Path | None = None,
        *,
        features: str | Iterable[str] = "auto",
        exclude: Iterable[str] = (),
        limit: int | None = EMBED_LIMIT,
    ) -> str:
        """This scene as one HTML fragment of at most ``limit`` characters, with no library and no network, to rotate, zoom and play inside a host's sealed embed such as a claude.ai Whiteboard; written to ``path`` when given.

        ``features`` is ``"auto"`` (what the scene uses) or a list of names; ``exclude`` leaves names out. ``cavitas.embed_features()`` lists them with their characters (`spec/library/embed.md`)."""
        return write_embed(self.document, path, features=features, exclude=exclude, limit=limit)

    def embed_parts(
        self, *, features: str | Iterable[str] = "auto", exclude: Iterable[str] = (), limit: int | None = EMBED_LIMIT
    ) -> tuple[str, str]:
        """This scene's embed as a page and its data apart, each of at most ``limit`` characters: a host that keeps an embed's own state (a claude.ai Whiteboard's ``html`` element takes the page as ``html`` and the data as ``state``) carries twice what one fragment can. ``features`` and ``exclude`` as for :meth:`embed`."""
        return embed_parts(self.document, features=features, exclude=exclude, limit=limit)

    def page_html(self, *, return_url: str | None = None) -> str:
        """Return the whole application with this scene inside it."""
        return scene_page(self.document, return_url=return_url, selection=self.selection, features=features_block(self))

    def _scene_pieces(self) -> Any:
        """The large columns and layer arrays this view serves for its present document. An earlier document's stay
        served while it had layers read a frame at a time, for the pages that still draw them."""
        from .codec_blocks import ScenePieces

        held = getattr(self, "_pieces", None)
        if held is None or held[0] is not self.document:
            if held is not None and held[1].arrays:
                self.__dict__.setdefault("_earlier_pieces", []).append(held[1])
            self._pieces = (self.document, ScenePieces())
        return self._pieces[1]

    def _fetching_page(self, *, return_url: str | None = None, urls: list[str], live: bool = False) -> str:
        """The application with this scene's large columns left out, for a page that fetches them from this kernel at
        ``urls`` (``spec/rendering/scene-document.md``); the scene whole where it is too small to have any.

        ``live`` is the served page or the notebook widget, which may be sent a large scene's polyhedra as none yet
        and ask for them when shown (:data:`LAZY_LIVE_POLYHEDRA`); a synchronized window, a copy, gets them whole."""
        from .stream_serving import register_scene

        pieces = self._scene_pieces()
        page = scene_page(
            self.document, return_url=return_url, selection=self.selection, pieces=pieces, urls=urls,
            defer_polyhedra=live and LAZY_LIVE_POLYHEDRA, features=features_block(self),
        )
        if pieces.blocks or pieces.arrays or pieces.deferred_polyhedra is not None:
            register_scene(pieces)
        return page

    def link_data(self, urls: list[str]) -> dict[str, Any] | None:
        """This scene as the cavitas app takes it from a linked session's ``data`` route: the document a page would
        carry, its large columns fetched from this kernel at ``urls`` (absolute, since the app is not the page's
        origin), and the set it steps through, if any (``spec/desktop/app.md``, "Notebook links open in the app")."""
        from .bundle import scene_data
        from .document_codec import packed_selection
        from .stream_serving import register_scene

        pieces = self._scene_pieces()
        scene = scene_data(self.document, pieces=pieces, urls=urls)
        if pieces.blocks or pieces.arrays or pieces.deferred_polyhedra is not None:
            register_scene(pieces)
        selection = packed_selection(self.selection, display=True) if self.selection is not None else None
        return {"version": 1, "title": self._caption(), "scene": scene, "selection": selection}

    def bind_members(
        self,
        selection: Any,
        *,
        cavities: bool | Iterable[Cavity] = False,
        guest: str | None = None,
        options: Mapping[str, Any] | None = None,
    ) -> None:
        """Remember how to build a member of this set that was not embedded."""
        self._members = selection
        self._member_options = {"cavities": cavities, "guest": guest, **dict(options or {})}

    @property
    def packed(self) -> bool:
        """Whether this viewer's set rides as frames of one scene.

        The storage Python chose for the set, read back. It decides one thing
        and the same thing everywhere: whether an index names a member this
        session can build. `memberNamed` in `web/src/state/selection.ts` is the
        page's half of it, and the two have to say the same thing.
        """
        return bool((self.selection or {}).get("packed"))

    def _no_member(self) -> str | None:
        """Why an index names no member here, or ``None`` when one does.

        Two different absences, and they were one sentence for both until a
        press of Find on a band was told "this viewer is not showing a set of
        structures" about a set it was plainly showing. A viewer with no set has
        nothing to index. A packed viewer has a set and no documents in it.
        """
        if self.packed:
            return (
                "this viewer's set rides as frames of one scene, so it holds no "
                "member document to hand over"
            )
        if self._members is None:
            return "this viewer is not showing a set of structures"
        return None

    def agent_request(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Answer one agent channel message from the page (`spec/agent/channel.md`)."""
        return self.agent.answer(dict(request.get("agent") or {}))

    def item_request(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Build and hand over one member of the set, by index.

        The page asks for this when it was handed the list and not every
        structure in it. Everything is checked rather than trusted: the index
        comes from a page, and a page served off loopback comes from whoever
        reached the port.
        """
        refusal = self._no_member()
        if refusal is not None:
            return {"ok": False, "error": refusal}
        try:
            index = int(request.get("index", -1))
        except (TypeError, ValueError):
            return {"ok": False, "error": "a member is asked for by index"}
        members = self._members.items
        if not 0 <= index < len(members):
            return {"ok": False, "error": f"this set has {len(members)} members, so {index} is not one"}
        from .selection import member_document

        try:
            document = member_document(members[index], **self._member_options)
        except Busy as full:
            # Already a sentence addressed to whoever pressed, so it is passed
            # on as one rather than dressed up as the name of an exception.
            return {"ok": False, "error": str(full)}
        except Exception as failure:  # noqa: BLE001 - the page shows this to somebody
            return {"ok": False, "error": f"{type(failure).__name__}: {failure}"}
        self._join_list(index, document)
        return {"ok": True, "index": index, "document": packed(document, display=True)}

    def _join_list(self, index: int, document: dict[str, Any]) -> None:
        """Give a member built after the page what it shares with the members the page holds."""
        from .together import shown_with

        documents = (self.selection or {}).get("documents") or []
        facts = shown_with([*(held for at, held in enumerate(documents) if at != index), document])
        if facts is not None:
            document["shownWith"] = facts

    def write(self, path: str | Path) -> Path:
        """Write this scene as data, to be shown again later or elsewhere.

        This is the route out of a batch job. Compute in the job, write the
        file to shared storage, and show it from the login node -- where
        loopback and one forwarded port already work -- rather than needing a
        server on a compute node at all. It carries the documents and the
        frames and nothing else: no page, no bundle, so a newer cavitas draws
        an older file with its own viewer.

        :func:`cavitas.show` reads it back by suffix, so the way to look at one
        is the same call as the way to look at anything else.
        """
        destination = Path(path)
        if not destination.name.endswith(SCENE_SUFFIX):
            destination = destination.with_name(destination.name + SCENE_SUFFIX)
        payload = {
            "version": SCENE_FILE_VERSION,
            "cavitas": __version__,
            "document": packed(self.document),
            "selection": packed_selection(self.selection),
            "height": self.height,
            "width": self.width,
        }
        destination.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
        return destination

    def _bind(self, transport: Any) -> None:
        super()._bind(transport)
        if not isinstance(transport, WidgetTransport):
            return
        # Which scene the widget's page was built from, so a redisplay can tell
        # whether the page it would reload is still the scene this viewer has.
        self._paged = self.document
        # A picture of the panel, for the notebook to keep once this kernel
        # is gone. Published from here rather than from the widget because
        # the display it replaces is the one issued by its id.
        transport.on_preview(self._pictures.offer)
        publish_between_cells(self._pictures)

    def _redisplay(self) -> None:
        """Write the widget's output again, now that it carries a newer picture.

        An output is written once, when it is displayed, so a picture that
        arrived afterwards is only in the saved notebook if the display is
        issued again. It is issued by id, which replaces the output in place
        rather than adding a second copy of the viewer below the first.

        A redisplay reloads the frame, so the page it reloads has to be the
        scene this viewer now has. It was not: the page was built once, when the
        widget was made, and a search run afterwards left this viewer holding
        cavities that its own page knew nothing about -- so the frame came back
        empty and asked for them again, once per viewer, every time a picture
        changed anywhere. The page is rebuilt only when the scene it was built
        from has been replaced, because it is a megabyte and syncing it is the
        expensive half of a redisplay.
        """
        widget = self._widget.widget if self._widget else None
        if widget is None:
            return
        from IPython.display import update_display

        if self.document is not self._paged:
            widget.page = self._widget_page()
            self._paged = self.document
        try:
            update_display(widget, display_id=self.instance_id)
        except Exception:  # noqa: BLE001 - a picture is never worth breaking a cell over
            return

    def preview_png(self) -> bytes | None:
        """The panel's latest picture of itself as PNG bytes, if it has sent one.

        The same image the notebook keeps in the widget's output, handed over
        for a caller that wants to write it somewhere itself.
        """
        image = self._widget.preview() if self._widget else ""
        return base64.b64decode(image) if image else None

    def __repr__(self) -> str:
        details = [self.summary or f"{len(self.document.get('sites', ()))} sites"]
        details.append(f"kind={self.kind}")
        details.append(f"storage={self.storage}")
        if self.mode:
            details.append(f"mode={self.mode}")
        if self.open_url:
            details.append(self.open_url)
        if self.tunnel:
            details.append(f"tunnel={self.tunnel}")
        if self.reverse:
            details.append(f"reverse={self.reverse}")
        if self.page_bytes:
            details.append(f"page={self.page_bytes:,} bytes")
        return "View(" + ", ".join(details) + ")"


def _read_view(path: str | Path) -> "View":
    """A view for a scene written by :meth:`View.write`.

    No geometry runs: the documents are read as they were written, which is the
    point of writing them. A version this code does not understand is refused
    by name rather than read under the wrong meaning.
    """
    payload = json.loads(Path(path).read_text(encoding="utf-8"))
    version = int(payload.get("version", 0))
    if version != SCENE_FILE_VERSION:
        raise ValueError(
            f"{path} is a version {version} scene file; this cavitas writes and reads version "
            f"{SCENE_FILE_VERSION}. Rebuild it with the version of cavitas that made it, or "
            "regenerate it from the structures"
        )
    return View._from_document(
        unpacked(payload["document"]),
        height=int(payload.get("height", 620)),
        width=payload.get("width", "100%"),
        selection=unpacked_selection(payload.get("selection")),
    )


