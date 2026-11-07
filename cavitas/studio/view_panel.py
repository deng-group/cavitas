"""What a shown view's panel is asked over its channel, and the structure, box, cut and model it hands back."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from .panel_browse import browse_request as _browse_request
from .panel_export import run_export
from .structure_files import DEFAULT_STRUCTURE_SUFFIX, write_structure
from .structures import frame_structure, posed_frames, posed_structure, poses_on_frame, to_ase as _to_ase
from .transport import select_transport


def _with_corner(window: Mapping[str, Any]) -> dict[str, Any]:
    corner = [float(origin) + float(step) for origin, step in zip(window["origin"], window["offset"])]
    return {**window, "corner": corner}


class _Sites:
    """A document's sites as the anchor resolution reads a structure: fractional coordinates and a length."""

    def __init__(self, sites: Sequence[Mapping[str, Any]]) -> None:
        self.frac_coords = [site["fractional"] for site in sites]

    def __len__(self) -> int:
        return len(self.frac_coords)


class PanelRequests:
    """What a view answers once its panel is on screen, and what it reads back out of it."""

    def export_request(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Write what the panel asked for, and answer where it landed.

        The panel is a browser, and a browser saves beside itself. This is the
        other direction: the page says what it drew and this writes the file
        here, on this machine — in the directory the panel's save dialog named,
        or in the session's own if it named none. See
        :mod:`cavitas.studio.panel_export`.
        """
        return run_export(
            request,
            document=self.document,
            structure=self.structure,
            geometry=self.geometry,
            directory=self.save_directory,
        )

    def browse_request(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Say what is in one directory here, so the panel can offer a place to save.

        The dialog the operating system would have shown browses the machine the
        *browser* is on, which over a tunnel is the wrong one — and inside a
        notebook frame the browser will not show it at all. So the panel draws
        the dialog and asks this what is in it. See
        :mod:`cavitas.studio.panel_browse`.
        """
        return _browse_request(request, directory=self.save_directory)

    def panel_state(self) -> dict[str, Any]:
        """What the panel currently has, as it reported it.

        Raises rather than guessing when nothing has been heard: a structure
        that silently dropped the user's adjustments would be worse than none.
        """
        transport = select_transport(self.transports)
        transport.send({"kind": "pull"})
        state = transport.receive()
        if state is None:
            raise RuntimeError(
                f"the panel has not reported its state over the {transport.name} channel yet. "
                + getattr(transport, "unheard", "Display the viewer, then ask for the structure from a later cell.")
            )
        return state

    def move_box(self, box: Any = ..., *, offset: Any = None, tolerance: float | None = None) -> dict[str, Any]:
        """Move the lattice box of this view, on screen if it is shown, and return the box.

        ``box`` is what ``View(box=...)`` takes: ``{"corner": (u, v, w)}``
        (fractional), ``{"sites": [i, j]}`` (atom indices from 0, standing on the
        low faces), a tuple or a list of ints for short, or ``None`` for the
        stored cell. Left out, the box keeps its anchor. ``offset`` slides it by
        a fraction of a cell along a, b, c and ``tolerance`` is in angstroms;
        each left out keeps what the page holds now, a drag by hand included (a
        new ``box`` starts from offset 0). The page applies it as its own panel
        would, except that periodic context is left as it is.
        """
        from .cell_origin import anchor_sites, resolved_window, window_from_box

        current = self._window_now()
        if box is ...:
            asked: dict[str, Any] = {"origin": current["origin"], "offset": current["offset"]}
        else:
            asked = {"offset": (0.0, 0.0, 0.0), **window_from_box(box)}
        asked.setdefault("tolerance", current.get("tolerance", 1.0))
        if offset is not None:
            asked["offset"] = offset
        if tolerance is not None:
            asked["tolerance"] = tolerance
        window = resolved_window(asked, _Sites(self.document["sites"]))
        self.document.setdefault("style", {})["window"] = window
        message: dict[str, Any] = {"kind": "settings", "patch": {"window": window}}
        if box is not ...:
            anchor = anchor_sites(asked)
            message["anchor"] = {"sites": anchor} if anchor else None
            if anchor:
                self.document["windowAnchor"] = {"sites": anchor}
            else:
                self.document.pop("windowAnchor", None)
        for transport in self.transports:
            transport.send(message)
        return _with_corner(window)

    def _window_now(self) -> dict[str, Any]:
        """The box the page last reported, a drag by hand included; the one this view holds if it has not reported."""
        try:
            reported = self.panel_state().get("window")
        except RuntimeError:
            reported = None
        return dict(reported or self.document.get("style", {}).get("window")
                    or {"origin": [0.0, 0.0, 0.0], "offset": [0.0, 0.0, 0.0], "tolerance": 1.0})

    @property
    def box(self) -> dict[str, Any]:
        """The lattice box the panel holds, a drag by hand included: ``origin``, ``offset``, ``tolerance`` and the ``corner`` they make."""
        return _with_corner(self._window_now())

    def move_cut(self, cut: Any = ..., *, hkl: Any = None, distance: float | None = None) -> dict[str, Any] | None:
        """Set the cut plane of this view, on screen if it is shown, and return it.

        ``cut`` is what ``View(cut=...)`` takes: ``{"hkl": (h, k, l), "distance": d}``,
        or ``None`` for no cut. ``hkl`` and ``distance`` change one part; what is
        left out keeps what the page holds now, a drag by hand included. The page
        applies it as its own panel would.
        """
        from .cut_plane import resolved_cut

        current = self._cut_now()
        if cut is None:
            asked = None
        else:
            asked = dict(current or {"hkl": (0.0, 0.0, 1.0), "distance": 0.0}) if cut is ... else dict(cut)
            if hkl is not None:
                asked["hkl"] = hkl
            if distance is not None:
                asked["distance"] = distance
        resolved = resolved_cut(asked)
        self.document.setdefault("style", {})["cut"] = resolved
        for transport in self.transports:
            transport.send({"kind": "settings", "patch": {"cut": resolved}})
        return resolved

    def _cut_now(self) -> dict[str, Any] | None:
        """The plane the page last reported, a drag by hand included; the one this view holds if it has not reported."""
        try:
            state = self.panel_state()
        except RuntimeError:
            state = {}
        if "cut" in state:
            return state["cut"]
        return self.document.get("style", {}).get("cut")

    @property
    def cut(self) -> dict[str, Any] | None:
        """The cut plane the panel holds, a drag by hand included: ``hkl`` and ``distance``, or ``None``."""
        return self._cut_now()

    def cuts(self, frame: int | None = None) -> dict[str, Any]:
        """Where this view's box cuts, as :func:`cavitas.box_cuts` reports it, for the box and frame on screen.

        ``frame`` defaults to the frame the page last reported (0 before it has).
        """
        from .box import cuts_of

        if frame is None:
            try:
                frame = int(self.panel_state().get("frame", 0))
            except RuntimeError:
                frame = 0
        return cuts_of(self.document, self._window_now(), frame)

    def to_pymatgen(self, frame: int | None = None) -> Any:
        """The structure as it stands on screen, every hand adjustment included.

        A scene carrying a sequence hands back the **frame on screen**, adjusted,
        or the frame named by ``frame``. A pose belongs to the frame it was set
        on, so each image comes back with its own adjustments and no other's.
        Nothing is written back to the files the frames were read from.
        """
        state = self.panel_state()
        if self.document.get("frames"):
            index = int(state.get("frame", 0)) if frame is None else int(frame)
            return frame_structure(self.document, poses_on_frame(state, index), self.structure, index)
        if frame is not None:
            raise ValueError(f"this scene carries no frames, so there is no frame {frame}; call to_pymatgen()")
        return posed_structure(self.document, state["poses"], self.structure)

    def posed_frames(self) -> list[Any]:
        """Every image of the sequence, each with its own hand adjustments.

        The way a band prepared by hand comes back: move the guest in the images
        that need it, then take them all, in order, as pymatgen structures.
        """
        return posed_frames(self.document, self.panel_state(), self.structure)

    def to_ase(self, frame: int | None = None) -> Any:
        """The same structure as an ``ase.Atoms``."""
        return _to_ase(self.to_pymatgen(frame))

    def save_structure(self, filename: str | Path) -> Path:
        """Write the structure as it stands on screen, in any format ASE writes.

        The file lands beside the interpreter rather than beside the browser,
        which over a tunnel are two different machines; the panel's own Save
        button is the other way round. CIF when the path carries no extension.
        """
        path = Path(filename)
        if not path.suffix:
            path = path.with_suffix(DEFAULT_STRUCTURE_SUFFIX)
        path = path.expanduser().resolve()
        path.parent.mkdir(parents=True, exist_ok=True)
        return write_structure(path, self.to_pymatgen())

    def save_model(self, filename: str | Path, *, labels: bool = False) -> Path | tuple[Path, ...]:
        """Write the opening scene as a model: GLB, glTF or OBJ.

        The *opening* scene, deliberately. Once a panel is on screen it is the
        only thing that knows what is drawn -- a slider moved, a cavity hidden,
        a guest turned -- and its own Export tab writes that, through
        :func:`cavitas.studio.panel_export.panel_scene`. This writes the picture
        the document describes, with no browser in the loop, which is what a
        script wants: it runs the same way in a notebook, over a tunnel, and in
        a job with no display at all.

        ``labels=True`` carries the cavity ID tags into the model as geometry,
        for a figure that is read away from the screen that could show them.
        """
        from .export import DEFAULT_MODEL_SUFFIX, _prepared, _scene_primitives, document_scene
        from .model_files import write_model

        # `self.structure`, not `to_pymatgen()`: the latter asks the panel where
        # its guests have been moved to, which needs a live page and a channel
        # back. This writes the opening scene, and the opening scene is the
        # structure as it arrived.
        scene = document_scene(self.document, self.structure, geometry=self.geometry)
        return write_model(
            _prepared(Path(filename), DEFAULT_MODEL_SUFFIX),
            _scene_primitives(scene, labels=labels),
        )
