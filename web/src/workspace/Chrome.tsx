/**
 * The Workspace's own chrome: the tab strip, the drop overlay a dragged tab names its target with, a tab's menu,
 * and the empty window (`spec/desktop/workspace.md`). Everything else on the page is the split page's shell.
 *
 * Tabs are dragged with pointer events, never HTML drag-and-drop, which the platform's file drop takes over.
 */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { Rect } from "../shell/layout";
import { useStore } from "zustand";
import { FolderOpen, Plus, Trash2, X } from "lucide-react";
import { adaptiveChrome, hostedChrome } from "../lib/color";
import { allTabs, entryGroups, type EntryRecord } from "./model";
import { stripIndex, zoneAt, zoneLabel, zoneRect, type Zone } from "./zones";
import type { Controller, TabView } from "./engine";

/** How far a pointer travels before a press on a tab becomes a drag. */
const DRAG_FROM = 4;
/** How long a press on a folded split's front tab is held before it takes the whole split. */
const HOLD = 400;

type Target =
  | { kind: "strip"; index: number; x: number }
  | { kind: "zone"; group: string; zone: Zone; rect: Rect; label: string }
  | { kind: "outside" };

interface Drag {
  pane: string;
  from: { x: number; y: number };
  at: { x: number; y: number };
  moving: boolean;
  target: Target | null;
  /** The split taken hold of as one tab (a held press on its folded front): it moves along the strip, whole. */
  whole?: string;
  /** The strip's places as they stood when the drag began, untouched by the tabs making room. */
  slots?: { x: number; width: number }[];
  /** The place in the strip of what is dragged, when it is a whole entry (a lone tab, or a split held whole). */
  self?: number;
  /** The width of what is dragged, which the tabs it passes make room for. */
  width?: number;
}

const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const keyName = (key: string) => (isMac() ? `⌘${key}` : `Ctrl+${key}`);

export function WorkspaceChrome({ controller }: { controller: Controller }) {
  const view = useStore(controller.store);
  const tone = useMemo(() => adaptiveChrome(view.background), [view.background]);
  const layer = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const tabsRow = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [menu, setMenu] = useState<{ pane: string; x: number; y: number } | null>(null);
  // The split under the pointer, spread out; every other split stands folded.
  const [spread, setSpread] = useState<string | null>(null);
  const fold = () => setSpread(null);
  // A split spreads once the pointer has rested on its tabs a moment, so a pointer passing over the folded tab to
  // its close does not spread it out from under itself.
  const spreading = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdSpread = () => { if (spreading.current) clearTimeout(spreading.current); spreading.current = null; };
  useEffect(() => holdSpread, []);
  const entries = view.model.entries;
  const empty = entries.length === 0;
  /** The split holding tab `pane`, or undefined for a lone tab. */
  const splitOf = (pane: string): EntryRecord | undefined => entries.find((entry) => {
    const groups = entryGroups(view.model, entry);
    return groups.length > 1 && groups.some((group) => group.tabs.includes(pane));
  });
  const holding = useRef<ReturnType<typeof setTimeout> | null>(null);
  const letGo = () => { if (holding.current) clearTimeout(holding.current); holding.current = null; };
  useEffect(() => letGo, []);
  // The split a drag is about to take a tab out of: its names lean (italic) while the drop would break it.
  const breaking = (() => {
    if (!drag?.moving || drag.whole || !drag.target) return undefined;
    const own = splitOf(drag.pane);
    if (!own) return undefined;
    const inside = drag.target.kind === "zone" && drag.target.zone !== "middle"
      && entryGroups(view.model, own).some((group) => group.id === (drag.target as { group: string }).group);
    return inside ? undefined : own.id;
  })();

  // The tab dragged along the strip follows the pointer, and the tabs it passes slide aside to show where it lands.
  const following = drag?.moving === true && drag.target?.kind === "strip" && drag.slots !== undefined;
  const followX = following ? drag!.at.x - drag!.from.x : 0;
  /** How far the strip's entry at place `place` stands aside for the tab being dragged. */
  const aside = (place: number): number => {
    if (!following || drag!.target?.kind !== "strip") return 0;
    const to = drag!.target.index;
    const width = drag!.width ?? 0;
    const from = drag!.self;
    if (from === undefined) return place >= to ? width : 0;
    if (place === from) return 0;
    if (from < place && place < to) return -width;
    if (to <= place && place < from) return width;
    return 0;
  };
  const fresh = view.fresh;
  // A file being read is the tab shown: the tabs that stood before it are not.
  const away = fresh;
  /** A folded split's close: the whole split, or only the tab in front, asked in the host's own alert. */
  const closeSplit = async (tabs: string[], pane: string) => {
    const title = view.tabs[pane]?.title ?? "this tab";
    const choice = await controller.ask({
      message: `Close all ${tabs.length} tabs in this split?`,
      detail: `Or close only ${title} and keep the rest of the split.`,
      choices: ["Close All", "Close This Tab", "Cancel"],
    });
    if (choice === 0) for (const tab of tabs) controller.close(tab);
    else if (choice === 1) controller.close(pane);
  };

  const style = useMemo(() => {
    const variables: Record<string, string> = { ...hostedChrome(tone), "--color-canvas": view.background, colorScheme: tone.appearance };
    return variables as CSSProperties;
  }, [tone, view.background]);

  // A row of tabs that scrolls keeps the one showing in view.
  useEffect(() => {
    tabsRow.current?.querySelector<HTMLElement>('.ws-tab[aria-selected="true"][data-focused]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [view.model.showing, view.model.focused]);

  // Each end of the row says whether tabs are scrolled past it.
  const markEnds = () => {
    const row = tabsRow.current;
    if (!row) return;
    // Read from the scroll itself, not from the tabs' boxes: a tab moving or growing under a switch is not a row scrolled past its end. The 8 px each end reaches out for the showing tab's feet is not a tab hidden.
    const hidden = row.scrollWidth - row.clientWidth - row.scrollLeft;
    row.toggleAttribute("data-before", row.scrollLeft > 8);
    row.toggleAttribute("data-after", hidden > 8);
  };
  useLayoutEffect(markEnds);
  useEffect(() => {
    const row = tabsRow.current;
    if (!row) return;
    const observer = new ResizeObserver(markEnds);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  /** The strip's places as they stand now. */
  const placesNow = () => [...(strip.current?.querySelectorAll<HTMLElement>(".ws-tabs > [data-entry]") ?? [])].map((element) => {
    const box = element.getBoundingClientRect();
    return { x: box.left, width: box.width };
  });

  /** Where a drag at `point` lands: a place in the strip, a zone of a group, or out of the window. */
  const targetAtWith = (dragging: Drag | null, point: { x: number; y: number }): Target | null => {
    const bar = strip.current?.getBoundingClientRect();
    if (bar && point.y >= bar.top && point.y <= bar.bottom && point.x >= bar.left && point.x <= bar.right) {
      // A place between the strip's tabs, each split counted as one, as they stood before any made room.
      const boxes = dragging?.slots ?? placesNow();
      if (boxes.length === 0) return null;
      const index = stripIndex(boxes, point.x);
      const x = index < boxes.length ? boxes[index].x : boxes.at(-1)!.x + boxes.at(-1)!.width;
      return { kind: "strip", index, x };
    }
    // A tab cannot split beside itself or stand after itself: over its own group nothing is offered
    // (user, 2026-11-04: "drag a tab down to its window (viewpoint) shouldnt trigger split notification as it cannpt").
    const own = dragging && !dragging.whole ? view.model.groups.find((record) => record.tabs.includes(dragging.pane))?.id : undefined;
    for (const { group, title, rect: box } of controller.groupRects()) {
      const rect = { x: box.left, y: box.top, width: box.width, height: box.height };
      const zone = zoneAt(rect, point);
      if (zone && group === own) return null;
      if (zone) return { kind: "zone", group, zone, rect, label: zoneLabel(zone, title) };
    }
    const whole = layer.current?.getBoundingClientRect();
    if (whole && (point.x < whole.left || point.x > whole.right || point.y < whole.top || point.y > whole.bottom)) return { kind: "outside" };
    return null;
  };

  const press = (pane: string) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest(".ws-tab-close")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    // Shown on release, not on the press: a tab dragged onto the scene showing splits beside it.
    setDrag({ pane, from: { x: event.clientX, y: event.clientY }, at: { x: event.clientX, y: event.clientY }, moving: false, target: null });
    // Held on a split's front tab (its first), the press takes the whole split: it folds, to move along the strip as
    // one tab. A press that moves first takes the tab alone, out of the split.
    letGo();
    const own = splitOf(pane);
    if (own && entryGroups(view.model, own)[0]?.tabs[0] === pane) {
      holding.current = setTimeout(() => {
        holding.current = null;
        holdSpread();
        fold();
        setDrag((now) => (now && now.pane === pane && !now.moving ? { ...now, whole: own.id } : now));
      }, HOLD);
    }
  };
  const travel = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const at = { x: event.clientX, y: event.clientY };
    const moving = drag.moving || Math.hypot(at.x - drag.from.x, at.y - drag.from.y) > DRAG_FROM;
    if (moving) letGo();
    // The places are read once, as the drag begins: what moves then is only the tabs making room.
    let begun = drag;
    if (moving && !drag.slots) {
      const entryElements = [...(strip.current?.querySelectorAll<HTMLElement>(".ws-tabs > [data-entry]") ?? [])];
      const held = drag.whole
        ? entryElements.find((element) => element.dataset.entry === drag.whole)
        : strip.current?.querySelector<HTMLElement>(`.ws-tab[data-pane="${drag.pane}"]`);
      const self = held ? entryElements.indexOf(held) : -1;
      begun = { ...drag, slots: placesNow(), self: self >= 0 ? self : undefined, width: held?.getBoundingClientRect().width ?? 0 };
    }
    const target = moving ? targetAtWith(begun, at) : null;
    // A split held whole only moves along the strip: it never splits, and it stays in this window.
    setDrag({ ...begun, at, moving, target: begun.whole && target?.kind !== "strip" ? null : target });
  };
  const release = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    letGo();
    const { pane, moving, target, whole } = drag;
    setDrag(null);
    if (!moving) return controller.focus(pane);
    fold();
    if (!target) return;
    if (whole) return target.kind === "strip" ? controller.moveEntry(whole, target.index) : undefined;
    if (target.kind === "strip") controller.move(pane, { index: target.index });
    else if (target.kind === "zone") controller.move(pane, target.zone === "middle" ? { group: target.group } : { group: target.group, side: target.zone });
    else controller.newWindow(pane);
  };

  useEffect(() => {
    if (!drag?.moving) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      letGo();
      setDrag(null);
    };
    window.addEventListener("keydown", cancel, true);
    return () => window.removeEventListener("keydown", cancel, true);
  }, [drag?.moving]);

  // The tabs move, never jump: a tab joining or leaving a split, a tab reordered or closed beside it, each slides
  // from where it stood to where it now stands. A tab newly in the strip fades in. Only a change in what stands where
  // slides: a tab coming to show moves nothing, and a split folding moves its neighbours by its own transition. Where
  // the tabs stood is read again whenever a transition in the strip ends, so a slide never starts from a place the
  // tabs had already left (user, 2026-11-09: "the tab I see werid flashing when I enter different tabs").
  const stood = useRef(new Map<string, { x: number; width: number }>());
  const order = useRef("");
  const placesOfTabs = () => {
    const tabs = [...(strip.current?.querySelectorAll<HTMLElement>(".ws-tab[data-pane]") ?? [])];
    const places = new Map(tabs.map((element) => {
      const box = element.getBoundingClientRect();
      return [element.dataset.pane!, { x: box.left, width: box.width }] as const;
    }));
    const arrangement = tabs.map((element) => `${element.closest<HTMLElement>(".ws-stack")?.dataset.entry ?? ""}:${element.dataset.pane}`).join("|");
    return { tabs, places, arrangement };
  };
  useEffect(() => {
    const element = strip.current;
    if (!element) return;
    const remeasure = (event: TransitionEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest(".ws-tab, .ws-stack")) stood.current = placesOfTabs().places;
    };
    element.addEventListener("transitionend", remeasure);
    return () => element.removeEventListener("transitionend", remeasure);
  }, []);
  useLayoutEffect(() => {
    const { tabs, places: now, arrangement } = placesOfTabs();
    const nameOf = (element: HTMLElement) => element.dataset.pane!;
    const rearranged = arrangement !== order.current;
    order.current = arrangement;
    const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (rearranged && !still && !drag?.moving && typeof Element.prototype.animate === "function") {
      for (const element of tabs) {
        const was = stood.current.get(nameOf(element));
        const box = now.get(nameOf(element))!;
        if (!was) {
          if (stood.current.size > 0) element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
          continue;
        }
        const moved = was.x - box.x;
        if (Math.abs(moved) < 1 || box.width < 1) continue;
        element.animate([{ transform: `translateX(${moved}px)` }, { transform: "none" }], { duration: 280, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
      }
    }
    stood.current = now;
  });

  const origin = layer.current?.getBoundingClientRect();
  const local = (rect: Rect) => ({
    left: rect.x - (origin?.left ?? 0), top: rect.y - (origin?.top ?? 0), width: rect.width, height: rect.height,
  });

  return (
    <div ref={layer} className="ws-layer" style={style} data-appearance={tone.appearance} data-dragging={drag?.moving ? "" : undefined}>
      <div
        ref={strip}
        className="ws-strip"
        role="tablist"
        aria-label="Open structures"
        {...controller.options.strip?.attributes}
      >
        <div
          ref={tabsRow}
          className="ws-tabs"
          onScroll={markEnds}
          onWheel={(event) => {
            const row = event.currentTarget;
            if (event.deltaX === 0 && event.deltaY !== 0 && row.scrollWidth > row.clientWidth) row.scrollLeft += event.deltaY;
          }}
        >
        {/* The window's tabs: a lone tab, or a split drawn as one tab. Folded, a split shows its first tab with the
            count of the tabs behind it; under the pointer it spreads, smoothly, into one wide
            tab whose tabs are parted by hairlines. Folded it has one close, which asks whether to close it all. */}
        {entries.map((entry, place) => {
          const groups = entryGroups(view.model, entry);
          const dragged = (pane: string) => following && !drag!.whole && drag!.pane === pane;
          const shown = entry.id === view.model.showing;
          const tabOf = (pane: string, own: EntryRecord | null, front = false, closeSplitAs?: () => void, behind = 0) => (
            <Tab
              key={pane}
              entry={own?.id}
              tab={view.tabs[pane]}
              showing={!away && shown && groups.some((record) => record.active === pane)}
              focused={!away && shown && groups.some((record) => record.id === view.model.focused && record.active === pane)}
              front={front}
              behind={behind}
              lifted={drag?.moving === true && !drag.whole && drag.pane === pane && !following}
              follow={dragged(pane) ? followX : undefined}
              aside={own !== null && !dragged(pane) ? aside(place) : 0}
              closesSplit={closeSplitAs !== undefined}
              onClose={closeSplitAs ?? (() => controller.close(pane))}
              onPointerDown={press(pane)}
              onPointerMove={travel}
              onPointerUp={release}
              onPointerCancel={() => setDrag(null)}
              onMenu={(x, y) => setMenu({ pane, x, y })}
            />
          );
          if (groups.length < 2) return groups[0]?.tabs.map((pane) => tabOf(pane, entry)) ?? [];
          const open = spread === entry.id;
          const tabs = groups.flatMap((group) => group.tabs);
          // Folded, a split always shows its first tab in front, whichever tab has the focus, so the card in front
          // never flips; spread, the others open out to its right.
          const front = tabs[0];
          return [
            <div
              key={entry.id}
              className="ws-stack"
              data-entry={entry.id}
              data-split=""
              data-open={open ? "" : undefined}
              data-showing={shown && !away ? "" : undefined}
              data-held={drag?.whole === entry.id ? "" : undefined}
              data-following={following && drag!.whole === entry.id ? "" : undefined}
              data-breaking={breaking === entry.id ? "" : undefined}
              style={{
                transform: following && drag!.whole === entry.id ? `translateX(${followX}px)` : aside(place) ? `translateX(${aside(place)}px)` : undefined,
              } as CSSProperties}
              onPointerLeave={() => { holdSpread(); if (!drag) fold(); }}
            >
              <span className="ws-stack-reach" aria-hidden />
              <div
                className="ws-stack-tabs"
                // The pointer resting on the tabs spreads the split; on the folded front's close it is going to close
                // the split, and does not spread it away from under itself.
                onPointerOver={(event) => {
                  if ((event.target as HTMLElement).closest(".ws-tab-close")) holdSpread();
                  else if (!open && !spreading.current) spreading.current = setTimeout(() => { spreading.current = null; setSpread(entry.id); }, 120);
                }}
              >
                {/* Folded, the front tab's own close is the split's, so the front keeps one width folded and spread. */}
                {groups.map((group) => (
                  <div key={group.id} className="ws-group" data-group={group.id} data-focused={shown && group.id === view.model.focused ? "" : undefined}>
                    {group.tabs.map((pane) => tabOf(pane, null, pane === front, !open && pane === front ? () => void closeSplit(tabs, front) : undefined, pane === front ? tabs.length - 1 : 0))}
                  </div>
                ))}
              </div>
            </div>,
          ];
        })}
        {fresh && (
          <div role="tab" aria-selected className="ws-tab ws-tab-fresh" data-focused="" tabIndex={0}>
            <span className="ws-tab-label">
              <span className="ws-tab-title">New Tab</span>
            </span>
            <button type="button" className="ws-tab-close" aria-label="Close New Tab" onClick={() => controller.newTab(false)}>
              <X size={12} strokeWidth={2} aria-hidden />
            </button>
          </div>
        )}
        </div>
        <button type="button" className="ws-new" aria-label="New tab" onClick={() => controller.newTab()}>
          <Plus size={14} strokeWidth={1.75} aria-hidden />
        </button>
        {drag?.target?.kind === "strip" && !following && origin && (
          <span className="ws-insert" style={{ left: drag.target.x - origin.left - 1 }} aria-hidden />
        )}
      </div>
      {(empty || fresh) && <Empty controller={controller} recent={view.recent} fresh={fresh} />}
      <Loading
        on={!fresh && view.settling !== null}
        title={view.settling ? view.tabs[view.settling]?.title : undefined}
      />
      {drag?.target?.kind === "zone" && (
        <div className="ws-drop" style={local(zoneRect(drag.target.rect, drag.target.zone))} aria-hidden>
          <span className="ws-drop-label">{drag.target.label}</span>
        </div>
      )}
      {/* Over a group the overlay names the target; elsewhere the tab's name follows the pointer, held inside the window. */}
      {drag?.moving && drag.target?.kind !== "zone" && !following && origin && (
        <div
          className="ws-ghost"
          style={{
            left: Math.min(drag.at.x - origin.left + 12, origin.width - 296),
            top: Math.min(drag.at.y - origin.top + 12, origin.height - 40),
          }}
          role="status"
        >
          {drag.whole
            ? entryGroups(view.model, entries.find((entry) => entry.id === drag.whole)).flatMap((group) => group.tabs).map((pane) => view.tabs[pane]?.title).join(" · ")
            : drag.target?.kind === "outside" ? `${view.tabs[drag.pane]?.title} in a new window` : view.tabs[drag.pane]?.title}
        </div>
      )}
      {menu && view.tabs[menu.pane] && (
        <TabMenu
          at={{ x: menu.x - (origin?.left ?? 0), y: menu.y - (origin?.top ?? 0) }}
          others={allTabs(view.model).length > 1}
          inSplit={splitOf(menu.pane) !== undefined}
          onClose={() => setMenu(null)}
          act={(action) => {
            setMenu(null);
            const pane = menu.pane;
            if (action === "right" || action === "down") controller.split(pane, action);
            else if (action === "duplicate") controller.duplicate(pane);
            else if (action === "window") controller.newWindow(pane);
            else if (action === "close") controller.close(pane);
            else if (action === "break") controller.breakSplit(pane);
            else controller.closeOthers(pane);
          }}
        />
      )}
    </div>
  );
}

function Tab({ entry, tab, showing, focused, front = false, behind = 0, lifted, follow, aside = 0, closesSplit = false, onClose, onMenu, ...pointer }: {
  /** A lone tab's entry, which the strip counts its places by. */
  entry?: string;
  tab: TabView | undefined;
  showing: boolean;
  focused: boolean;
  /** The card in front of a folded split. */
  front?: boolean;
  /** A split's front tab: how many tabs fold behind it. */
  behind?: number;
  lifted: boolean;
  /** Dragged along the strip: how far it has followed the pointer. */
  follow?: number;
  /** How far it stands aside for a tab dragged past it. */
  aside?: number;
  /** The close asks about the whole split: a folded split's front tab. */
  closesSplit?: boolean;
  onClose(): void;
  onMenu(x: number, y: number): void;
  onPointerDown(event: ReactPointerEvent<HTMLDivElement>): void;
  onPointerMove(event: ReactPointerEvent<HTMLDivElement>): void;
  onPointerUp(event: ReactPointerEvent<HTMLDivElement>): void;
  onPointerCancel(): void;
}) {
  if (!tab) return null;
  return (
    <div
      role="tab"
      tabIndex={showing ? 0 : -1}
      aria-selected={showing}
      data-pane={tab.pane}
      data-status={tab.status}
      aria-busy={tab.status !== "ready"}
      data-entry={entry}
      data-focused={focused ? "" : undefined}
      data-front={front ? "" : undefined}
      data-lifted={lifted ? "" : undefined}
      data-following={follow !== undefined ? "" : undefined}
      style={follow !== undefined ? { transform: `translateX(${follow}px)` } : aside ? { transform: `translateX(${aside}px)` } : undefined}
      className={`ws-tab${tab.status !== "ready" ? " ws-tab-opening" : ""}`}
      onContextMenu={(event) => {
        event.preventDefault();
        onMenu(event.clientX, event.clientY);
      }}
      onAuxClick={(event) => {
        if (event.button === 1) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
          const box = event.currentTarget.getBoundingClientRect();
          onMenu(box.left, box.bottom);
          event.preventDefault();
        }
      }}
      {...pointer}
    >
      <span className="ws-tab-label">
        <span className="ws-tab-title">{tab.title}</span>
        {behind > 0 && <span className="ws-tab-behind" aria-label={`and ${behind} more in this split`}>+{behind}</span>}
      </span>
      <button type="button" className="ws-tab-close" aria-label={closesSplit ? "Close the split" : `Close ${tab.title}`} onClick={onClose}>
        <X size={12} strokeWidth={2} aria-hidden />
      </button>
    </div>
  );
}

/**
 * The stage while a file reads and until its first picture: the scene's own ground with a spinner at its centre.
 * It comes at once and goes by fading, so the structure fades in under it; the spinner itself waits a moment before
 * it shows, so a quick open never flashes one (user, 2026-11-05).
 */
function Loading({ on, title }: { on: boolean; title: string | undefined }) {
  // The name stays through the fade, so the words do not vanish before the sheet does.
  const [named, setNamed] = useState(title);
  useEffect(() => { if (on && title) setNamed(title); }, [on, title]);
  return (
    <div className="ws-loading" data-on={on ? "" : undefined} role="status" aria-live="polite" aria-hidden={!on}>
      <div className="ws-loading-body">
        <span className="ws-spinner" aria-hidden />
        <span className="ws-loading-name">{named ? `Opening ${named}` : ""}</span>
      </div>
    </div>
  );
}

type Action = "right" | "down" | "duplicate" | "break" | "window" | "close" | "others";

/** A card at `at` on the layer: kept inside the window, its first button focused, closed by Escape or a press away. */
function usePopover(at: { x: number; y: number }, onClose: () => void) {
  const card = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ left: at.x, top: at.y });

  useLayoutEffect(() => {
    // Kept inside the window: flipped up or left where it would run past an edge.
    const element = card.current;
    const parent = element?.offsetParent as HTMLElement | null;
    if (!element || !parent) return;
    const left = Math.max(8, Math.min(at.x, parent.clientWidth - element.offsetWidth - 8));
    const top = at.y + element.offsetHeight + 8 > parent.clientHeight ? Math.max(8, at.y - element.offsetHeight) : at.y;
    setBox({ left, top });
    element.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [at.x, at.y]);

  useEffect(() => {
    const away = (event: PointerEvent) => {
      if (!event.composedPath().includes(card.current!)) onClose();
    };
    const keys = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", keys, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", keys, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  return { card, box };
}

function TabMenu({ at, others, inSplit, act, onClose }: { at: { x: number; y: number }; others: boolean; inSplit: boolean; act(action: Action): void; onClose(): void }) {
  const { card, box } = usePopover(at, onClose);
  const items: { action: Action; label: string; key?: string; disabled?: boolean; rule?: boolean }[] = [
    { action: "right", label: "Split Right", key: keyName("\\") },
    { action: "down", label: "Split Down" },
    { action: "duplicate", label: "Duplicate" },
    // Only on a tab of a split: its tabs stand apart again, each a tab of its own.
    ...(inSplit ? [{ action: "break" as const, label: "Break Split" }] : []),
    { action: "window", label: "Move to New Window" },
    { action: "close", label: "Close", key: keyName("W"), rule: true },
    { action: "others", label: "Close Others", disabled: !others },
  ];

  return (
    <div
      ref={card}
      role="menu"
      aria-label="Tab"
      className="ws-menu"
      style={box}
      onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        const buttons = [...card.current!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
        const at = buttons.indexOf(event.target as HTMLButtonElement);
        const next = buttons[(at + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length];
        next?.focus();
      }}
    >
      {items.map((item) => (
        <Fragment key={item.action}>
          {item.rule && <div className="ws-menu-rule" role="separator" />}
          <button type="button" role="menuitem" disabled={item.disabled} className="ws-menu-item" onClick={() => act(item.action)}>
            <span>{item.label}</span>
            {item.key && <kbd className="ws-menu-key">{item.key}</kbd>}
          </button>
        </Fragment>
      ))}
    </div>
  );
}

/** No tab open: that nothing is, a quiet Open… and the recent paths, on the window's glass, all on its centre line. */
function Empty({ controller, recent, fresh }: { controller: Controller; recent: string[]; fresh: boolean }) {
  const split = (path: string) => {
    const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
    return { name: path.slice(cut + 1) || path, folder: cut > 0 ? path.slice(0, cut) : "" };
  };
  return (
    <div className="ws-empty" data-fresh={fresh ? "" : undefined}>
      <div className="ws-empty-body">
        {!fresh && (
          <div className="ws-empty-say">
            <span className="ws-empty-title">Nothing open</span>
            <span className="ws-empty-hint">Drop a structure or a run here, or open one</span>
          </div>
        )}
        {controller.canRequestOpen && (
          <button type="button" className="ws-open" onClick={controller.requestOpen}>
            <FolderOpen size={14} strokeWidth={1.75} aria-hidden />
            <span>Open…</span>
            <kbd className="ws-menu-key">{keyName("O")}</kbd>
          </button>
        )}
        {recent.length > 0 && (
          <nav className="ws-recent" aria-label="Recent">
            <span className="ws-recent-title">Recent</span>
            {recent.slice(0, 8).map((path) => {
              const { name, folder } = split(path);
              return (
                <div key={path} className="ws-recent-row">
                  <button type="button" className="ws-recent-item" onClick={() => controller.open(path)}>
                    <span className="ws-recent-name">{name}</span>
                    <span className="ws-recent-folder">{folder}</span>
                  </button>
                  {controller.canForgetRecent && (
                    <button type="button" className="ws-recent-forget" aria-label={`Remove ${name} from Recent`} onClick={() => controller.forgetRecent(path)}>
                      <Trash2 size={14} strokeWidth={1.75} aria-hidden />
                    </button>
                  )}
                </div>
              );
            })}
          </nav>
        )}
      </div>
    </div>
  );
}
