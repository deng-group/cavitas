"""How the groups are named, ordered and coloured -- as a file, because it is a choice.

Separate from the search settings on purpose. ``settings_sha256`` identifies the
geometry a store holds, and a colour decides nothing about geometry: re-versioning a
corpus because somebody renamed a legend entry would make the version meaningless.
So this is its own content-hashed file, and nothing in it reaches a record.

**The palette is not invented here.** It is the ``wire`` preset of an existing
published chart library, measured in ``dftpipe/describe/presentation.py`` and ported:
a grey ladder carrying all the data, plus one orange used on exactly one group. Three
of that library's own hard rules come with it, and each decides something here.

**Lightness is the data.** The ladder is assigned by size, darkest to the largest
group -- not in whatever order the groups happen to be listed in. A grey that means
nothing has to be looked up in a legend; a grey ordered by the quantity means a
reader can rank the groups off the plate itself. So ``order`` decides the order
things are *drawn* in and never which shade they take.

**The accent goes to exactly one group.** A second orange is no accent at all. By
default it goes to the smallest group that is not a rounding error: the ladder's
palest step is the hardest thing on a plate to see, and the smallest group is the one
a reader has to hunt for. A group holding a hundredth of a per cent of a store is not
that group -- its wedge is invisible and the accent would point at nothing.
``accent`` pins it to a named group whatever its size, and ``show["accent"] = false``
turns it off. A single group takes the darkest step and no accent.

**No translucent data colour.** That library's opacity floor is 0.85, because a pale
line that was legible in grey disappears once it is a tint. Its six-step categorical
list spends two steps on translucent ink; those are dropped in favour of five opaque
greys it declares elsewhere, which is why the ramp is five long and the palette six
wide counting the accent.
"""

from __future__ import annotations

import dataclasses
import hashlib
import json
from pathlib import Path

#: Text, ticks and spines.
INK = "#1F1E1C"
#: The rule line and anything else that must be legible and must not compete.
FAINT = "#8F8E86"
#: One group, at most. A plate with two accents has no accent.
ACCENT = "#F5572F"
#: The grey ladder, darkest first, every step opaque. Five, so with the accent the
#: palette is six wide and a sixth group is the last one that can be told apart.
RAMP = ("#22211F", "#6E6D66", "#8F8E86", "#C0BFB7", "#DBDAD3")
#: What each ramp step is called on the rule line, so a reader who cannot hold two
#: greys side by side can still read which is which off the caption.
RAMP_NAMES = ("DARKEST", "DARK", "MID", "PALE", "PALEST")
#: Five grey steps plus the accent. A seventh group has no shade it can take.
STEPS = len(RAMP) + 1
#: The smallest share of the whole a group may hold and still claim the accent. One
#: part in 120 is three degrees of a ring, which is the span below which a wedge
#: cannot carry its own label -- so it is already this package's measure of a group
#: too small to be drawn as a thing in its own right.
ACCENT_FLOOR = 1 / 120


@dataclasses.dataclass(frozen=True)
class Presentation:
    """What the plates call the groups, in what order, in which colours."""

    name: str = "unnamed"
    #: Group values in the order they are drawn. A value the store carries and this
    #: does not is appended after these, sorted; a value named here and carried by no
    #: pose is simply absent from the plate.
    order: tuple = ()
    #: ``value -> the text on the plate``. Mathematical text is mathtext, never
    #: Unicode: ``$\\mathrm{CO_2}$``, not a subscript character.
    labels: dict = dataclasses.field(default_factory=dict)
    #: The one group drawn in the accent colour. Empty means the smallest group that
    #: is not a rounding error; ``show["accent"] = false`` draws the plate in grey.
    accent: str = ""
    #: The ramp the other groups take, largest first.
    rest: tuple = RAMP

    #: ``panel key -> the title over that panel``. An empty string suppresses that
    #: panel's title; a key left out keeps the built-in text. Titles are here rather
    #: than in the plate modules because what a panel is *called* is a statement
    #: about somebody's own data.
    titles: dict = dataclasses.field(default_factory=dict)
    #: ``axis key -> the axis label``. Mathtext, never Unicode.
    units: dict = dataclasses.field(default_factory=dict)
    #: Furniture switches: ``titles``, ``legend``, ``standalone``, ``accent`` and
    #: ``default`` -- the mark on the tolerance this version ships -- are on unless
    #: set false. ``rule`` is the exception and is off unless asked for: it prints
    #: the encoding as a small grey caption under the plate, and the same text is in
    #: the document whether or not it is drawn.
    show: dict = dataclasses.field(default_factory=dict)
    #: ``plate key -> canvas height in millimetres``. The width is fixed by the
    #: column measure and the panel count; the height is the one dimension a plate
    #: with more or fewer groups genuinely needs to change.
    sizes: dict = dataclasses.field(default_factory=dict)
    #: ``name -> points``, overriding one entry of the type and marker scale. Named
    #: rather than scaled: a figure that multiplies every size by 1.2 stops being the
    #: measured style and starts being a different one.
    points: dict = dataclasses.field(default_factory=dict)

    def asdict(self) -> dict:
        record = dataclasses.asdict(self)
        record["order"] = list(self.order)
        record["rest"] = list(self.rest)
        return record

    @property
    def version(self) -> str:
        """The digest of everything in it, so a plate can name its own appearance."""
        return hashlib.sha256(
            json.dumps(self.asdict(), sort_keys=True, default=str).encode()
        ).hexdigest()[:12]

    def save(self, path) -> Path:
        path = Path(path)
        path.write_text(json.dumps(self.asdict(), indent=2, sort_keys=True) + "\n", encoding="utf-8")
        return path

    @classmethod
    def load(cls, path) -> "Presentation":
        """A presentation read from a file, with an unknown field refused by name.

        Refused rather than ignored: a misspelled field that is silently dropped is a
        file that does not do what it says, and the file is the only record of what
        was applied.
        """
        record = json.loads(Path(path).read_text(encoding="utf-8"))
        names = {entry.name for entry in dataclasses.fields(cls)}
        unknown = sorted(set(record) - names)
        if unknown:
            raise ValueError(
                f"{path} sets {', '.join(unknown)}, which is not a presentation field. "
                f"A presentation holds {', '.join(sorted(names))}; write the built-in "
                f"one out with 'cavitas describe STORE --write-presentation look.json' "
                f"and edit that"
            )
        for name in ("order", "rest"):
            if name in record:
                record[name] = tuple(record[name])
        return cls(**record)

    def title_of(self, key: str, default: str = "") -> str:
        """The title over one panel, or an empty string for none."""
        if not self.shows("titles"):
            return ""
        return str(self.titles.get(key, default))

    def unit_of(self, key: str, default: str = "") -> str:
        return str(self.units.get(key, default))

    def shows(self, key: str, default: bool = True) -> bool:
        return bool(self.show.get(key, default))

    def size_of(self, key: str, default: float) -> float:
        """One plate's canvas height in millimetres."""
        return float(self.sizes.get(key, default))

    def points_of(self, key: str, default: float) -> float:
        """One entry of the type or marker scale, in points."""
        return float(self.points.get(key, default))

    def sort(self, values) -> list:
        """The given group values, in this presentation's order.

        Anything it does not name comes after everything it does, sorted, so a
        presentation written before a store grew still decides the order of the
        groups it knew and never hides the ones it did not.
        """
        named = [value for value in self.order if value in set(values)]
        return named + sorted(set(values) - set(named), key=str)

    def label(self, value) -> str:
        return self.labels.get(str(value), str(value))

    def caption(self, value) -> str:
        r"""The label as the all-caps rule line says it.

        Mathtext is left exactly as written: ``upper()`` on ``$\mathrm{CO_2}$``
        produces ``$\MATHRM{CO_2}$``, which matplotlib renders as the command name.
        """
        text = self.label(value)
        return text if "$" in text else text.upper()

    def accented(self, counts: dict) -> str:
        """Which group takes the orange: the one named, else the smallest that shows.

        A named group takes it whatever its size -- that is somebody's decision about
        their own data. Unnamed, it goes to the smallest group above ``ACCENT_FLOOR``,
        and to the largest if nothing clears it.
        """
        if not counts or not self.shows("accent") or len(counts) < 2:
            return ""
        if self.accent:
            return self.accent if self.accent in counts else ""
        whole = sum(counts.values()) or 1
        worth = [name for name in sorted(counts, key=str)
                 if counts[name] / whole >= ACCENT_FLOOR]
        if not worth:
            return max(sorted(counts, key=str), key=lambda name: counts[name])
        return min(worth, key=lambda name: counts[name])

    def shades(self, counts: dict) -> dict:
        """``value -> colour``: the accent to one group, the ladder by size elsewhere.

        Darkest to the largest, because lightness is the data. Ordered by count and
        then by name, so two groups of one size still take one shade each and the
        plate is the same plate on a second run.
        """
        hero = self.accented(counts)
        ramp = list(self.rest)
        out = {}
        for value in sorted(counts, key=lambda name: (-counts[name], str(name))):
            if value == hero:
                out[value] = ACCENT
            else:
                out[value] = ramp.pop(0) if ramp else FAINT
        return {value: out[value] for value in self.sort(counts)}

    def encoding(self, counts: dict, drawn=None) -> str:
        """The rule line: which shade means which group, as the plate's own caption.

        Said in shade order rather than in drawing order, because the line is read to
        decode a colour and the ladder runs darkest to largest. It states the
        encoding rather than a finding -- what the colours mean, never what the data
        shows.

        ``drawn`` narrows it to the groups a plate actually carries while the shades
        stay assigned over the whole store, so a group keeps one colour across every
        plate *and* a plate never names a colour that is not on it.
        """
        shades = self.shades(counts)
        step, said = 0, []
        for value in sorted(counts, key=lambda name: (-counts[name], str(name))):
            name = ("ACCENT" if shades[value] == ACCENT
                    else RAMP_NAMES[min(step, len(RAMP_NAMES) - 1)])
            step += shades[value] != ACCENT
            if drawn is None or value in drawn:
                said.append(f"{name} = {self.caption(value)}")
        return "  ·  ".join(said)


def refuse_too_many(field: str, values, limit: int = STEPS, alternatives=()) -> None:
    """More groups than the ramp has steps.

    Drawn anyway, the seventh group would take a colour nobody chose, and on a grey
    ladder it would be a colour a reader cannot tell from the sixth. So it is refused
    with the count and with the fields that would work.
    """
    if len(values) <= limit:
        return
    named = ", ".join(str(name) for name in alternatives)
    raise ValueError(
        f"{field} has {len(values)} distinct values in this store and the palette has "
        f"{limit} steps, so two groups would be drawn in one colour. "
        + (f"These fields would work: {named}" if named
           else "Group by a coarser column")
    )
