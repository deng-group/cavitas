import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { ui, useScene } from "../../../feature/ui";
import type { CavityDocument } from "../document";
import { forgetByHand } from "../by-hand";
import { admitted } from "../marks";
import { CavityGroup } from "./CavityGroup";
import { CavityItem } from "./CavityItem";
import { CavityMarkers } from "./CavityMarkers";
import { CavityProbe } from "./CavityProbe";
import { useCavities } from "./context";
import { FindCavities } from "./FindCavities";

const { Badge, Button, Row, TextField } = ui;

/**
 * The cavities themselves: what was found, and each one on its own.
 *
 * The tab reads down in the order the questions are asked: which cavities there
 * are — the probe — then how every one of them is drawn, then the list itself,
 * where a single cavity departs from all of that. Everything above the list is
 * folded, so the tab still arrives as the list it is opened for.
 *
 * The marker settings spent a while on the structure tab, on the grounds that
 * how a thing is drawn is what that tab is about. It is, for every other thing
 * in the scene; but the cavities are the only subject with a tab of their own,
 * and a fill chosen on one screen against a row read on another is two places
 * to look for one answer. So they are here, with the cavities they draw, and
 * the structure tab keeps the one part of it that is about the picture as a
 * whole: the switch that puts the markers in it or takes them out.
 *
 * The list itself is folded by symmetry group, because that is how the labels
 * already read: A1 and A2 are one void the cell repeats, and a colour or an
 * opacity chosen for one of them is almost always meant for both. Each group is
 * one line until it is opened, carries the settings that reach all of its
 * members, and holds their own rows underneath. A scene with `A1 A2` and
 * `B1 B2 B3` is therefore two group folds, each with one eye, one colour and
 * one opacity reaching everything inside it.
 *
 * A scene whose cavities each sit alone in a group gains nothing from the
 * wrapper and does not get one: a fold over a single row is a press that
 * reveals what the row already said and an eye repeated on the line below it.
 * That is the only reason the group control is ever absent, and it comes back
 * the moment any family has a second member — do not read a flat list of
 * `A1 B1 C1 …` as the feature having been dropped. `design.md` states this
 * under the cavity list, and the whole-scene decision below is what enforces
 * it.
 */
export function CavityTab() {
  const { api } = useCavities();
  const document = useScene((state) => state.document);
  const settings = useScene((state) => state.settings);
  const overrides = useScene((state) => state.cavityOverrides);
  const [query, setQuery] = useState("");

  // The list holds what the picture holds. A marker the probe filtered out of
  // the scene with a row still standing for it here would make the tab a list
  // of cavities that are not drawn, which is the one thing a panel beside a
  // picture must never be.
  const drawn = useMemo(() => admitted(document.cavities, settings), [document, settings]);

  const guestLabels = useMemo(
    () => new Set(document.guests.map((guest) => guest.label)),
    [document],
  );
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return drawn;
    return drawn.filter(
      (cavity) =>
        cavity.label.toLowerCase().includes(needle) ||
        cavity.group.toLowerCase().includes(needle) ||
        (needle === "guest" && guestLabels.has(cavity.label)),
    );
  }, [drawn, query, guestLabels]);

  // Grouping is decided over the whole scene rather than over what the filter
  // left, so typing in the box narrows the list without rearranging it. It is
  // also one answer for every row: a list where some rows are nested under a
  // fold and their neighbours are not has no readable left edge, so one family
  // with two members puts every family in a fold, singletons included.
  const grouped = useMemo(
    () => gatherings(drawn).some((group) => group.cavities.length > 1),
    [drawn],
  );
  const groups = useMemo(() => gatherings(matches), [matches]);

  if (!document.cavities.length) return <FindCavities />;

  const customised = Object.keys(overrides).length;
  const held = document.cavities.length - drawn.length;
  // The channels are what the cavities leave empty: no cavity is drawn as a mark of its own, so none is listed.
  const channels = settings.cavityMode === "channels";

  return (
    <div className="grid min-w-0 gap-1">
      <CavityProbe />
      <CavityMarkers />

      {/* The channels are what the cavities leave empty, with no mark of their own: there is no list of marks to
          filter, recolour or hide (user, 2026-11-07: "in this case the cavity list should be remvoed"). */}
      {!channels && (<>
      {/* The filter and the count, above the list they act on. How a marker is
          drawn is one press away rather than repeated here, because saying it
          twice is how the two tabs would drift apart. */}
      <div className="flex items-center gap-2 pt-2 pb-1">
        {customised > 0 && <Badge tone="outline">{customised} changed</Badge>}
        <div className="relative min-w-0 flex-1" data-python="search">
          <Search
            size={12}
            strokeWidth={2}
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-2.5 my-auto text-ink-faint"
          />
          <TextField
            value={query}
            onChange={setQuery}
            ariaLabel="Filter cavities"
            placeholder="Filter"
            className="pl-7"
          />
        </div>
      </div>

      {customised > 0 && (
        <div data-python="cavity-overrides"><Row
          label="Per-cavity changes"
          hint="Reset settings changed for individual cavities, separately from the global marker settings"
        >
          <Button onClick={() => forgetByHand(api.scene)}>Reset all</Button>
        </Row></div>
      )}

      {drawn.length === 0 ? (
        <p className="py-3 text-xs text-ink-muted">
          Every cavity is smaller than the probe. Lower it to see them again.
        </p>
      ) : matches.length === 0 ? (
        <p className="py-3 text-xs text-ink-muted">Nothing matches “{query}”.</p>
      ) : grouped ? (
        // Air between groups and none inside them: the gap is what says where
        // one group's members stop, now that no rule does. Every tag below —
        // the group's own and its members' — stands on one 24px rail; see
        // `CavityGroup` and `PageRow` for the two sums that reach it.
        <div className="grid gap-2 pt-1" data-python="cavity-overrides">
          {groups.map((group) => (
            <CavityGroup key={group.name} name={group.name} cavities={group.cavities} />
          ))}
        </div>
      ) : (
        // Named for what it is, so a check can tell a cavity's own row from
        // anything else on the tab that discloses.
        <div data-cavity-list data-python="cavity-overrides" className="grid gap-1">
          {matches.map((cavity) => (
            <CavityItem key={cavity.index} cavity={cavity} />
          ))}
        </div>
      )}

      {held > 0 && (
        <p className="pt-1 text-[11px] leading-snug text-ink-faint">
          {held} {held === 1 ? "cavity is" : "cavities are"} smaller than the probe and not drawn.
        </p>
      )}
      </>)}
    </div>
  );
}

/**
 * The cavities gathered under their symmetry group, in the order they arrived.
 *
 * A cavity Python could not name has no group to belong to and stands as its
 * own, so an unlabelled scene reads as the flat list it always was rather than
 * as one heading per cavity.
 */
function gatherings(cavities: CavityDocument[]): { name: string; cavities: CavityDocument[] }[] {
  const byName = new Map<string, CavityDocument[]>();
  for (const cavity of cavities) {
    const name = cavity.group || cavity.label || String(cavity.index);
    const members = byName.get(name);
    if (members) members.push(cavity);
    else byName.set(name, [cavity]);
  }
  return [...byName].map(([name, members]) => ({ name, cavities: members }));
}
