"""Text labels: words set beside a group of atoms on a picture.

``text=`` is a figure keyword of :func:`cavitas.save_frames` and of
:class:`cavitas.View`::

    text={"HCOO$^*$": [20, 21, 22, 23], "CO$_2$": "guest"}   # text to its atoms
    text={"CO$_2$": {"sites": "guest", "leader": False}}       # text to its atoms and options
    text=[{"text": "A", "sites": [0, 1]}, {"text": "A", "sites": [5]}]   # a list repeats a text
    text=True                                                   # every part, by its name
    text={"CO$_2$": {"sites": "guest", "callout": True}}       # a callout: out on a leader, placed live too
    text={"site": {"point": (4.1, 7.3, 2.0)}}                  # a callout to a point, cartesian angstrom
    text={"centre": {"fractional": (0.5, 0.5, 0.5)}}           # a callout to a point in fractions of the cell
    text={"LC": {"cavity": "A1"}}                               # a callout to a cavity's marker

Sites are what ``arrows=`` takes: indices, an element or a part name. A
label may name a point or a cavity in place of atoms (:data:`TARGETS`); such a
label is always a callout, since nothing is drawn there to stand beside.
``web/src/viewer/labels.ts`` places each label in the emptiest space beside its
group, after the arrows; ``docs/labels.md`` is the guide.

The text is plain as typed, and ``$...$`` is math: a letter italic, a digit or
sign upright, ``_`` and ``^`` lowering and raising the next character or
``{group}`` (two levels deep), and the commands in :data:`SYMBOLS` and
:data:`STYLES`. Each run carries its ``scale`` against the label's size and its
``rise`` above the baseline in units of that size. Python reads
it into runs once, so the page only draws them and a command it would not draw is
refused here, by name. A ``\n`` starts a new line: each run after it carries its
``line`` (absent on the first), and math is read one line at a time.

``halo`` and ``halo_width`` set the border round the glyphs on every kind of text
(``text=``, ``atom_text=``, ``cavity_text=``; a shape's ``text_halo`` and
``text_halo_width``): a CSS colour or ``None`` for none, and its reach beyond the
glyphs in CSS pixels. Left out, each kind keeps its own (:func:`halo_fields`).
"""

from __future__ import annotations

import math
from typing import Any, Mapping

from .arrows import _number, _sites

#: What one label is when the call leaves a key out.
DEFAULTS: dict[str, Any] = {
    "color": None,
    "size": 12.0,
    "margin": 4.0,
    "leader": True,
    "at": None,
    "callout": False,
}

#: What a label may name in place of ``sites``: a point in cartesian angstrom, a point in fractions of the cell, or a cavity by its label.
TARGETS = ("point", "fractional", "cavity")

#: The border keys every kind of text takes beside its own.
HALO = ("halo", "halo_width")

#: Math commands drawn as one character.
SYMBOLS: dict[str, str] = {
    **dict(zip(
        "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi chi psi omega".split(),
        "αβγδεζηθικλμνξπρστυφχψω",
    )),
    **dict(zip("Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega".split(), "ΓΔΘΛΞΠΣΥΦΨΩ")),
    "varepsilon": "ε", "vartheta": "ϑ", "varphi": "ϕ",
    "AA": "Å", "circ": "°", "cdot": "·", "times": "×", "pm": "±", "to": "→", "rightarrow": "→",
    "leftarrow": "←", "leftrightarrow": "↔", "rightleftharpoons": "⇌", "ddagger": "‡", "dagger": "†",
    "infty": "∞", "approx": "≈", "sim": "∼", "leq": "≤", "geq": "≥", "neq": "≠", "prime": "′",
    ",": " ", ";": " ", ":": " ", " ": " ", "quad": " ",
    "$": "$", "%": "%", "_": "_", "{": "{", "}": "}",
}

#: Math commands that set the style of the group they take.
STYLES: dict[str, dict[str, bool]] = {
    "mathrm": {"italic": False, "bold": False},
    "text": {"italic": False, "bold": False, "spaces": True},
    "mathit": {"italic": True, "bold": False},
    "mathbf": {"italic": False, "bold": True},
}

#: Signs math sets as other glyphs than text does: a minus, not a hyphen; the centred asterisk, not the raised one.
MATH_SIGNS = {"-": "\u2212", "*": "\u2217"}

#: Upright Greek capitals, as LaTeX sets them.
UPRIGHT = set("ΓΔΘΛΞΠΣΥΦΨΩ")
#: A script is this much smaller than what it hangs from, down to the second level ({group} two levels deep).
SCRIPT = 0.7
DEEPEST = SCRIPT**2
#: How far a superscript rises and a subscript drops, in units of what it hangs from.
RAISE = 0.42
LOWER = 0.22


def halo_fields(entry: Mapping[str, Any], where: str, color: str = "halo", width: str = "halo_width") -> dict[str, Any]:
    """The document's ``halo`` and ``haloWidth`` for the border keys ``entry`` gives, refused by name; none it leaves out."""
    fields: dict[str, Any] = {}
    if color in entry:
        value = entry[color]
        if value is not None and not (isinstance(value, str) and value.strip()):
            raise ValueError(f"{where} {color}= is a CSS colour for the border round the glyphs, such as '#ffffff', or None for no border; not {value!r}")
        fields["halo"] = value
    if width in entry:
        value = entry[width]
        if not _number(value) or value <= 0:
            raise ValueError(f"{where} {width}= is how far the border reaches beyond the glyphs, CSS pixels above 0; not {value!r}")
        fields["haloWidth"] = float(value)
    return fields


def label_specs(value: Any, document: Mapping[str, Any]) -> list[dict[str, Any]]:
    """The labels a document carries under ``text`` for ``value``, refused by name if it is not one."""
    if value is None or value is False:
        return []
    if value is True:
        parts = document.get("parts") or ()
        if not parts:
            raise ValueError("text=True names each part by its name, and this scene has no parts; give {text: sites}")
        return [_spec({"text": part["name"], "sites": list(part["sites"])}, document) for part in parts]
    if isinstance(value, Mapping):
        return [_spec({**given, "text": text} if isinstance(given, Mapping) else {"text": text, "sites": given}, document) for text, given in value.items()]
    if isinstance(value, (list, tuple)) and value and all(isinstance(entry, Mapping) for entry in value):
        return [_spec(entry, document) for entry in value]
    raise ValueError(
        "text= is {text: sites}, {text: {'sites': ..., option: value}}, a list of dicts each with text and sites, "
        f"or True for every part by its name; not {value!r}"
    )


def _spec(entry: Mapping[str, Any], document: Mapping[str, Any]) -> dict[str, Any]:
    unknown = sorted(set(entry) - {"text", "sites", *TARGETS, *DEFAULTS, *HALO})
    if unknown:
        raise ValueError(f"text= takes text, sites, {', '.join(TARGETS)}, {', '.join(DEFAULTS)} and {', '.join(HALO)}; not {', '.join(unknown)}")
    text = entry.get("text")
    if not isinstance(text, str) or not text.strip():
        raise ValueError(f"a label's text is the words to set; not {text!r}")
    named = []
    for key in ("sites", *TARGETS):
        if key in entry:
            named.append(key)
    if not named:
        raise ValueError(f"label {text!r} names no atoms; give sites= as indices, an element or a part name, or point=, fractional= or cavity=")
    if len(named) > 1:
        raise ValueError(f"label {text!r} names {' and '.join(named)}; give one of them")
    target = None
    if named[0] == "sites":
        sites = _sites(entry["sites"], document)
        if sites == "auto":
            raise ValueError(f"label {text!r} needs named atoms; give sites= as indices, an element or a part name")
    else:
        sites = []
        target = _target(named[0], entry[named[0]], document, text)
    halo = halo_fields(entry, f"label {text!r}")
    spec = {**DEFAULTS, **{key: value for key, value in entry.items() if key not in HALO and key not in TARGETS}}
    for key, zero in (("size", False), ("margin", True)):
        number = spec[key]
        if not isinstance(number, (int, float)) or isinstance(number, bool) or not math.isfinite(number) or number < 0 or (number == 0 and not zero):
            raise ValueError(f"text {key}= is pixels{', 0 or more' if zero else ' above 0'}; not {number!r}")
        spec[key] = float(number)
    if spec["color"] is not None and not isinstance(spec["color"], str):
        raise ValueError(f"text color= is a CSS colour such as '#d1495b', or None; not {spec['color']!r}")
    if not isinstance(spec["leader"], bool):
        raise ValueError(f"text leader= is True or False; not {spec['leader']!r}")
    if not isinstance(spec["callout"], bool):
        raise ValueError(f"text callout= is True or False; not {spec['callout']!r}")
    if target is not None:
        if entry.get("callout") is False:
            raise ValueError(f"label {text!r} names a {named[0]}, where nothing is drawn to stand beside, so it is always a callout; give sites= for a label beside atoms")
        spec["callout"] = True
    at = spec["at"]
    if at is not None:
        numbers = list(at) if isinstance(at, (list, tuple)) else []
        if len(numbers) != 2 or not all(isinstance(n, (int, float)) and not isinstance(n, bool) and math.isfinite(n) for n in numbers):
            raise ValueError(f"text at= is [right, up] angstrom from the group's centre, or None; not {at!r}")
        at = [float(n) for n in numbers]
    return {**spec, "text": text, "sites": sites, "at": at, "runs": label_runs(text), **halo, **({"target": target} if target else {})}


def _target(kind: str, value: Any, document: Mapping[str, Any], text: str) -> dict[str, Any]:
    """The document's ``target`` for a label naming a point or a cavity: ``{"point": [x, y, z]}`` in cartesian angstrom, or ``{"cavity": label}``."""
    if kind == "cavity":
        labels = []
        for cavity in document.get("cavities") or ():
            labels.append(cavity.get("label"))
        if not labels:
            raise ValueError(f"label {text!r} names cavity {value!r}, and this scene carries no cavity markers; draw a structure whose cavities cavitas finds, or give point=")
        if value not in labels:
            raise ValueError(f"label {text!r} names cavity {value!r}, which this scene does not have; it has {', '.join(map(str, labels))}")
        return {"cavity": value}
    numbers = list(value) if not isinstance(value, (str, Mapping)) and hasattr(value, "__iter__") else []
    if len(numbers) != 3 or not all(_number(number) for number in numbers):
        meaning = "x, y, z in angstrom" if kind == "point" else "a, b, c in fractions of the cell"
        raise ValueError(f"label {text!r} {kind}= is three numbers, {meaning}; not {value!r}")
    numbers = [float(number) for number in numbers]
    if kind == "point":
        return {"point": numbers}
    matrix = (document.get("lattice") or {}).get("matrix")
    if not matrix:
        raise ValueError(f"label {text!r} fractional= needs the scene's cell, and this scene has none; give point= in cartesian angstrom")
    cartesian = []
    for axis in range(3):
        cartesian.append(sum(numbers[row] * float(matrix[row][axis]) for row in range(3)))
    return {"point": cartesian}


def label_runs(text: str) -> list[dict[str, Any]]:
    """``text`` as runs of one style each: ``text``, ``italic``, ``bold``, ``scale`` and ``rise``, and ``line`` past the first ``\n``."""
    runs: list[dict[str, Any]] = []
    for line, words in enumerate(text.split("\n")):
        for run in _line_runs(words, text):
            runs.append({**run, "line": line} if line else run)
    return runs


def _line_runs(text: str, whole: str) -> list[dict[str, Any]]:
    runs: list[dict[str, Any]] = []
    plain: list[str] = []
    index = 0

    def flush() -> None:
        if plain:
            _append(runs, "".join(plain), italic=False, bold=False, scale=1.0, rise=0.0)
            plain.clear()

    while index < len(text):
        if text.startswith("\\$", index):
            plain.append("$")
            index += 2
        elif text[index] == "$":
            end = _closing_dollar(text, index + 1, whole)
            flush()
            _Math(text[index + 1 : end], runs).read()
            index = end + 1
        else:
            plain.append(text[index])
            index += 1
    flush()
    return runs


def _closing_dollar(text: str, start: int, whole: str) -> int:
    index = start
    while index < len(text):
        if text[index] == "\\":
            index += 2
            continue
        if text[index] == "$":
            return index
        index += 1
    raise ValueError(f"label {whole!r} opens math with $ and never closes it on the same line; a \\n ends math as it ends the line")


def _append(runs: list[dict[str, Any]], text: str, *, italic: bool, bold: bool, scale: float, rise: float) -> None:
    last = runs[-1] if runs else None
    style = {"italic": italic, "bold": bold, "scale": round(scale, 4), "rise": round(rise, 4)}
    if last and all(last[key] == value for key, value in style.items()):
        last["text"] += text
    else:
        runs.append({"text": text, **style})


class _Math:
    """One ``$...$`` read into runs, by recursive descent."""

    def __init__(self, source: str, runs: list[dict[str, Any]]):
        self.source = source
        self.runs = runs
        self.index = 0

    def read(self) -> None:
        while self.index < len(self.source):
            self.atom(italic=None, bold=False, scale=1.0, rise=0.0, spaces=False)

    def atom(self, *, italic: bool | None, bold: bool, scale: float, rise: float, spaces: bool) -> None:
        char = self.source[self.index]
        if char in "_^":
            self.index += 1
            if self.index >= len(self.source):
                raise ValueError(f"label math ${self.source}$ ends with {char} and nothing to {'lower' if char == '_' else 'raise'}")
            if char == "^" and self.source[self.index] == "*":
                # A raised star marks the whole species (HCOO$^*$), not an index: the text asterisk is drawn
                # superior already, so it is set at the size and on the baseline of what it hangs from.
                self.index += 1
                self.put("*", italic=False, bold=bold, scale=scale, rise=rise)
                return
            shift = RAISE * scale if char == "^" else -LOWER * scale
            self.atom(italic=italic, bold=bold, scale=max(DEEPEST, SCRIPT * scale), rise=rise + shift, spaces=spaces)
        elif char == "{":
            self.index += 1
            while self.index < len(self.source) and self.source[self.index] != "}":
                self.atom(italic=italic, bold=bold, scale=scale, rise=rise, spaces=spaces)
            if self.index >= len(self.source):
                raise ValueError(f"label math ${self.source}$ opens {{ and never closes it")
            self.index += 1
        elif char == "}":
            raise ValueError(f"label math ${self.source}$ closes }} that was never opened")
        elif char == "\\":
            self.command(italic=italic, bold=bold, scale=scale, rise=rise, spaces=spaces)
        else:
            self.index += 1
            if char.isspace() and not spaces:
                return
            self.put(MATH_SIGNS.get(char, char), italic=char.isalpha() if italic is None else italic, bold=bold, scale=scale, rise=rise)

    def command(self, *, italic: bool | None, bold: bool, scale: float, rise: float, spaces: bool) -> None:
        start = self.index + 1
        end = start
        while end < len(self.source) and self.source[end].isalpha():
            end += 1
        if end == start:
            end = min(start + 1, len(self.source))
        name = self.source[start:end]
        self.index = end
        if name in STYLES:
            style = STYLES[name]
            if self.index >= len(self.source) or self.source[self.index] != "{":
                raise ValueError(f"label math \\{name} takes a {{group}}, as \\{name}{{CO}}")
            self.atom(italic=style["italic"], bold=style["bold"], scale=scale, rise=rise, spaces=style.get("spaces", False))
        elif name in SYMBOLS:
            symbol = SYMBOLS[name]
            upright = symbol in UPRIGHT or not ("α" <= symbol <= "ω" or symbol in "ϑϕ")
            self.put(symbol, italic=(not upright) if italic is None else italic, bold=bold, scale=scale, rise=rise)
        else:
            known = ", ".join(f"\\{command}" for command in [*STYLES, "alpha", "AA", "circ", "cdot", "times", "to", "ddagger"])
            raise ValueError(f"label math \\{name} is not a command a label draws; it draws {known}, Greek letters and the rest in docs/labels.md")

    def put(self, text: str, *, italic: bool, bold: bool, scale: float, rise: float) -> None:
        _append(self.runs, text, italic=italic, bold=bold, scale=scale, rise=rise)
