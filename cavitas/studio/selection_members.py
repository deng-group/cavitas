"""A set's members and why each is in it: read from a list, a table or locators, with the value the rows lead with."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping, Sequence


#: The columns a locator may be named by in a table handed over as a selection,
#: in the order they are tried. These are what the export writes.
LOCATOR_COLUMNS = ("locator", "file", "path", "id", "structure")

#: The column a table titles its rows by. One spelling and not a list of
#: guesses: a title is the caller's own words, so a table that carries one has
#: written it on purpose, and a column named anything else is a value.
TITLE_COLUMN = "title"

#: The values cavitas itself writes, in the order a row should lead with them.
#:
#: This is not a guess at what a stranger's column means: it is this package
#: knowing its own vocabulary. A row of ``guest_poses.parquet`` carries
#: twenty-two columns, and asking whoever filtered it to also name which one a
#: list should lead with would be asking them to do the product's work -- the
#: whole point of that table is that ``margin`` is the number the vocabulary is
#: about, because it is the one that decides ``insertable``.
#:
#: A table cavitas did not write still refuses, naming the fix, because then it
#: genuinely cannot know.
PREFERRED = (
    "margin",
    "margin_min",
    "contact_min",
    "closest_contact_distance",
    "free_radius",
    "cavity_free_radius",
    "free_radius_max",
    "tilt_tolerance",
    "tilt_tolerance_min",
)

#: Columns a table carries for bookkeeping rather than for reading. They are
#: still available to ``value=``; they are just not what a row leads with.
UNINTERESTING = {
    "locator",
    "structure_fingerprint",
    "poses_sha256",
    "settings_sha256",
    "site_name",
    "pose_kind",
    "guest_index",
}


@dataclass(frozen=True, slots=True)
class SelectionItem:
    """One member of a set: what to call it, and why it is here."""

    name: str
    """What identifies it -- a locator, a stem, a corpus key. It is a content
    hash as often as a filename, so it is what the row's copy glyph copies and
    it is never replaced by anything prettier."""

    target: Any
    """The structure, insertion result or path the scene is built from."""

    values: dict[str, Any]
    """Every value the caller handed over for this member, in their own names
    and units, so a row can be read straight back into a filter."""

    title: str = ""
    """What to call it, in the caller's own words, when the identifier is not
    what a reader recognises it by.

    It is beside the identifier and never instead of it: an agent hands over
    rows keyed by a digest, and the person reading the list knows them as "CO2
    in the large cage". Both have to be on the row -- one to recognise, one to
    paste -- so a titled row leads with the title and keeps the identifier
    under it."""


@dataclass(frozen=True, slots=True)
class Selection:
    """A set of structures, the predicate that produced it, and its numbers."""

    items: tuple[SelectionItem, ...]
    query: str
    """What was tested, in the caller's words. Required, because the first two
    questions a person asks are "twelve out of what?" and "by what test?", and
    a list that cannot answer them is a file browser presented as a result."""

    of: int | None = None
    """How many were considered, when the source could state it."""

    value: str | None = None
    """Which value a row leads with. Resolved, never guessed -- see
    :func:`primary_value`."""

    sort: str | None = None

    def __len__(self) -> int:
        return len(self.items)

    @property
    def keys(self) -> tuple[str, ...]:
        """Every value name any member carries, in first-seen order."""
        seen: dict[str, None] = {}
        for item in self.items:
            seen.update(dict.fromkeys(item.values))
        return tuple(seen)


def build_selection(
    items: Any,
    *,
    query: str,
    of: int | None = None,
    value: str | None = None,
    sort: str | None = None,
    structures: str | Path | None = None,
) -> Selection:
    """Read whatever an agent has into a set that can be shown.

    It takes the shape the caller already holds, so nothing has to be reshaped
    first: a pandas ``DataFrame`` sliced out of the export's parquet, a list of
    structures, a list of ``(structure, {name: value})`` pairs, a list of paths,
    or a :class:`Selection` to be re-sorted.

    A table names its members by locator rather than carrying them, so
    ``structures`` says where those files are; it defaults to the configured
    structures directory, which is what makes the one-line pandas call work.
    """
    members = _members(items, structures)
    if not members:
        raise ValueError(
            "this selection is empty. An empty result is a fact to state, not a screen to "
            'render: say so, or widen the filter and call cavitas.show again'
        )
    chosen = primary_value(members, value)
    key = sort or chosen
    if key:
        members = sorted(members, key=lambda item: _sortable(item.values.get(key)))
    return Selection(items=tuple(members), query=query, of=of, value=chosen, sort=key or None)


def primary_value(items: Sequence[SelectionItem], asked: str | None) -> str | None:
    """Which value a row leads with: the one asked for, or the obvious one.

    Asked for, then a value cavitas itself writes and knows the meaning of,
    then the only value there is, then the only numeric one. A set that carries
    several and names none of them is refused with the list it was given,
    because choosing between a stranger's columns would put a different number
    at the front of the list on a different corpus.
    """
    available = {name for item in items for name in item.values}
    if asked is not None:
        if asked not in available:
            raise ValueError(
                f"no value named {asked!r} in this selection; it carries "
                f"{', '.join(sorted(available)) or 'none'}. Pass value= one of those"
            )
        return asked
    if not available:
        return None
    known = next((name for name in PREFERRED if name in available), None)
    if known is not None:
        return known
    interesting = sorted(available - UNINTERESTING)
    if len(interesting) == 1:
        return interesting[0]
    numeric = [
        name
        for name in interesting
        if all(isinstance(item.values.get(name), (int, float)) for item in items if name in item.values)
    ]
    if len(numeric) == 1:
        return numeric[0]
    raise ValueError(
        f"this selection carries {len(interesting)} values and none of them is obviously the one "
        f"a row should lead with: {', '.join(interesting)}. Pass value= to name it"
    )


def _members(items: Any, structures: str | Path | None) -> list[SelectionItem]:
    if isinstance(items, Selection):
        return list(items.items)
    if _is_dataframe(items):
        return _from_dataframe(items, structures)
    return [_member(entry, structures) for entry in items]


def _member(entry: Any, structures: str | Path | None) -> SelectionItem:
    if isinstance(entry, SelectionItem):
        return entry
    if isinstance(entry, tuple) and len(entry) == 2 and isinstance(entry[1], Mapping):
        target, values = _playable(entry[0]), entry[1]
        # `title` and a locator among the values are the same two facts a table
        # carries in those columns: words for a reader, and the key to paste.
        held = dict(values)
        title = str(held.pop(TITLE_COLUMN, "") or "")
        locator = next((held.pop(name) for name in LOCATOR_COLUMNS if name in held), "")
        return SelectionItem(
            name=str(locator) or _identifier(target),
            target=target,
            values=held,
            title=title or _described(target),
        )
    if isinstance(entry, (str, Path)):
        return SelectionItem(name=Path(entry).name, target=_resolved(entry, structures), values={})
    return SelectionItem(
        name=_identifier(entry), target=_playable(entry), values={}, title=_described(entry)
    )


def _playable(target: Any) -> Any:
    """A run as the frames a member plays; it carries a ``structure`` too, and would be drawn as that one still."""
    from .trajectory import Trajectory, trajectory_frames

    return trajectory_frames(target) if isinstance(target, Trajectory) else target


def _from_dataframe(frame: Any, structures: str | Path | None) -> list[SelectionItem]:
    """One member per row, with the row's own columns as its values.

    The columns *are* the values: an agent that filtered a table already has
    the numbers it filtered on, and asking it to reshape them into a list of
    pairs would be asking it to do the product's work. A ``title`` column is
    the one exception -- it is words for a reader rather than a number to
    filter on, so it titles the row instead of appearing in it.
    """
    column = next((name for name in LOCATOR_COLUMNS if name in frame.columns), None)
    if column is None:
        raise ValueError(
            f"this table names no structures: it has none of the columns "
            f"{', '.join(LOCATOR_COLUMNS)}. Pass a list of structures instead, or keep the "
            "locator column when you filter"
        )
    members = []
    for _index, row in frame.iterrows():
        locator = str(row[column])
        values = {
            name: _plain(row[name])
            for name in frame.columns
            if name not in (column, TITLE_COLUMN) and not _is_missing(row[name])
        }
        title = (
            "" if TITLE_COLUMN not in frame.columns or _is_missing(row[TITLE_COLUMN])
            else str(row[TITLE_COLUMN])
        )
        members.append(
            SelectionItem(
                name=locator,
                target=_resolved(locator, structures),
                values=values,
                title=title,
            )
        )
    return members


def _resolved(locator: str | Path, structures: str | Path | None) -> Path:
    """A locator as a readable file, or a refusal naming the fix.

    Held as a path rather than read here: a set of ten thousand rows must not
    read ten thousand files to be counted, and a member is only parsed when it
    is actually looked at.
    """
    from .. import config

    candidate = Path(locator).expanduser()
    if candidate.is_file():
        return candidate
    root = config.structures_directory(structures)
    resolved = root / locator
    if resolved.is_file():
        return resolved
    raise FileNotFoundError(
        f"{locator} is not a file, and is not under {root} either. Pass structures= the "
        'directory the export read, or set {"structures": "..."} in cavitas.json'
    )


def _identifier(target: Any) -> str:
    """What names this member, or nothing when the caller named it nothing.

    Nothing is the honest answer for a structure handed over in memory: it has
    no locator, and a reduced formula stood in one would be the row's own
    formula line written twice, in two spellings, with a copy glyph beside the
    half that is not a key.
    """
    for attribute in ("locator", "name"):
        value = getattr(target, attribute, None)
        if isinstance(value, str) and value:
            return value
    return ""


def _described(target: Any) -> str:
    """Words for a member whose formula does not tell you what it is.

    Only a sequence: two members of a set with the same atoms are told apart by
    how long each one is, and that is a sentence for a reader rather than a key.
    """
    reference = getattr(target, "reference", None)
    if reference is None:
        return ""
    return f"{reference.composition.reduced_formula}, {len(target)} frames"


def _is_dataframe(items: Any) -> bool:
    return hasattr(items, "columns") and hasattr(items, "iterrows")


def _is_missing(value: Any) -> bool:
    return value is None or (isinstance(value, float) and value != value)


def _plain(value: Any) -> Any:
    """A cell as JSON can carry it, with numpy's scalars unwrapped."""
    item = getattr(value, "item", None)
    plain = item() if callable(item) else value
    return plain if isinstance(plain, (str, int, float, bool)) else str(plain)


def _sortable(value: Any) -> tuple[int, float, str]:
    """An ordering that puts numbers first, then text, then what is missing."""
    if isinstance(value, bool):
        return (0, float(value), "")
    if isinstance(value, (int, float)):
        return (0, float(value), "")
    if isinstance(value, str):
        return (1, 0.0, value)
    return (2, 0.0, "")
