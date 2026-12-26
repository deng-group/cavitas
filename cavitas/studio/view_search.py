"""The cavity search a shown view answers for its page: the scene, or one member of a set."""

from __future__ import annotations

from collections.abc import Mapping
from functools import partial
from time import perf_counter
from typing import Any

from .document import build_scene_document
from .document_codec import packed
from .scene_search import _search_key
from ..feature import Job, Refused, command
from ..queries import Busy


def _length(value: Any) -> float | None:
    """One length off a posted request, or ``None`` for anything that is not one.

    A search parameter the page did not send and one it sent as a string are the
    same thing here: a number nobody asked for, so the search runs as the session
    would have run it. Rejecting rather than coercing is what keeps a malformed
    request from quietly changing what a scene means.
    """
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


class SceneSearch:
    """What a view does when its page asks for cavities: search the scene, or one member of a set."""

    def search_request(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Find the cavities of the scene on screen, and hand the scene back.

        This is the one thing the panel cannot do for itself. Everything else it
        offers is arithmetic on a document it already holds -- repeating the
        lattice, recolouring a marker, turning a guest -- and a cavity search is
        geometry, in Python, over a structure the page carries only the
        coordinates of.

        It answers with the whole scene rather than with a list of cavities,
        because cavities are not a layer that can be laid over a document built
        without them: a molecule the structure arrived with is named for the
        cavity it sits in, and which cavity that is, is the answer to this
        question. The scene that comes back is therefore the scene the viewer
        would have been built as had the search run first.

        ``index`` names a member of a set whose members ride as documents of
        their own. Without one the viewer's own structure is searched, which is
        the common case and the only one a single scene has. A packed set is
        searched that way too: its members ride as frames of one scene, which
        carries one cavity menu for all of them, so an index over it names
        nothing to rebuild and is ignored rather than refused.

        ``minRadius`` is the floor it runs at, in angstroms: it sets the guest
        probe a cavity must hold (``cavitas.cavity.component.guest_probe``; spec
        rendering/cavities.md). ``minSeparation`` is recorded in the answer but
        no longer read: the cavity component makes two widest points one cavity
        when a guest centre passes between them (plan 021). The floor is a number
        somebody sets and then presses for, and the press is what tells it from
        the filter over an answer already paid for.

        **The scene that goes to the page is the scene this viewer then has.**
        The search happened here, in this interpreter, over this viewer's own
        structure; a viewer that handed the answer out and kept its old document
        would leave the notebook holding a scene nobody is looking at any more --
        ``cavities`` empty, ``write`` writing a cell with no markers in it, and a
        model saved through the panel losing every marker the panel drew, because
        an export reads the cavity each one names out of this document. So the
        answer is kept as well as sent, and :attr:`analysis` with it, which is
        the form a cavity is passed to :func:`cavitas.insert_guest` in.
        """
        from .web import search_cavities

        started = perf_counter()
        index = request.get("index")
        # A packed set is one scene carrying every member as a frame, and its
        # cavity menu is solved once for the reference frame rather than per
        # frame -- see `FrameSet.cavities`. So an index over it names no member
        # to rebuild, and a page that sends one is asking for the scene.
        if index is not None and self.packed:
            index = None
        min_radius = _length(request.get("minRadius"))
        min_separation = _length(request.get("minSeparation"))
        accuracy = request.get("accuracy") if request.get("accuracy") in ("low", "medium", "exact") else "low"
        # A scene that opens and searches itself is not somebody's question, and
        # twenty frames do it at once as a page loads. The page says which this
        # is; anything that does not say is treated as a press, because every
        # other caller has a person waiting on it. See `cavitas.queries`.
        pressed = request.get("opening") is not True
        prefetch = request.get("prefetch")
        if prefetch is not None and index is None:
            return self._kept_frames(prefetch, pressed)
        if request.get("cachedTrack") is not None and index is None:
            return self._cached_track(request["cachedTrack"], pressed)
        try:
            # Following the frames reads the scene already searched: its cavities, their names and colours are the
            # ones the page lists, and a second search could only give it another set.
            following = request.get("track") is True and index is None and self.analysis is not None
            document = (
                self.document
                if following
                else self._searched_scene(min_radius, min_separation, pressed, accuracy)
                if index is None
                else self._searched_member(int(index), min_radius, min_separation, pressed, accuracy)
            )
            # Every frame searched and followed, only when somebody asks: it is one
            # search per frame. See `cavity_track.py`.
            if index is None and document.get("frames"):
                document["frames"].pop("cavityTrack", None)
            if request.get("track") is True and index is None and (document.get("frames") or {}).get("stream"):
                return {
                    "ok": False,
                    "error": "a streamed trajectory's frames are fetched as it plays, so its cavities are not "
                    "followed: that is one search per frame. Follow them over the frames of interest shown "
                    "as a sequence: cavitas.show(frames, query=...)",
                }
            if request.get("track") is True and index is None and document.get("frames"):
                from ..cavity.tracking import TrackingPolicy
                from .cavity_track import search_frames, track_document

                settings = self.analysis.settings
                bonding, bonds = self._build.get("bonding"), self._build.get("bonds")
                document["frames"]["cavityTrack"] = track_document(
                    document,
                    self.structure,
                    self.analysis,
                    partial(search_cavities, pressed=pressed, bonding=bonding, bonds=bonds, accuracy=settings.accuracy,
                            narrowing=settings.narrowing, region_probe=settings.region_probe, radii=settings.radii),
                    policy=TrackingPolicy(**({} if getattr(self, "_event_frames", None) is None
                                             else {"event_frames": int(self._event_frames)})),
                    boundary_tolerance=float(self._build.get("boundary_molecule_tolerance", 1.0)),
                    each=search_frames,
                    key=lambda structure, guests: _search_key(
                        structure, guests, settings.guest, bonding, None if bonds is None else tuple(bonds),
                        settings.min_radius, settings.min_separation, settings.accuracy,
                        (settings.narrowing, settings.region_probe, settings.radii),
                    ),
                )
        except Busy as full:
            return {"ok": False, "error": str(full)}
        except Exception as failure:  # noqa: BLE001 - the page shows this to somebody
            return {"ok": False, "error": f"{type(failure).__name__}: {failure}"}
        return {
            "ok": True,
            "document": packed(document, display=True),
            # What it cost, so the panel can say so rather than leaving somebody
            # to wonder whether the press registered.
            "seconds": perf_counter() - started,
        }

    def _kept_frames(self, prefetch: Any, pressed: bool) -> dict[str, Any]:
        """Search frames ``prefetch = [start, end)`` of this viewer's sequence at its cavities' settings and keep them,
        so a track asked for afterwards links them without searching; the page asks a batch at a time to show how far
        it has got."""
        frames = self.document.get("frames") or {}
        if self.analysis is None or self.structure is None or not frames.get("count") or frames.get("stream"):
            return {"ok": False, "error": "this scene has no searched sequence whose frames could be searched"}
        try:
            start, end = (int(value) for value in prefetch)
            from .cavity_track import frame_spheres, search_frames
            from .web import search_cavities

            settings = self.analysis.settings
            bonding, bonds = self._build.get("bonding"), self._build.get("bonds")
            started = perf_counter()
            kept = frame_spheres(
                self.document, self.structure, self.analysis,
                partial(search_cavities, pressed=pressed, bonding=bonding, bonds=bonds, accuracy=settings.accuracy,
                        narrowing=settings.narrowing, region_probe=settings.region_probe, radii=settings.radii),
                range(max(0, start), min(int(frames["count"]), end)),
                each=search_frames,
                key=lambda structure, guests: _search_key(
                    structure, guests, settings.guest, bonding, None if bonds is None else tuple(bonds),
                    settings.min_radius, settings.min_separation, settings.accuracy,
                    (settings.narrowing, settings.region_probe, settings.radii),
                ),
            )
        except Busy as full:
            return {"ok": False, "error": str(full)}
        except Exception as failure:  # noqa: BLE001 - the page shows this to somebody
            return {"ok": False, "error": f"{type(failure).__name__}: {failure}"}
        return {"ok": True, "kept": len(kept), "seconds": perf_counter() - started}

    def _cached_track(self, end: Any, pressed: bool) -> dict[str, Any]:
        """Link only cached geometry, beside the next batch's searches, never ahead of them."""
        from ..cavity.tracking import TrackingPolicy
        from .cavity_partial import partial_track
        from .web import search_cavities

        frames = self.document.get("frames") or {}
        if self.analysis is None or self.structure is None or not frames.get("count") or frames.get("stream"):
            return {"ok": False, "error": "this scene has no searched inline sequence"}
        try:
            settings = self.analysis.settings
            bonding, bonds = self._build.get("bonding"), self._build.get("bonds")
            progress_track = partial_track(
                self.document, self.structure, self.analysis,
                partial(search_cavities, pressed=pressed, bonding=bonding, bonds=bonds, accuracy=settings.accuracy,
                        narrowing=settings.narrowing, region_probe=settings.region_probe, radii=settings.radii),
                min(int(frames["count"]), int(end)),
                policy=TrackingPolicy(**({} if getattr(self, "_event_frames", None) is None
                                         else {"event_frames": int(self._event_frames)})),
                boundary_tolerance=float(self._build.get("boundary_molecule_tolerance", 1.0)),
                key=lambda structure, guests: _search_key(
                    structure, guests, settings.guest, bonding, None if bonds is None else tuple(bonds),
                    settings.min_radius, settings.min_separation, settings.accuracy,
                    (settings.narrowing, settings.region_probe, settings.radii),
                ),
            )
        except Exception as failure:  # noqa: BLE001 - the page shows this to somebody
            return {"ok": False, "error": f"{type(failure).__name__}: {failure}"}
        return {"ok": True, "cavityTrack": progress_track}

    def _searched_scene(
        self,
        min_radius: float | None = None,
        min_separation: float | None = None,
        pressed: bool = True,
        accuracy: str = "low",
    ) -> dict[str, Any]:
        """This viewer's own structure, rebuilt with the cavities it has."""
        if self.structure is None:
            raise ValueError(
                "this viewer was read from a written scene and has no structure to search; "
                "open the structure itself to search it"
            )
        from .web import search_cavities

        self.analysis = search_cavities(
            self.structure,
            self.document.get("guestIndices", ()),
            bonding=self._build.get("bonding"),
            bonds=self._build.get("bonds"),
            min_radius=min_radius,
            min_separation=min_separation,
            pressed=pressed,
            accuracy=accuracy,
            **getattr(self, "_cavity_shape", {}),
        )
        from .periodic_context import retain_sequence

        document = build_scene_document(self.structure, cavities=self.analysis, **self._build)
        retain_sequence(self.document, document)
        # What `cavitas.show` stamps on after the build -- how cavitas was launched, the card's picked atoms -- is
        # not the build's to remake, and a scene searched later would otherwise leave the frame card without it.
        for key in ("launch", "picked"):
            if key in self.document:
                document[key] = self.document[key]
        self.document = document
        return self.document

    def _searched_member(
        self,
        index: int,
        min_radius: float | None = None,
        min_separation: float | None = None,
        pressed: bool = True,
        accuracy: str = "low",
    ) -> dict[str, Any]:
        """One member of a set, rebuilt with a cavity search of its own."""
        refusal = self._no_member()
        if refusal is not None:
            raise ValueError(refusal)
        members = self._members.items
        if not 0 <= index < len(members):
            raise IndexError(f"this set has {len(members)} members, so {index} is not one")
        from .selection import member_document

        document = member_document(
            members[index],
            **{
                **self._member_options,
                "cavities": True,
                "min_radius": min_radius,
                "min_separation": min_separation,
                "pressed": pressed,
                "accuracy": accuracy,
            },
        )
        # Filed against the member it belongs to, exactly as the page files it,
        # so stepping away and back does not search the same structure twice and
        # a window opened afterwards opens on the searched scene. The viewer's
        # own document is the member the page opens on, which is the first.
        self._join_list(index, document)
        documents = (self.selection or {}).get("documents") or []
        if index < len(documents):
            from .periodic_context import retain_sequence

            retain_sequence(documents[index], document)
            documents[index] = document
        if index == 0:
            self.document = document
        return document


#: The feature whose page calls the functions below: the cavities it comes with.
CAVITY = "cavitas.cavity"


def _answered(view: Any, asked: Mapping[str, Any]) -> dict[str, Any]:
    answer = view.search_request(asked)
    if not answer.get("ok"):
        raise Refused(answer.get("error") or "the session did not answer")
    return answer


def _asked(min_radius: float | None, min_separation: float | None, accuracy: str, opening: bool) -> dict[str, Any]:
    return {"minRadius": min_radius, "minSeparation": min_separation, "accuracy": accuracy, "opening": opening}


@command(feature=CAVITY, view=True)
def search(view: Any, job: Job, frame: int = 0, member: int | None = None, min_radius: float | None = None,
           min_separation: float | None = None, accuracy: str = "low", opening: bool = False) -> dict[str, Any]:
    """The scene on screen, or structure ``member`` of its set, with its cavities (:meth:`SceneSearch.search_request`)."""
    asked = _asked(min_radius, min_separation, accuracy, opening)
    if member is not None:
        asked["index"] = member
    return {"values": {"document": _answered(view, asked)["document"]}}


@command(feature=CAVITY, view=True)
def follow(view: Any, job: Job, start: int, end: int, frame: int = 0, member: int | None = None, min_radius: float | None = None,
           min_separation: float | None = None, accuracy: str = "low", opening: bool = True) -> dict[str, Any]:
    """Search frames ``start`` to ``end``, the end not included, and keep them for ``link``."""
    return {"values": {"kept": _answered(view, {**_asked(min_radius, min_separation, accuracy, opening), "prefetch": [start, end]})["kept"]}}


@command(feature=CAVITY, view=True)
def link(view: Any, job: Job, end: int | None = None, frame: int = 0, member: int | None = None, min_radius: float | None = None,
         min_separation: float | None = None, accuracy: str = "low", opening: bool = True) -> dict[str, Any]:
    """Link every frame's cavities into a track, and the scene that then holds it; with ``end``, only the first ``end`` frames and only those kept."""
    asked = _asked(min_radius, min_separation, accuracy, opening)
    if end is not None:
        return {"values": {"cavityTrack": _answered(view, {**asked, "cachedTrack": end})["cavityTrack"]}}
    document = _answered(view, {**asked, "track": True})["document"]
    return {"values": {"document": document, "cavityTrack": (document.get("frames") or {}).get("cavityTrack")}}
