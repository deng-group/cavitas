import { SettingsSearch, SettingsSearchGlyph, SettingsMatches } from "./settings/SettingsSearch";
import { rootElement, useRuntime } from "../state/runtime";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, LayoutGrid, Cloud, HardDrive, House, Link2, Mouse, PanelRight, Puzzle, SlidersHorizontal, Unlink2, X } from "lucide-react";
import { useScene, type PanelPlace } from "../state/store";
import { IconButton } from "../ui/controls";
import { Appearing } from "../ui/Appearing";
import { Resizer } from "./Resizer";
import { DrawerGrip } from "./DrawerGrip";
import { cornerRoom } from "./corner-room";
import { isCovering } from "../viewer/cover";
import { useSelection } from "../state/selection";
import { usePanelTiles, type Tile } from "./tiles";
import { inPane } from "../shell/protocol";
import { mark } from "../lib/timeline";
import { CacheTab } from "./tabs/CacheTab";
import { CloudTab } from "./tabs/CloudTab";
import { useCloudProvider } from "../state/cloud";
import { useInstalled } from "../feature/installed";
import { FeaturesTab } from "./tabs/FeaturesTab";
import { InteractionTab } from "./tabs/InteractionTab";
import { PreferencesTab } from "./tabs/PreferencesTab";
import { WidgetsTab } from "./tabs/WidgetsTab";
import { WidgetDock } from "./widgets/WidgetDock";
import { SettingsTab, type SettingsPage } from "./tabs/SettingsTab";
import { useFeatures } from "../feature/registry";
import { BoxPage, BoxPageHeading } from "./BoxPage";
import { CutPage, CutPageHeading } from "./CutPage";
import { BufferingBadge } from "./Buffering";
import { EffectsBadge } from "./Effects";
import { FrameCardButton } from "./FrameCardButton";

/** The pages under Settings: about the device and the panel, not the picture. Each goes back to Settings. */
const SETTINGS_PAGES = [
  { key: "preferences", title: "Preferences", about: "Auto-save, sharing between viewers, restore defaults", icon: SlidersHorizontal, Panel: PreferencesTab },
  { key: "interaction", title: "Interaction", about: "What a scroll, a drag and a key do", icon: Mouse, Panel: InteractionTab },
  { key: "cache", title: "Cache", about: "Frames kept on this device", icon: HardDrive, Panel: CacheTab },
  { key: "cloud", title: "Cloud", about: "Servers linked to this window and their jobs", icon: Cloud, Panel: CloudTab },
  { key: "features", title: "Features", about: "Installed features: on, off, remove", icon: Puzzle, Panel: FeaturesTab },
  { key: "widgets", title: "Widgets", about: "Settings kept on the scene, and their sets", icon: LayoutGrid, Panel: WidgetsTab },
] as const satisfies readonly (SettingsPage & { Panel: unknown })[];

/**
 * Everything that is not the scene, on one pane beside it — or over it.
 *
 * There was a rail of settings on the left and a list of cavities on the right,
 * which split one job across two edges of the window and left the scene in a
 * slot between them. They are one panel now, floating over a full-bleed canvas:
 * the picture is never cut into, and closing the panel gives the whole window
 * back to it without the camera having to reframe. Below 640px the same panel
 * becomes the window, because a 320px card beside a sliver of scene serves
 * neither — and at that size it starts collapsed, because a panel filling the
 * window on arrival shows the controls and none of what they are for.
 *
 * It opens on a home screen that lists its sections as apps: a glyph with its
 * word beside it on one line, so nothing has to be guessed from an unlabelled
 * icon, and nothing stands along the foot. Once inside, every
 * level is the same header over its own body: the level's name, then Home and
 * the panel's button at the trailing edge; a thing's own page adds the way back to
 * its list at the leading edge. Leaving is always done from the top.
 *
 * Collapsing moves the pane off-screen on the compositor — transform only, with
 * everything kept mounted — so neither the tabs nor the canvas is laid out again.
 * `visibility` is what takes it out of the tab order. Nothing here is
 * transitioned: the panel is a control surface, and a control surface that takes
 * a third of a second to answer a keypress reads as lag, not polish.
 */
export function Panel() {
  const runtime = useRuntime();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const searchId = useId();
  const searchGlyph = useRef<HTMLButtonElement>(null);
  const settings = useScene((state) => state.settings);
  const patch = useScene((state) => state.patch);
  const tiles = usePanelTiles();
  const asked = useScene((state) => state.tab);
  // The page of a feature or a layer that has gone is home again.
  const tab = (asked === "layers" || asked.startsWith("feature:")) && !tiles.pages.some((each) => each.key === asked) ? "home" : asked;
  const setTab = useScene((state) => state.setTab);
  const paneRef = useRef<HTMLDivElement>(null);

  const open = settings.panelOpen;
  useEffect(() => mark("panel"), []);
  // The Cloud app is the host's: a window that can link provides it; a notebook or a browser page has none.
  const cloud = useCloudProvider();
  // And a page with nothing behind it has no features to install or remove.
  const manages = useInstalled((state) => state.provider?.manages ?? false);
  const pages = SETTINGS_PAGES.filter(({ key }) => (key !== "cloud" || cloud !== null) && (key !== "features" || manages));
  const page = pages.find((entry) => entry.key === tab);
  const active: { title: string; Panel: (() => ReactNode) | null } | undefined =
    page ?? tiles.pages.find((entry) => entry.key === tab);
  // A page for a thing the scene no longer has — a search dropped it, a member
  // was swapped in — is no page at all, and the tab it was opened from shows.
  const features = useFeatures((state) => state.features);
  const name = useScene((state) => state.focus);
  const holder = useScene((state) => features.find(({ page }) => state.focus !== null && page?.item?.holds(state.focus, state)));
  const focused = name === null ? undefined : holder?.page?.item;

  // Where the list was scrolled to when a thing's page was opened from it, so
  // coming back lands on the row just left rather than at the top. Recorded
  // only while the list is showing: the page's own scroll is its own.
  const scrollRef = useRef<HTMLDivElement>(null);
  const listScroll = useRef(0);
  const boxPage = useScene((state) => state.boxPage);
  const cutPage = useScene((state) => state.cutPage);
  const onPage = Boolean(focused) || boxPage || cutPage;
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller) scroller.scrollTop = onPage ? 0 : listScroll.current;
  }, [onPage]);

  // How much of the scene's right edge this pane is standing on, published to
  // the document so the caption can end where the pane begins. It is a custom
  // property rather than a prop because the caption is not below this in the
  // tree: they are two surfaces over one canvas, and the only thing they share
  // is the window. A drag writes the live width to the pane itself and the
  // store only once the pointer is let go, so the caption follows a resize on
  // release — the same deal the list's width gives the gizmo.
  useEffect(() => {
    const root = rootElement(runtime);
    root.style.setProperty("--panel-open-w", `${settings.panelWidth}px`);
    return () => {
      root.style.removeProperty("--panel-open-w");
    };
  }, [settings.panelWidth]);

  useRowClearance(paneRef, open && settings.showChrome);
  useCornerRoom();

  return (
    <>
      <div
        className={`panel-frame ${open && settings.showChrome ? "panel-frame-open" : ""}`}
        aria-hidden={!open}
      >
        {open && settings.showChrome && (
          <Resizer width={settings.panelWidth} onWidth={(panelWidth) => patch({ panelWidth })} target={paneRef} />
        )}
        {open && settings.showChrome && <DrawerGrip label="Resize the panel" onShut={() => patch({ panelOpen: false })} />}
        <div
          ref={paneRef}
          className="panel-pane glass"
          style={{
            ["--panel-w" as string]: `${settings.panelWidth}px`,
            transform: open && settings.showChrome ? "none" : "translateX(calc(100% + 1.5rem))",
            visibility: open && settings.showChrome ? "visible" : "hidden",
          }}
        >
          {/* The scene's caption belongs on the plot, the way a figure title
              does, so it is not repeated here: this line names the level the
              panel is on, and home, where every section is named by its own
              tile, has none. */}
          <PanelHeader
            leading={
              boxPage ? <BoxPageHeading /> : cutPage ? <CutPageHeading /> : focused ? <focused.Heading name={name!} />
                : page ? <SettingsPageHeading title={page.title} onBack={() => setTab("settings")} />
                : <PanelTitle title={active?.title ?? ""} />
            }
            appearing={
              <>
                {focused?.Actions && (
                  <Appearing>
                    <focused.Actions name={name!} />
                  </Appearing>
                )}
                {open && <BufferingBadge floating={false} />}
                {open && <EffectsBadge floating={false} />}
              </>
            }
            home={onPage || page ? "absent" : tab === "home" ? "unseen" : "shown"}
            onHome={() => setTab("home")}
            syncingAll={settings.syncSettings === "all"}
            onSyncAll={() => patch({ syncSettings: settings.syncSettings === "all" ? "style" : "all" })}
            onClose={() => patch({ panelOpen: false })}
            search={onPage ? null : (
              <SettingsSearchGlyph open={searching} onOpen={() => setSearching(true)} glyphRef={searchGlyph} controls={searchId} />
            )}
            searchField={onPage ? null : (
              <SettingsSearch id={searchId} query={query} onQuery={setQuery} open={searching}
                onShut={() => setSearching(false)} glyphRef={searchGlyph} />
            )}
            searching={searching && !onPage}
          />

          <div
            ref={scrollRef}
            onScroll={(event) => {
              if (!onPage) listScroll.current = event.currentTarget.scrollTop;
            }}
            className={`scroll-stable min-h-0 min-w-0 flex-1 overflow-x-hidden px-3 ${!onPage && tab === "home" ? "pb-[52px]" : "pb-3"}`}
          >
            {/* Keyed so a tab change swaps the panel outright rather than
                laying two panels of different heights over one another. Nothing
                is animated: the panel appears and disappears with the keypress,
                and a section arrives the moment its tab is pressed. */}
            <div key={boxPage ? "box" : cutPage ? "cut" : focused ? `item:${name}` : tab} className="min-w-0">
              {query.trim() && !onPage ? <SettingsMatches query={query} /> : boxPage ? (
                <div data-python="box"><BoxPage /></div>
              ) : cutPage ? (
                <div data-python="cut"><CutPage /></div>
              ) : focused ? (
                <focused.Page name={name!} />
              ) : tab === "settings" ? (
                <SettingsTab pages={pages} onOpen={setTab} />
              ) : active?.Panel ? (
                <active.Panel />
              ) : (
                <Home tiles={tiles.home} onOpen={setTab} />
              )}
            </div>
          </div>
          {!onPage && tab === "home" && <FrameCardButton />}
        </div>
      </div>

      {/* Parked on the exact centre the close button holds while the panel is
          open — see `.panel-toggle` — so the glyph never moves, only swaps.
          A landmark that shifts, however slightly, teaches the eye to look in
          two places. It only turns off. */}
      {!open && (
        <div className="corner-extras corner-extras-float">
          <BufferingBadge floating />
          <EffectsBadge floating />
        </div>
      )}

      {settings.showPanelToggle && settings.showChrome && (
        <IconButton
          title="Open the panel (P)"
          onClick={() => {
            patch({ panelOpen: true });
            if (!inPane(runtime) && isCovering(runtime)) useSelection.of(runtime).getState().setOpen(false);
          }}
          size={36}
          // No opacity of its own when shown: a utility would outrank the
          // full-screen rule that fades it with the rest of the chrome.
          className={`panel-toggle glass ${open ? "pointer-events-none opacity-0" : ""}`}
        >
          <PanelRight size={16} strokeWidth={1.75} className="rotate-180" />
        </IconButton>
      )}

      {/* A pane of a split page carries none: its scene is the page's to arrange. */}
      {!inPane(runtime) && (
        <WidgetDock onFind={(label) => { patch({ panelOpen: true }); setSearching(true); setQuery(label); }} />
      )}
    </>
  );
}

/** A page under Settings: the way back to Settings in Home's place, then the page's name. */
function SettingsPageHeading({ title, onBack }: { title: string; onBack(): void }) {
  return (
    <>
      <IconButton title="Back to settings" onClick={onBack} size={36}>
        <ArrowLeft size={16} strokeWidth={1.75} />
      </IconButton>
      <PanelTitle title={title} />
    </>
  );
}

/**
 * Keep the open panel out from under the list's row of controls (the list's button, playback, the frame steps, the
 * window's control) in a viewer of its own. Where the row reaches across to the panel's card, the card starts below
 * the row, as a split page's pane does (`--pane-panel-drop`, `shell/pane.ts`): at 640 px and a little wider the row
 * stood over the panel's header, its full-screen button on the header's first button. Measured, because the row's
 * width is what it holds (a run's transport and steps, a readout while it plays). Where the panel covers the viewer
 * (`viewer/cover.ts`), the row stands down in the stylesheet.
 */
function useRowClearance(pane: React.RefObject<HTMLDivElement | null>, open: boolean): void {
  const runtime = useRuntime();
  useLayoutEffect(() => {
    const root = rootElement(runtime);
    if (inPane(runtime) || !open) {
      root.style.removeProperty("--panel-drop");
      return;
    }
    let said = -1;
    const measure = () => {
      const card = pane.current?.getBoundingClientRect();
      const row = root.querySelector<HTMLElement>(".strip-controls")?.getBoundingClientRect();
      const frame = pane.current?.parentElement?.getBoundingClientRect();
      // The card's left edge where it stands with no drop: its top-left corner is where the row would meet it.
      const over = card && row && frame && row.width > 0 && row.right + CLEARANCE > card.left && row.top < card.top + card.height;
      const drop = over ? Math.max(0, Math.ceil(row.bottom + CLEARANCE - frame.top - PANEL_INSET_PX)) : 0;
      if (drop === said) return;
      said = drop;
      if (drop) root.style.setProperty("--panel-drop", `${drop}px`);
      else root.style.removeProperty("--panel-drop");
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(root);
    const row = root.querySelector<HTMLElement>(".strip-controls");
    if (row) watch.observe(row);
    if (pane.current) watch.observe(pane.current);
    return () => {
      watch.disconnect();
      root.style.removeProperty("--panel-drop");
    };
  }, [runtime, pane, open]);
}

/** The row's pieces in the order they are put away, as a split page's row does (`FOLDS` in `shell/chrome.ts`). */
const ROW_PIECES = [".strip-steps", ".window-toggle", ".playback-split"];

/**
 * Keep the panel's button on the line of the list's row, clear of it, at every width in a viewer of its own: the badges beside the button go under it (`data-corner-stacked`) and then the row puts its own pieces away (`data-row-fold`), by the viewer's width alone (`cornerRoom`). A button never goes to a second line.
 */
function useCornerRoom(): void {
  const runtime = useRuntime();
  useLayoutEffect(() => {
    const root = rootElement(runtime);
    if (inPane(runtime)) return;
    // A piece put away has no width, so each keeps the one it was last drawn at.
    const drawn = ROW_PIECES.map(() => 0);
    const measure = () => {
      const row = root.querySelector<HTMLElement>(".strip-controls");
      const pieces: number[] = [];
      ROW_PIECES.forEach((selector, index) => {
        const piece = row?.querySelector<HTMLElement>(selector);
        if (piece?.offsetWidth) drawn[index] = piece.offsetWidth;
        pieces.push(piece ? drawn[index]! : 0);
      });
      const { stacked, folded } = cornerRoom(root.clientWidth, {
        inset: CORNER_X_PX,
        gap: row ? Number.parseFloat(getComputedStyle(row).columnGap) || 0 : 0,
        button: root.querySelector<HTMLElement>(".panel-toggle")?.offsetWidth ?? 0,
        list: row?.querySelector<HTMLElement>(".strip-toggle")?.offsetWidth ?? 0,
        pieces,
      });
      root.toggleAttribute("data-corner-stacked", stacked);
      if (folded) root.dataset.rowFold = String(folded);
      else delete root.dataset.rowFold;
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(root);
    const row = root.querySelector<HTMLElement>(".strip-controls");
    if (row) watch.observe(row);
    return () => {
      watch.disconnect();
      root.removeAttribute("data-corner-stacked");
      delete root.dataset.rowFold;
    };
  }, [runtime]);
}

/** The gap kept between the row and the card, as between any two floating surfaces here. */
const CLEARANCE = 8;
/** The stylesheet's `--panel-inset`. */
const PANEL_INSET_PX = 12;
/** The stylesheet's `--corner-x` over a scene. */
const CORNER_X_PX = 20;

function PanelTitle({ title }: { title: string }) {
  return <h2 className="panel-title min-w-0 flex-1 truncate text-[13px] font-medium text-ink">{title}</h2>;
}

/**
 * One header for every level of the panel.
 *
 * Its buttons are the size they float at. The panel's own button holds the
 * box the floating toggle holds while the panel is shut, so its glyph swaps
 * rather than moves, and beside it, one gap along, stands the one switch that
 * is about every viewer rather than this panel's place — whether all of them
 * share every setting. Whatever comes and goes stands past those two, in
 * `appearing`, in the order it arrived. Home leads the line, before the level's
 * name; on home it is kept but not shown, so the slot keeps its width and the
 * name does not move as a section is entered. A page's own way back stands in
 * that slot in its place, so the line holds one button there, never two.
 */
function PanelHeader({
  leading,
  appearing,
  home,
  onHome,
  syncingAll,
  onSyncAll,
  onClose,
  search,
  searchField,
  searching,
}: {
  leading: ReactNode;
  appearing: ReactNode;
  home: "shown" | "unseen" | "absent";
  onHome(): void;
  syncingAll: boolean;
  onSyncAll(): void;
  onClose(): void;
  /** The settings search's glyph and field, or null on a page that has no search. */
  search: ReactNode;
  searchField: ReactNode;
  /** Whether the search field is open over the line, every other button faded under it. */
  searching: boolean;
}) {
  const runtime = useRuntime();
  return (
    <header data-searching={searching ? "" : undefined}
      className="panel-header relative flex shrink-0 items-center px-[var(--panel-header-pad)] pt-[var(--panel-header-pad)] pb-1">
      <div className="panel-header-line flex min-w-0 flex-1 items-center gap-[var(--corner-gap)]" inert={searching}>
      {home !== "absent" && (
        <IconButton title="Home" onClick={onHome} size={36} className={`panel-home ${home === "shown" ? "" : "invisible"}`}>
          <House size={16} strokeWidth={1.75} aria-hidden />
        </IconButton>
      )}
      {leading}
      <div className="corner-extras">{appearing}</div>
      <IconButton
        title={syncingAll ? "Syncing all settings; press to stop" : "Sync all settings"}
        onClick={onSyncAll}
        active={syncingAll}
        size={36}
        tooltip="left"
        className="panel-sync-all"
      >
        {syncingAll ? <Link2 size={16} strokeWidth={1.75} aria-hidden /> : <Unlink2 size={16} strokeWidth={1.75} aria-hidden />}
      </IconButton>
      {search}
      <IconButton title="Close the panel (P)" onClick={onClose} size={36}>
        {/* Where the panel covers the viewer or is its drawer it closes like a window; a
            pane's panel is always the card beside its scene. */}
        <PanelRight size={16} strokeWidth={1.75} className={inPane(runtime) ? "" : "[[data-cover]_&]:hidden [[data-drawer]_&]:hidden"} />
        {!inPane(runtime) && <X size={16} strokeWidth={1.75} className="hidden [[data-cover]_&]:block [[data-drawer]_&]:block" />}
      </IconButton>
      </div>
      {searchField}
    </header>
  );
}

/** The panel's sections as a home screen of tiles, each one the way in. */
function Home({ tiles, onOpen }: { tiles: readonly Tile[]; onOpen(tab: PanelPlace): void }) {
  return (
    <nav aria-label="Panel sections" className="home-grid">
      {tiles.map((entry) => (
        <button key={entry.key} type="button" onClick={() => onOpen(entry.key)} className="home-tile">
          <span className="home-icon" aria-hidden>
            <entry.icon size={18} strokeWidth={1.75} />
          </span>
          <span className="home-label">{entry.title}</span>
        </button>
      ))}
    </nav>
  );
}
