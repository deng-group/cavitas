r"""A picture that is only a key: ``legend=`` on :func:`cavitas.save_frames` and :class:`cavitas.View`.

With it the saved picture is the key alone, a transparent canvas just its size at the picture's density, so a
slide sets it apart from the structure. It stacks any of these, in the order given::

    legend="cavities"                                  # the cavity colours: a bar of free radius, or the families
    legend=["atoms", "cavities"]                       # atoms by element, then the cavity colours, one under the other
    legend={"cavities": {"quantity": "volume"}, "atoms": {"elements": ["Al", "O", "C", "H"]},
            "text": ["CI-NEB, frame 7", r"$E_\mathrm{a}$ = 0.41 eV"], "layout": "row", "box": True}

``cavities`` is the markers' own scale under ``cavity_color_by="size"`` (ends pinned by ``cavity_size_range``
included), and one swatch per family under ``"group"``. ``atoms`` lists the structure's elements in Hill order,
``parts`` every outlined part, ``arrows`` what ``arrow_legend`` would list, ``text`` the caller's lines, ``shapes``
one swatch for each ``label`` the ``shapes=`` carry: a short line, solid or dashed, for a line, a disc for a solid.
Any entry, and the whole, takes ``box=``. :data:`ENTRIES` holds every key; ``docs/legend.md`` is the guide and
``web/src/viewer/legend/`` draws it.
"""

from __future__ import annotations

from typing import Any, Mapping

from ..colors import element_colors
from .arrows import _number, arrow_legend
from .atom_text import _written
from .labels import label_runs

ALIGNS = ("start", "center", "end")

#: Each entry's keys and what it is when the call leaves one out. ``size`` None takes the stack's; ``layout`` None
#: is :data:`FLOWS`'s first, or "auto" when the key's layout is "auto".
ENTRIES: dict[str, dict[str, Any]] = {
    "cavities": {"quantity": "radius", "layout": None, "length": 160.0, "thickness": 10.0, "size": None,
                 "ticks": None, "title": None, "opacity": None, "box": None},
    "atoms": {"elements": None, "sizes": "drawn", "labels": {}, "layout": None, "width": None, "size": None,
              "title": None, "box": None},
    "parts": {"parts": None, "labels": {}, "layout": None, "width": None, "size": None, "title": None, "box": None},
    "text": {"lines": [], "align": "start", "layout": None, "width": None, "size": None, "box": None},
    "arrows": {"labels": {}, "kinds": "inked", "layout": None, "size": None, "box": None},
    "shapes": {"layout": None, "width": None, "size": None, "title": None, "box": None},
}

#: The layouts each entry takes, its default first. A bar and the arrow rows cannot wrap.
FLOWS = {
    "cavities": ("row", "column", "auto"),
    "atoms": ("row", "column", "wrap", "auto"),
    "parts": ("row", "column", "wrap", "auto"),
    "text": ("column", "row", "wrap", "auto"),
    "arrows": ("column", "row", "auto"),
    "shapes": ("column", "row", "wrap", "auto"),
}

#: The stack's own keys. ``width`` is where "wrap" breaks; ``fit`` the (width, height) box "auto" fits.
STACK: dict[str, Any] = {"layout": "column", "width": None, "fit": None, "gap": None, "align": "start", "size": 12.0,
                         "box": None}

#: ``box=True``; a dict overrides any of these. "ground" is the picture's background, "ink" the text's colour.
BOX: dict[str, Any] = {"fill": "ground", "border": "ink", "width": 0.75, "padding": 6.0, "radius": 3.0}


def legend_spec(value: Any, document: Mapping[str, Any]) -> dict[str, Any] | None:
    """The ``legend`` a document carries for ``value``, None when off, refused by name if it is not one."""
    if value is None or value is False:
        return None
    given = _given(value)
    unknown = sorted(set(given) - set(ENTRIES) - set(STACK))
    if unknown:
        raise ValueError(f"legend= takes the entries {', '.join(ENTRIES)} and the keys {', '.join(STACK)}; not {', '.join(unknown)}")
    stack = {**STACK, **{key: given[key] for key in STACK if key in given}}
    size = _positive(stack["size"], "legend size=")
    layout = _choice(stack["layout"], ("column", "row", "wrap", "auto"), "legend layout=")
    width = _width(layout, stack["width"], "legend")
    fit = stack["fit"]
    if layout == "auto":
        if not isinstance(fit, (list, tuple)) or len(fit) != 2 or not all(_number(side) and side > 0 for side in fit):
            raise ValueError(f"legend layout='auto' fits the key in fit=(width, height), CSS pixels above 0; not fit={fit!r}")
        fit = [float(side) for side in fit]
    elif fit is not None:
        raise ValueError(f"legend fit= is the box layout='auto' fits; with layout={layout!r} give no fit, or layout='auto'")
    entries = [_entry(kind, options, size, layout == "auto", document) for kind, options in given.items()
               if kind in ENTRIES and options is not None and options is not False]
    if not entries:
        raise ValueError(f"legend= names no entry; give any of {', '.join(ENTRIES)}")
    return {
        "entries": entries,
        "layout": layout,
        "width": width,
        "fit": fit,
        "gap": size if stack["gap"] is None else _positive(stack["gap"], "legend gap=", zero=True),
        "align": _choice(stack["align"], ALIGNS, "legend align="),
        "box": _box(stack["box"], "legend"),
    }


def refuse_two_keys(document: Mapping[str, Any]) -> None:
    """Refuse ``legend=`` beside ``arrow_legend`` alone: a picture is one key, and ``legend`` can hold the arrows'."""
    if (document.get("arrowLegend") or {}).get("place") == "alone":
        raise ValueError(
            "legend= and arrow_legend={'place': 'alone'} both ask for the picture to be a key; put the arrows in "
            "the one key with legend={'arrows': {...}, ...}, or drop one of them"
        )


def _given(value: Any) -> dict[str, Any]:
    """``value`` as one ordered dict of entries and stack keys."""
    if isinstance(value, str):
        return {value: True}
    if isinstance(value, Mapping):
        return dict(value)
    if isinstance(value, (list, tuple)):
        given: dict[str, Any] = {}
        for item in value:
            pairs = {item: True} if isinstance(item, str) else dict(item) if isinstance(item, Mapping) else None
            if pairs is None:
                raise ValueError(f"each item of legend=[...] is an entry name or {{entry: options}}; not {item!r}")
            for kind, options in pairs.items():
                if kind in given:
                    raise ValueError(f"legend= names {kind!r} twice")
                given[kind] = options
        return given
    raise ValueError(
        f"legend= names what the key holds: one of {', '.join(map(repr, ENTRIES))}, a list of them, "
        f"or a dict of them with {', '.join(STACK)}; not {value!r}"
    )


def _entry(kind: str, options: Any, size: float, automatic: bool, document: Mapping[str, Any]) -> dict[str, Any]:
    if kind == "text" and (isinstance(options, str) or isinstance(options, (list, tuple))):
        options = {"lines": options}
    if options is True:
        options = {}
    if kind == "text" and not isinstance(options, Mapping):
        raise ValueError(f"legend text is a line or a list of lines, $...$ math as in text=, or a dict of {', '.join(ENTRIES['text'])}; not {options!r}")
    if not isinstance(options, Mapping):
        raise ValueError(f"legend {kind}= is True or a dict of {', '.join(ENTRIES[kind])}; not {options!r}")
    unknown = sorted(set(options) - set(ENTRIES[kind]))
    if unknown:
        raise ValueError(f"legend {kind} takes {', '.join(ENTRIES[kind])}; not {', '.join(unknown)}")
    spec = {**ENTRIES[kind], **options}
    spec["size"] = size if spec["size"] is None else _positive(spec["size"], f"legend {kind} size=")
    spec["box"] = _box(spec["box"], f"legend {kind}")
    flows = FLOWS[kind]
    if spec["layout"] is None:
        spec["layout"] = "auto" if automatic else flows[0]
    spec["layout"] = _choice(spec["layout"], flows, f"legend {kind} layout=")
    if spec["layout"] == "auto" and not automatic:
        raise ValueError(
            f"legend {kind} layout='auto' turns with the key's own; give the key layout='auto' and fit=(width, height), "
            "or give this entry 'row' or 'column'"
        )
    if "width" in spec:
        spec["width"] = _width(spec["layout"], spec["width"], f"legend {kind}")
    return {"kind": kind, **RESOLVERS[kind](spec, document)}


def _cavities(spec: dict[str, Any], document: Mapping[str, Any]) -> dict[str, Any]:
    pinned = (document.get("style") or {}).get("cavitySizeRange")
    tracked = (document.get("frames") or {}).get("cavityTrack")
    if not document.get("cavities") and not tracked and pinned is None:
        raise ValueError(
            "legend cavities needs cavity markers or a pinned scale, and this scene has neither; draw a structure "
            "whose cavities cavitas finds, pass cavities=find_cavities(...), or pass cavity_size_range=(low, high)"
        )
    ticks = spec["ticks"]
    if ticks is not None and (isinstance(ticks, (str, bytes)) or not hasattr(ticks, "__iter__")
                              or not all(_number(tick) for tick in ticks)):
        raise ValueError(f"legend cavities ticks= is a list of finite numbers in the quantity's unit, or None; not {ticks!r}")
    opacity = spec["opacity"]
    if opacity is not None and (not _number(opacity) or not 0 <= opacity <= 1):
        raise ValueError(f"legend cavities opacity= is from 0 to 1, or None for the markers' own; not {opacity!r}")
    return {
        **spec,
        "quantity": _choice(spec["quantity"], ("radius", "volume"), "legend cavities quantity="),
        "length": _positive(spec["length"], "legend cavities length="),
        "thickness": _positive(spec["thickness"], "legend cavities thickness="),
        "ticks": None if ticks is None else [float(tick) for tick in ticks],
        "title": _title(spec["title"], "cavities"),
        "opacity": None if opacity is None else float(opacity),
    }


def _atoms(spec: dict[str, Any], document: Mapping[str, Any]) -> dict[str, Any]:
    elements = spec["elements"]
    if elements is not None:
        if isinstance(elements, str) or not isinstance(elements, (list, tuple)) or not elements:
            raise ValueError(f"legend atoms elements= is a list of element symbols, or None for the structure's own; not {elements!r}")
        known = element_colors()
        strange = [symbol for symbol in elements if not isinstance(symbol, str) or symbol.capitalize() not in known]
        if strange:
            raise ValueError(f"legend atoms elements= names {', '.join(map(repr, strange))}, which are not elements")
        elements = [symbol.capitalize() for symbol in elements]
    sizes = _choice(spec["sizes"], ("drawn", "equal"), "legend atoms sizes=")
    return {**_swatches(spec, "atoms"), "elements": elements, "sizes": sizes}


def _parts(spec: dict[str, Any], document: Mapping[str, Any]) -> dict[str, Any]:
    names = [part["name"] for part in document.get("parts") or ()]
    chosen = spec["parts"]
    if chosen is None:
        if not any(part.get("edge") for part in document.get("parts") or ()):
            raise ValueError("legend parts lists the outlined parts, and this scene outlines none; give parts= an edge")
    elif isinstance(chosen, str) or not isinstance(chosen, (list, tuple)) or not chosen:
        raise ValueError(f"legend parts parts= is a list of part names, or None for every outlined part; not {chosen!r}")
    else:
        unknown = [name for name in chosen if name not in names]
        if unknown:
            raise ValueError(f"legend parts names {', '.join(map(repr, unknown))}; the parts are {', '.join(names) or 'none'}")
    return {**_swatches(spec, "parts"), "parts": None if chosen is None else list(chosen)}


def _text(spec: dict[str, Any], document: Mapping[str, Any]) -> dict[str, Any]:
    given = spec["lines"]
    rows = [given] if isinstance(given, str) else list(given) if isinstance(given, (list, tuple)) else None
    if not rows or not all(isinstance(row, str) for row in rows):
        raise ValueError(f"legend text is a line or a list of lines, $...$ math as in text=; not {given!r}")
    return {"lines": [label_runs(row) for row in rows], "texts": rows, "size": spec["size"], "layout": spec["layout"],
            "width": spec["width"], "align": _choice(spec["align"], ALIGNS, "legend text align="), "box": spec["box"]}


def _arrows(spec: dict[str, Any], document: Mapping[str, Any]) -> dict[str, Any]:
    if not document.get("arrows"):
        raise ValueError("legend arrows says what the arrow marks mean, and this scene has none; give arrows= in the same call")
    resolved = arrow_legend({"place": "alone", "size": spec["size"], "layout": "row" if spec["layout"] == "row" else "column",
                             "kinds": spec["kinds"], "labels": spec["labels"]})
    return {"legend": resolved, "layout": spec["layout"], "size": spec["size"], "box": spec["box"]}


def _shapes(spec: dict[str, Any], document: Mapping[str, Any]) -> dict[str, Any]:
    swatches: dict[str, dict[str, Any]] = {}
    for index, shape in enumerate(document.get("shapes") or ()):
        label = shape.get("label")
        if label is None:
            continue
        line = shape.get("line")
        glyph = "disc" if line is None else line["style"]
        swatch = {"key": label, "color": shape["color"], "opacity": shape["opacity"], "glyph": glyph}
        first = swatches.get(label)
        if first is None:
            swatches[label] = {**swatch, "shape": index}
        elif (first["color"], first["opacity"], first["glyph"]) != (swatch["color"], swatch["opacity"], swatch["glyph"]):
            raise ValueError(
                f"legend shapes: shapes[{first['shape']}] and shapes[{index}] share label={label!r} but are drawn "
                f"differently ({first['glyph']} {first['color']} at opacity {first['opacity']}, {glyph} {swatch['color']} at opacity "
                f"{swatch['opacity']}); one label is one swatch, so give them the same color, style and opacity, or two labels"
            )
    if not swatches:
        raise ValueError("legend shapes lists the shapes that carry label=, and this scene has none; give shapes= a label")
    rows = []
    for swatch in swatches.values():
        rows.append({"key": swatch["key"], "runs": label_runs(swatch["key"]), "color": swatch["color"],
                     "opacity": swatch["opacity"], "glyph": swatch["glyph"]})
    return {"swatches": rows, "layout": spec["layout"], "width": spec["width"], "size": spec["size"],
            "title": _title(spec["title"], "shapes") or [], "box": spec["box"]}


RESOLVERS = {"cavities": _cavities, "atoms": _atoms, "parts": _parts, "text": _text, "arrows": _arrows, "shapes": _shapes}


def _swatches(spec: dict[str, Any], kind: str) -> dict[str, Any]:
    labels = spec["labels"]
    if not isinstance(labels, Mapping):
        raise ValueError(f"legend {kind} labels= maps a name to its words; not {labels!r}")
    return {
        "labels": {str(key): label_runs(_written(text, f"a legend {kind} entry")) for key, text in labels.items()},
        "layout": spec["layout"],
        "width": spec["width"],
        "size": spec["size"],
        "title": _title(spec["title"], kind) or [],
        "box": spec["box"],
    }


def _width(layout: str, width: Any, where: str) -> float | None:
    """Where a wrap breaks: needed with layout='wrap', refused without it."""
    if layout == "wrap":
        if width is None:
            raise ValueError(f"{where} layout='wrap' breaks its lines at width=, CSS pixels; give one")
        return _positive(width, f"{where} width=")
    if width is not None:
        raise ValueError(f"{where} width= is where layout='wrap' breaks; with layout={layout!r} give no width, or layout='wrap'")
    return None


def _title(title: Any, kind: str) -> list[dict[str, Any]] | None:
    if title is None:
        return None
    if not isinstance(title, str):
        raise ValueError(f"legend {kind} title= is words, $...$ math as in text=, '' for none, or None; not {title!r}")
    return label_runs(title)


def _box(value: Any, where: str) -> dict[str, Any] | None:
    if value is None or value is False:
        return None
    given = {} if value is True else value
    if not isinstance(given, Mapping) or set(given) - set(BOX):
        raise ValueError(f"{where} box= is True, False, or a dict of {', '.join(BOX)}; not {value!r}")
    box = {**BOX, **given}
    for key in ("fill", "border"):
        if box[key] is not None and not isinstance(box[key], str):
            raise ValueError(f"{where} box {key}= is a CSS colour, 'ground', 'ink' or None; not {box[key]!r}")
    for key in ("width", "padding", "radius"):
        box[key] = _positive(box[key], f"{where} box {key}=", zero=True)
    return box


def _positive(value: Any, what: str, zero: bool = False) -> float:
    if not _number(value) or value < 0 or (value == 0 and not zero):
        raise ValueError(f"{what} is CSS pixels{', 0 or more' if zero else ' above 0'}; not {value!r}")
    return float(value)


def _choice(value: Any, choices: tuple[str, ...], what: str) -> str:
    if value not in choices:
        raise ValueError(f"{what} is one of {', '.join(map(repr, choices))}; not {value!r}")
    return value
