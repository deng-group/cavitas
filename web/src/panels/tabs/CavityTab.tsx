import { useRuntime } from "../../state/runtime";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useScene } from "../../state/store";
import { admitted, markersBlend } from "../../viewer/shapes";
import { Badge, Button, ColorField, Note, Row, Segmented, SliderRow, TextField, Toggle } from "../../ui/controls";
import { Fold } from "../../ui/Fold";
import { CavityItem } from "../CavityItem";
import { CavityGroup } from "../CavityGroup";
import { CavityColors } from "../CavityColors";
import { CavityProbe } from "../CavityProbe";
import { CavityHeader } from "../CavityHeader";
import { FindCavities } from "../FindCavities";
import { canSearch, useCavitySearch } from "../../state/cavities";
import { cavityTrack } from "../../state/cavity-track";
import type { CavityBorderMode, CavityDocument, CavityStyle, Settings } from "../../types";

/** Two readings of a marker edge: trace it, or leave it as the fill ends. */
const BORDER_MODES: { value: CavityBorderMode; label: string }[] = [
  { value: "none", label: "None" },
  { value: "rim", label: "Outline" },
];

type CavityMode = Settings["cavityMode"];

/** How the regions and channels are outlined: not at all, their silhouette and boundaries, or every edge. */
const REGION_OUTLINES: { value: Settings["regionOutline"]; label: string }[] = [
  { value: "none", label: "None" },
  { value: "silhouette", label: "Silhouette" },
  { value: "edges", label: "Edges" },
];

const CAVITY_MODES: { value: CavityMode; label: string }[] = [
  { value: "spheres", label: "Spheres" },
  { value: "regions", label: "Regions" },
  { value: "channels", label: "Channels" },
];


/** What each mode draws, in the one line under it. */
const MODE_NOTE: Record<CavityMode, string> = {
  spheres: "Each cavity as the largest empty sphere it holds.",
  regions: "Each cavity as the region of space it owns.",
  channels: "The cell drawn solid, each cavity the empty channel cut through it. No tags or list.",
};

const CAVITY_ACCURACIES: { value: "low" | "medium" | "exact"; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "exact", label: "Exact" },
];

const CAVITY_STYLES: { value: CavityStyle; label: string }[] = [
  { value: "blur", label: "Blur" },
  { value: "acrylic", label: "Acrylic" },
  { value: "solid", label: "Solid" },
];

/** What each style claims a void is, in the one line the fold has room for. */
const STYLE_NOTE: Record<CavityStyle, string> = {
  blur: "Densest in the middle, gone by the edge.",
  acrylic: "An even wash with a fine grain in it.",
  solid: "An even wash that hides what is behind it.",
};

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
  const runtime = useRuntime();
  const document = useScene((state) => state.document);
  const settings = useScene((state) => state.settings);
  const overrides = useScene((state) => state.cavityOverrides);
  const patch = useScene((state) => state.patch);
  const search = useCavitySearch((state) => state);
  const setCavityOpacity = useScene((state) => state.setCavityOpacity);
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
  const pinnedBorder =
    settings.periodicCavityBorderWidth !== null || settings.periodicCavityBorderOpacity !== null;
  const outlined = settings.cavityBorderMode === "rim";
  const modern = settings.cavityStyle !== "solid";
  // A region (and its inside-out, the channels) is one surface marched per pixel: it has no painted style, no rim
  // width or opacity of its own, no marker behind it to hide and no copy across a face. Those rows are about spheres
  // only and are shown with them alone (user, 2026-11-07: "these only works for spherical cavities. hide them when we
  // are using the fill method").
  const spheres = settings.cavityMode === "spheres";
  // The channels are what the cavities leave empty: no cavity is drawn as a mark of its own, so none is tagged and
  // none has a colour.
  const channels = settings.cavityMode === "channels";
  const rimControls = spheres && outlined && (modern || !markersBlend(settings));
  const copies = [
    settings.showBoundaryCavityImages && settings.cavityMode === "spheres" ? "faces" : null,
    settings.showPeriodicCavities ? "cells" : null,
  ].filter(Boolean);

  return (
    <div className="grid min-w-0 gap-1">
      <CavityProbe />
      {/* How every marker in the scene is drawn, and whether any of them is.
          The switch sits on the header because it is the one question here that
          is about the picture rather than about the markers, and it has to stay
          reachable while the section is folded away. Inside, the style is the
          subject of the block rather than the answer to a label — it decides
          what every setting under it means — so it reads across the row and the
          rest follows underneath.

          All of it used to be on the structure tab, one screen away from the
          list of the cavities it draws. A fill chosen there against a row read
          here is the drift this ends; what the structure tab keeps is the
          switch, which is the only part of it that is about that tab. */}
      <Fold
        id="cavities.markers"
        inactive={!settings.showCavities}
        title="Cavity markers"
        control={<CavityHeader />}
      >
        {/* The mode comes first because it decides what every row under it means; each mode then shows the rows
            that change its own picture and no others (user, 2026-11-07: "redesign the setting page so that its
            clean and clear"). */}
        <Row settingKey="cavityMode" hint={MODE_NOTE[settings.cavityMode]}>
          <Segmented
            wide
            value={settings.cavityMode}
            options={CAVITY_MODES}
            onChange={(cavityMode: CavityMode) => patch({ cavityMode })}
            ariaLabel="Cavity mode"
          />
        </Row>
        {!spheres && !document.cavityRegions?.regions.length ? (
          <Note>{document.cavityRegions?.reason ?? "This scene carries no cavity regions."}</Note>
        ) : null}
        <Row settingKey="cavityAccuracy">
          <Segmented
            wide
            value={settings.cavityAccuracy}
            options={CAVITY_ACCURACIES}
            onChange={async (cavityAccuracy: "low" | "medium" | "exact") => {
              patch({ cavityAccuracy });
              if (!canSearch() || !document.search || (document.search.accuracy ?? "exact") === cavityAccuracy) return;
              const followed = Boolean(cavityTrack(document));
              await search.run({ minRadius: document.search.everyMaximum ? undefined : document.search.probeRadius,
                minSeparation: document.search.minSeparation });
              if (followed) await search.follow();
            }}
            ariaLabel="Cavity search accuracy"
          />
        </Row>

        {spheres && (
          <>
            <Row settingKey="cavityStyle" hint={STYLE_NOTE[settings.cavityStyle]}>
              <Segmented
                wide
                value={settings.cavityStyle}
                options={CAVITY_STYLES}
                // Choosing a style hands the hiding back to it. An explicit answer
                // that outlived the style it was given for is how "hide" came to mean
                // nothing: one press against Blur's default, and Acrylic and Solid
                // were left obeying it too.
                onChange={(cavityStyle: CavityStyle) =>
                  patch({ cavityStyle, cavityHidesBehind: null })
                }
                ariaLabel="Cavity marker style"
              />
            </Row>
          </>
        )}
        {channels && (
          <Row settingKey="channelWallColor">
            <ColorField
              value={settings.channelWallColor}
              onChange={(channelWallColor) => patch({ channelWallColor })}
              ariaLabel="The colour of the channel walls"
            />
          </Row>
        )}
        <SliderRow settingKey="cavityOpacity"
          label={channels ? "Wall opacity" : undefined}
          hint={channels ? "How solid the channel walls are drawn" : undefined}
          value={settings.cavityOpacity}
          onChange={setCavityOpacity}
        />
        {spheres && (
          <Row settingKey="cavityBorderMode">
            <Segmented
              value={settings.cavityBorderMode}
              options={BORDER_MODES}
              onChange={(cavityBorderMode) => patch({ cavityBorderMode })}
              ariaLabel="Cavity border"
            />
          </Row>
        )}
        {/* Regions and channels are outlined as a drawing outlines a 3-D shape, on the screen (user, 2026-11-07: "both
            channel and region need an outline option to show 3D to 2D outline for clearer edges"). */}
        {!spheres && (
          <>
            <Row settingKey="regionOutline">
              <Segmented
                value={settings.regionOutline}
                options={REGION_OUTLINES}
                onChange={(regionOutline) => patch({ regionOutline })}
                ariaLabel="Region outline"
              />
            </Row>
            {settings.regionOutline !== "none" && (
              <>
                <SliderRow settingKey="regionOutlineWidth"
                  unit="px"
                  label="Width"
                  value={settings.regionOutlineWidth}
                  onChange={(regionOutlineWidth) => patch({ regionOutlineWidth })}
                  min={1}
                  max={8}
                  step={0.5}
                  decimals={1}
                />
                <SliderRow settingKey="regionOutlineOpacity"
                  value={settings.regionOutlineOpacity}
                  onChange={(regionOutlineOpacity) => patch({ regionOutlineOpacity })}
                />
                <Row settingKey="regionCrease">
                  <Toggle
                    checked={settings.regionCrease}
                    onChange={(regionCrease) => patch({ regionCrease })}
                    ariaLabel="Line a wall where it turns sharply"
                  />
                </Row>
                <Row settingKey="regionOutlineColor" label="One colour"
                  hint="One colour for every outline, instead of each surface's own darkened">
                  <Toggle
                    checked={settings.regionOutlineColor !== null}
                    onChange={(one) => patch({ regionOutlineColor: one ? "#1f2328" : null })}
                    ariaLabel="Draw every outline in one colour"
                  />
                </Row>
                {settings.regionOutlineColor !== null && (
                  <Row settingKey="regionOutlineColor">
                    <ColorField
                      value={settings.regionOutlineColor}
                      onChange={(regionOutlineColor) => patch({ regionOutlineColor })}
                      ariaLabel="The colour every outline is drawn in"
                    />
                  </Row>
                )}
              </>
            )}
          </>
        )}
        {rimControls && (
          <>
            {!modern && (
              <SliderRow settingKey="cavityBorderWidth"
                value={settings.cavityBorderWidth}
                onChange={(cavityBorderWidth) => patch({ cavityBorderWidth })}
                min={0}
                max={0.4}
              />
            )}
            <SliderRow settingKey="cavityBorderOpacity"
              value={settings.cavityBorderOpacity}
              onChange={(cavityBorderOpacity) => patch({ cavityBorderOpacity })}
            />
          </>
        )}
        {spheres && (
          <Row settingKey="cavityHidesBehind"
          >
            <Toggle
              checked={settings.cavityHidesBehind ?? settings.cavityStyle !== "blur"}
              onChange={(cavityHidesBehind) => patch({ cavityHidesBehind })}
              ariaLabel="Hide the marker behind"
            />
          </Row>
        )}
        {/* Only the solid style paints over the structure rather than through
            it, so it is the only one whose overlaps are a question about
            anything but the markers themselves. */}
        {spheres && !modern && (
          <Row settingKey="cavityBlend"
          >
            <Toggle
              checked={settings.cavityBlend}
              onChange={(cavityBlend) => patch({ cavityBlend })}
              ariaLabel="Blend overlapping markers"
            />
          </Row>
        )}
        {spheres && outlined && settings.cavityBlend && !modern && (
          <Note>Outline is hidden while Blend overlaps is on.</Note>
        )}

        {!channels && <CavityColors />}

        {/* Whether there are tags is on the header above; this is how they are drawn. */}
        {!channels && <Fold
          id="cavities.labels"
          inactive={!settings.labelCavities}
          title="Tags"
          value={settings.labelCavities ? settings.cavityLabelOpacity.toFixed(2) : "off"}
        >
          <SliderRow settingKey="cavityLabelOpacity"
            value={settings.cavityLabelOpacity}
            onChange={(cavityLabelOpacity) => patch({ cavityLabelOpacity })}
          />
          <Row settingKey="labelsInFront">
            <Toggle
              checked={settings.labelsInFront}
              onChange={(labelsInFront) => patch({ labelsInFront })}
              ariaLabel="Draw labels in front of everything"
            />
          </Row>
          <Row settingKey="labelPeriodicCavities"
          >
            <Toggle
              checked={settings.labelPeriodicCavities}
              onChange={(labelPeriodicCavities) => patch({ labelPeriodicCavities })}
              ariaLabel="Label repeated markers"
            />
          </Row>
          <Note>
            A marker spilling over a cell face is always named: it stands where no other copy does.
          </Note>
        </Fold>}

        {/* A copy across a cell face and a copy in a neighbouring cell are
            different things that used to read as one. The first is the same
            cavity spilling over the face it sits on, so it keeps the cavity's
            own colour, fill, border and name; the second is context, and fades
            with the cell it stands in. */}
        <Fold
          id="cavities.copies"
          title="Copies"
          value={copies.length ? copies.join(" · ") : "off"}
        >
          {spheres && (
            <Row settingKey="showBoundaryCavityImages"
            >
              <Toggle
                checked={settings.showBoundaryCavityImages}
                onChange={(showBoundaryCavityImages) => patch({ showBoundaryCavityImages })}
                ariaLabel="Repeat markers across cell faces"
              />
            </Row>
          )}
          <Row settingKey="showPeriodicCavities"
          >
            <Toggle
              checked={settings.showPeriodicCavities}
              onChange={(showPeriodicCavities) => patch({ showPeriodicCavities })}
              ariaLabel="Repeat markers into neighbouring cells"
            />
          </Row>
          <Row settingKey="periodicCavityOpacity">
            <Toggle
              checked={settings.periodicCavityOpacity !== null}
              onChange={(pinned) =>
                patch({ periodicCavityOpacity: pinned ? settings.cavityOpacity : null })
              }
              ariaLabel="Pin the fill opacity of repeated markers"
            />
          </Row>
          {settings.periodicCavityOpacity !== null && (
            <SliderRow settingKey="periodicCavityOpacity"
              value={settings.periodicCavityOpacity}
              onChange={(periodicCavityOpacity) => patch({ periodicCavityOpacity })}
            />
          )}
          {rimControls && (
            <Row settingKey="periodicCavityBorderWidth" relatedKeys={["periodicCavityBorderOpacity"]}
              label="Pin outline"
              hint="Otherwise a copy's border keeps the width above and fades with its own fill"
            >
              <Toggle
                checked={pinnedBorder}
                onChange={(pinned) =>
                  patch({
                    periodicCavityBorderWidth: pinned ? settings.cavityBorderWidth : null,
                    periodicCavityBorderOpacity: pinned ? settings.cavityBorderOpacity : null,
                  })
                }
                ariaLabel="Pin the outline of repeated markers"
              />
            </Row>
          )}
          {rimControls && settings.periodicCavityBorderWidth !== null && (
            <SliderRow settingKey="periodicCavityBorderWidth"
              value={settings.periodicCavityBorderWidth}
              onChange={(periodicCavityBorderWidth) => patch({ periodicCavityBorderWidth })}
              min={0}
              max={0.4}
            />
          )}
          {rimControls && settings.periodicCavityBorderOpacity !== null && (
            <SliderRow settingKey="periodicCavityBorderOpacity"
              value={settings.periodicCavityBorderOpacity}
              onChange={(periodicCavityBorderOpacity) => patch({ periodicCavityBorderOpacity })}
            />
          )}
          <Note>
            How far the lattice itself is repeated is the repeat on the Structure tab; a copy only
            lands where a cell is already drawn.
          </Note>
        </Fold>
      </Fold>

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
          <Button onClick={() => useScene.of(runtime).setState({ cavityOverrides: {} })}>Reset all</Button>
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
