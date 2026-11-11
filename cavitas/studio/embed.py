"""A scene as one small HTML fragment: a page's embed, drawn by a Canvas 2D painter with no library and no network.

The page is the core and the features an export takes, each a prebuilt chunk in ``assets/embed`` listed with its size in ``manifest.json`` (`spec/library/embed.md`); only the chosen features' data is written. It draws what the viewer draws at its defaults: every atom once, where the lattice box places it (`box.placement`), lit in the `soft` band from the default light, sticks between atoms bonded at the image they are drawn in, depth fog at level 1 towards a white ground, and the cell's edges. Positions travel as a bit stream, each axis quantised to at most ``EMBED_STEP`` angstrom and grouped by element. Bonds are not sent: the page joins drawn atoms closer than the scene's own pair cutoff, and the pairs where that and the viewer's drawn bonds disagree travel as corrections, so the page draws exactly the viewer's sticks.
"""

from __future__ import annotations

import base64
import json
import warnings
from collections.abc import Iterable
from functools import lru_cache
from importlib.resources import files
from pathlib import Path
from typing import Any

import numpy as np

from ..bonding import Bonding, resolve_bonding
from ..colors import element_color
from ..radii import covalent_radius
from .box import _bonds, _guest_molecules, frame_coordinates, placement
from .cell_origin import resolved_window, window_from_box

#: The largest quantisation step of a position, in angstrom.
EMBED_STEP = 0.03

#: A host embed's size past which it is cut off, script and all: a claude.ai Whiteboard's.
EMBED_LIMIT = 16_000

#: The viewer's defaults: an atom is its covalent radius times this, never thinner than a stick of this radius in angstrom.
ATOM_SCALE = 0.5
STICK_RADIUS = 0.12

#: The fields of a scene document's bonding entry that make the rule, without its digest and descriptions.
BONDING_FIELDS = ("schema", "radii", "scale", "offset", "min_length", "metal_metal", "pairs")


#: What the page reads its data from when the data travels beside it: the host's store for the embed's own state.
HOST_STATE = "appifactEmbed.load()"


@lru_cache(maxsize=1)
def _manifest() -> dict[str, Any]:
    return json.loads(files("cavitas.studio").joinpath("assets", "embed", "manifest.json").read_text(encoding="utf-8"))


def _chunk(name: str) -> str:
    return files("cavitas.studio").joinpath("assets", "embed", f"{name}.js").read_text(encoding="utf-8")


def embed_features() -> list[dict[str, Any]]:
    """What an embed can carry: the core, then each feature in the order a page runs them, with its characters, the features it needs and when ``features="auto"`` takes it."""
    manifest = _manifest()
    core = {
        "name": "core",
        "characters": manifest["core"],
        "needs": [],
        "auto": "always",
        "what": "decode, bonds, spheres and sticks in the soft band, cell edges, left-drag trackball, resize",
    }
    rows = [core]
    for name in manifest["order"]:
        rows.append({"name": name, **manifest["features"][name]})
    return rows


def _chosen(facts: dict[str, bool], features: str | Iterable[str], exclude: Iterable[str]) -> list[str]:
    """The features a page takes, in running order: ``features`` ("auto" or names) and what they need, less ``exclude`` and what needs it."""
    manifest = _manifest()
    listed = manifest["features"]
    order = manifest["order"]
    asked = [] if isinstance(features, str) else list(features)
    unwanted = list(exclude)
    if isinstance(features, str) and features != "auto":
        raise ValueError(f'features is "auto" or a list of names; not {features!r}. The names are: {", ".join(order)}')
    unknown = [name for name in [*asked, *unwanted] if name not in listed]
    if unknown:
        raise ValueError(f"no embed feature is called {', '.join(map(repr, unknown))}; the features are: {', '.join(order)} (cavitas.embed_features() lists them)")
    if features == "auto":
        taken = set()
        for name in order:
            rule = listed[name]["auto"]
            if rule == "always" or facts.get(rule, False):
                taken.add(name)
        if "playback" in taken:
            for name in order:
                if listed[name]["auto"] == "playback":
                    taken.add(name)
    else:
        taken = set(asked)
    growing = True
    while growing:
        before = len(taken)
        for name in list(taken):
            taken.update(listed[name]["needs"])
        growing = len(taken) != before
    if "playback" in taken and not facts["frames"]:
        raise ValueError("playback needs a run of more than one frame; this scene has one. Leave playback and rates out of features=")
    gone = set(unwanted)
    shrinking = True
    while shrinking:
        before = len(gone)
        for name in taken:
            if set(listed[name]["needs"]) & gone:
                gone.add(name)
        shrinking = len(gone) != before
    dragged = sorted((gone & taken) - set(unwanted))
    if dragged:
        warnings.warn(f"leaving out {', '.join(sorted(set(unwanted)))} also leaves out {', '.join(dragged)}, which need it", stacklevel=3)
    return [name for name in order if name in taken - gone]


def _encoded(document: dict[str, Any], features: str | Iterable[str], exclude: Iterable[str]) -> tuple[list[str], str]:
    """The features a page of ``document`` takes and the JSON text they draw from."""
    from .web import _Sites

    lattice = np.round(np.asarray(document["lattice"]["matrix"], dtype=float), 5)
    window = resolved_window(document["style"].get("window") or window_from_box(None), _Sites(document["sites"]))
    symbols = []
    cartesian = []
    for site in document["sites"]:
        symbols.append(site["symbol"])
        cartesian.append(site["cartesian"])
    cartesian = np.asarray(cartesian, dtype=float)
    frames = frame_coordinates(document)
    if len(frames) > 1:
        cartesian = np.asarray(frames[0], dtype=float)
    images = placement(document, window, cartesian)
    drawn = cartesian + images @ lattice

    guest_of = {}
    for molecule in _guest_molecules(document):
        for site, _ in molecule:
            guest_of[site] = [member for member, _ in molecule]
    instances = {}
    for site in range(len(symbols)):
        instances[(site, tuple(images[site].tolist()))] = site
    completion = []
    for start, end, image in _bonds(document):
        reached = tuple((images[start] + np.asarray(image)).tolist())
        if reached == tuple(images[end].tolist()):
            continue
        back = tuple((images[end] - np.asarray(image)).tolist())
        for site, at in ((end, reached), (start, back)):
            shift = np.asarray(at) - images[site]
            for member in guest_of.get(site, [site]):
                key = (member, tuple((images[member] + shift).tolist()))
                if key not in instances:
                    instances[key] = len(symbols) + len(completion)
                    completion.append((member, tuple(shift.tolist())))

    facts = {
        "completion": bool(completion),
        "parts": any(part.get("edge") for part in document["parts"]),
        "frames": len(frames) > 1,
    }
    chosen = _chosen(facts, features, exclude)
    if "completion" not in chosen:
        for key, at in list(instances.items()):
            if at >= len(symbols):
                del instances[key]
        completion = []
    if "playback" not in chosen:
        frames = frames[:1]

    elements = sorted(set(symbols))
    order = sorted(range(len(symbols)), key=lambda at: elements.index(symbols[at]))
    place = {old: new for new, old in enumerate(order)}
    drawn = drawn[order]
    codes = np.asarray([elements.index(symbols[at]) for at in order])

    low = np.round(drawn.min(axis=0), 4)
    extent = drawn.max(axis=0) - low
    widths = []
    steps = []
    for span in extent.tolist():
        width = max(1, int(np.ceil(np.log2(span / EMBED_STEP + 1))))
        widths.append(width)
        steps.append(span / (2**width - 1) if span > 0 else 0.0)
    stored = np.rint((drawn - low) / np.where(np.asarray(steps) > 0, steps, 1)).astype(np.int64)
    index_width = max(1, int(np.ceil(np.log2(len(symbols)))))
    stream = []
    for row in stored.tolist():
        for value, width in zip(row, widths):
            stream.append(format(value, f"0{width}b"))
    for site, shift in completion:
        if max(abs(value) for value in shift) > 2:
            raise ValueError(f"site {site} completes a bond {shift} cells away; the embed carries at most 2")
        stream.append(format(place[site], f"0{index_width}b"))
        stream.append(format((shift[0] + 2) * 25 + (shift[1] + 2) * 5 + shift[2] + 2, "07b"))
    motion = None
    if len(frames) > 1:
        inverse = np.linalg.inv(lattice)
        shifts = []
        for frame in frames[1:]:
            fractional = (np.asarray(frame, dtype=float)[order] - np.asarray(frames[0], dtype=float)[order]) @ inverse
            shifts.append((fractional - np.round(fractional)) @ lattice)
        shifts = np.asarray(shifts)
        motion = {
            "n": len(frames),
            "o": [],
            "s": [],
            "b": [],
            "r": float(document["frames"].get("fps", 12.0)),
            "a": bool(document["frames"].get("autoplay", False)),
            "l": document["frames"].get("labels"),
        }
        quantised = np.zeros(shifts.shape, dtype=np.int64)
        for code in range(len(elements)):
            members = codes == code
            lows = []
            moves = []
            bits_used = []
            for axis in range(3):
                values = shifts[:, members, axis]
                least = round(float(values.min()), 4)
                span = float(values.max()) - least
                width = max(1, int(np.ceil(np.log2(span / EMBED_STEP + 1))))
                step = span / (2**width - 1) if span > 0 else 0.0
                quantised[:, members, axis] = np.rint((values - least) / (step or 1))
                lows.append(least)
                moves.append(step)
                bits_used.append(width)
            motion["o"].append(lows)
            motion["s"].append(moves)
            motion["b"].append(bits_used)
        for frame in quantised.tolist():
            for atom, row in enumerate(frame):
                for axis, value in enumerate(row):
                    stream.append(format(value, f"0{motion['b'][codes[atom]][axis]}b"))
    packed = "".join(stream)
    packed += "0" * (-len(packed) % 8)
    payload = base64.b64encode(int(packed, 2).to_bytes(len(packed) // 8, "big") if packed else b"").decode()
    decoded = list(low + stored * np.asarray(steps))
    for site, shift in completion:
        moved = []
        for axis in range(3):
            moved.append(decoded[place[site]][axis] + (shift[0] * lattice[0, axis] + shift[1] * lattice[1, axis] + shift[2] * lattice[2, axis]))
        decoded.append(np.asarray(moved))
    decoded = np.asarray(decoded)
    codes = np.concatenate([codes, np.asarray([elements.index(symbols[site]) for site, _ in completion], dtype=int)]).astype(int)
    drawn_index = {}
    for (site, image), at in instances.items():
        drawn_index[(site, image)] = place[at] if at < len(symbols) else at

    rule = document.get("bonding")
    bonding = Bonding(**{key: rule[key] for key in BONDING_FIELDS}) if rule else resolve_bonding(None)
    cutoffs = np.zeros((len(elements), len(elements)))
    for first, first_symbol in enumerate(elements):
        for second, second_symbol in enumerate(elements):
            cutoffs[first, second] = round(bonding.cutoff(first_symbol, second_symbol), 4)

    drawn_images = {}
    for (site, image), at in drawn_index.items():
        drawn_images.setdefault(site, []).append((image, at))
    wanted = set()
    for start, end, image in _bonds(document):
        for at, first in drawn_images[start]:
            second = drawn_index.get((end, (at[0] + image[0], at[1] + image[1], at[2] + image[2])))
            if second is not None:
                wanted.add(tuple(sorted((first, second))))
    found = set()
    for first in range(len(decoded)):
        delta = decoded[first + 1:] - decoded[first]
        reach = cutoffs[codes[first], codes[first + 1:]]
        squared = (delta**2).sum(axis=1)
        for offset in np.flatnonzero((squared <= reach * reach) & (squared > 0) & (reach > 0)).tolist():
            found.add((first, first + 1 + offset))

    parts = []
    for part in document["parts"]:
        edge = part.get("edge")
        if not edge:
            continue
        members = []
        for (site, _), at in drawn_index.items():
            if site in part["sites"]:
                members.append(at)
        parts.append([edge["color"], edge["width"], sorted(members)])

    elements_data = []
    for code, symbol in enumerate(elements):
        radius = max(ATOM_SCALE * covalent_radius(symbol), STICK_RADIUS)
        elements_data.append([symbol, element_color(symbol), round(radius, 3), int((codes[:len(symbols)] == code).sum())])

    corner = np.asarray(window["origin"], dtype=float) + np.asarray(window.get("offset", (0, 0, 0)), dtype=float)
    data = {
        "e": elements_data,
        "o": low.tolist(),
        "s": steps,
        "b": widths,
        "p": payload,
        "O": np.round(corner @ lattice, 5).tolist(),
        "L": lattice.reshape(-1).tolist(),
        "k": cutoffs.reshape(-1).tolist(),
        "x": sorted(found - wanted),
        "y": sorted(wanted - found),
        "r": STICK_RADIUS,
    }
    if "completion" in chosen:
        data["n"] = len(completion)
        data["w"] = index_width
    if "borders" in chosen:
        data["q"] = parts
    if motion is not None:
        data["f"] = motion
    return chosen, json.dumps(data, separators=(",", ":"))


def embed_data(document: dict[str, Any], *, features: str | Iterable[str] = "auto", exclude: Iterable[str] = ()) -> str:
    """The JSON text an embed of ``document`` with these features draws from: positions, bonds' corrections, and what each feature reads."""
    return _encoded(document, features, exclude)[1]


def _page(chosen: list[str], data: str) -> str:
    code = [_chunk("core")]
    for name in chosen:
        code.append(_chunk(name))
    return f'<canvas id="v" tabindex="0" aria-label="Structure"></canvas><script>cavitasEmbed={{D:{data}}};{"".join(code)}cavitasEmbed.start()</script>'


def _admitted(text: str, what: str, limit: int | None, chosen: list[str], data: str) -> str:
    if limit is None or len(text) <= limit:
        return text
    manifest = _manifest()
    costs = [f"core {manifest['core']:,}"]
    for name in chosen:
        costs.append(f"{name} {manifest['features'][name]['characters']:,}")
    costs.append(f"data {len(data):,}")
    raise ValueError(
        f"the embed's {what} is {len(text):,} characters, over the limit of {limit:,}: {', '.join(costs)}. "
        "Leave features out with exclude=[...], carry the data in the host's state with embed_parts(), embed fewer frames or a "
        "smaller cell, or pass limit=None to write it anyway."
    )


def embed_html(
    document: dict[str, Any], *, features: str | Iterable[str] = "auto", exclude: Iterable[str] = (), limit: int | None = EMBED_LIMIT
) -> str:
    """The scene in ``document`` as one HTML fragment, its data inside it, with the features asked for (``"auto"``: those the scene uses)."""
    chosen, data = _encoded(document, features, exclude)
    return _admitted(_page(chosen, data.replace("</", "<\\/")), "page", limit, chosen, data)


def embed_parts(
    document: dict[str, Any], *, features: str | Iterable[str] = "auto", exclude: Iterable[str] = (), limit: int | None = EMBED_LIMIT
) -> tuple[str, str]:
    """The page and its data apart: the page reads the data from the host's embed state (``appifactEmbed.load()``), each under ``limit``."""
    chosen, data = _encoded(document, features, exclude)
    return _admitted(_page(chosen, HOST_STATE), "page", limit, chosen, ""), _admitted(data, "state", limit, chosen, data)


def write_embed(
    document: dict[str, Any], path: str | Path | None, *, features: str | Iterable[str] = "auto", exclude: Iterable[str] = (),
    limit: int | None = EMBED_LIMIT,
) -> str:
    page = embed_html(document, features=features, exclude=exclude, limit=limit)
    if path is not None:
        Path(path).write_text(page, encoding="utf-8")
    return page
