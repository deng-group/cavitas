import { memo, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, PanelLeft, X } from "lucide-react";
import { useScene } from "../state/store";
import { showMember } from "../state/member";
import { selectionOf, useSelection } from "../state/selection";
import { openRow, playable, rowsAreMembers, stepFrame, useFrameSelected, usePlayhead } from "../state/frame-list";
import { sceneFrames, usePlayback } from "../state/playback";
import { rootElement, type Runtime, useRuntime } from "../state/runtime";
import { IconButton } from "../ui/controls";
import { CopyButton } from "../ui/CopyButton";
import { Formula } from "../ui/Formula";
import { StripResizer } from "./StripResizer";
import { DrawerGrip } from "./DrawerGrip";
import { useDrawer } from "../state/drawer";
import { isCovering } from "../viewer/cover";
import { PlaybackControls } from "./PlaybackControls";
import { FrameRail } from "./FrameRail";
import { inPane, isShell } from "../shell/protocol";
import { ShellControls } from "../shell/SplitSettings";
import { WindowButton } from "./WindowButton";
import type { SelectionRow } from "../types";

/**
 * An image previewer for structures: a list beside the one that is open.
 *
 * This exists to carry a conversation between whoever filtered a corpus and
 * whoever has to look at the result. So the list is visible beside the scene
 * rather than behind a tab, the header states the query that produced it, and
 * stepping is the primary verb — the arrows are permanent controls, not a
 * hover affordance and not a keyboard secret.
 *
 * It takes the left edge because the window now has two jobs. The right panel
 * is settings for the structure on screen; this is navigation across a set. The
 * test is whether a surface should survive a tab change: settings should not,
 * navigation must. A list that was discarded every time somebody opened
 * Cavities to look at the member they had just picked would be a list nobody
 * uses twice.
 *
 * It is the panel's mirror and is built like one: full height inside the same
 * inset and the same width to the pixel. Its three controls stay in one fixed
 * top-left row while the pane opens underneath them, so neither the arrows nor
 * keyboard focus jump when the list is collapsed. The orientation gizmo is what
 * moves instead — it belongs to the scene, so it sits at the bottom left of
 * what is left of the scene rather than holding a notch out of this list.
 *
 * **The list names its members and draws none of their numbers.** A set arrives
 * already sorted by the value the query was about, so position in the list is
 * the ranking and a column of figures beside it is the same statement made
 * twice — and made worse the second time, because a number printed with no
 * units and no direction invites a reading of "good" and "bad" that only a
 * clearance can carry. The values ride in the manifest and go back to Python
 * whole; the numbers belong in the notebook that asked for them, and the set's
 * own `repr` states the count, the sort and the extreme in one line.
 *
 * Every part of it appears only when it has more than one thing to say. One
 * member: no strip at all, and the page is the single view cavitas has always
 * drawn.
 */
export function Strip() {
  const runtime = useRuntime();
  // A pane of a split page is stepped from the page's own list.
  if (inPane(runtime)) return null;
  if (!playable(runtime)) {
    return (
      <div className="strip-controls left-controls">
        <RowEnd floating />
      </div>
    );
  }
  return <Pane />;
}

/** The end of the row: the window's control, and a split page's settings after it. */
function RowEnd({ floating }: { floating: boolean }) {
  const runtime = useRuntime();
  return isShell(runtime) ? <ShellControls floating={floating} /> : <WindowButton className="window-toggle" floating={floating} />;
}

/**
 * The rows, from whichever shape the page carries its frames in.
 *
 * A set names its members and a sequence captions its frames, and both are the
 * list a reader steps down. A frame has no content hash to paste and no formula
 * of its own -- every frame of a sequence is the same compound, and printing it
 * seven times says nothing seven times -- so its row is its caption alone. A
 * split page's list is the exception: its frames are the members of a pane's
 * set, and it carries their formulas as the pane's own list would.
 */
const rowsOf = new WeakMap<object, SelectionRow[]>();

function rows(runtime: Runtime): SelectionRow[] {
  const set = selectionOf(runtime);
  if (set) return set.items;
  const frames = sceneFrames(runtime);
  if (!frames) return [];
  const kept = rowsOf.get(frames);
  if (kept && kept.length === frames.count) return kept;
  // One row a frame, counted, never read off the labels: a streamed run (the app's) carries none.
  const made = Array.from({ length: frames.count }, (_, index) => ({
    name: "",
    title: frames.labels[index] || `Frame ${index + 1}`,
    formula: frames.formulas?.[index] ?? "",
    values: {},
  }));
  rowsOf.set(frames, made);
  return made;
}

function Pane() {
  const runtime = useRuntime();
  const members = rows(runtime);
  const chrome = useScene((state) => state.settings.showChrome);
  const open = useSelection((state) => state.open) && chrome;
  const setOpen = useSelection((state) => state.setOpen);
  const paneRef = useRef<HTMLDivElement>(null);
  const playing = usePlayback((state) => state.playing);
  const width = useSelection((state) => state.width);
  const setWidth = useSelection((state) => state.setWidth);

  // How much of the scene's left edge this list is standing on, published to
  // the document so the orientation gizmo can start where the list ends. It is
  // a custom property rather than a prop because the gizmo is not below this in
  // the tree: they are two surfaces over one canvas, and the only thing they
  // share is the window.
  useEffect(() => {
    const root = rootElement(runtime);
    root.style.setProperty("--strip-open-w", open ? `${width}px` : "0px");
    return () => {
      root.style.removeProperty("--strip-open-w");
    };
  }, [open, width]);

  return (
    <>
      <div className={`strip-frame ${open ? "strip-frame-open" : ""}`} aria-hidden={!open}>
        <div
          ref={paneRef}
          className="strip-pane glass"
          style={{
            ["--strip-w" as string]: `${width}px`,
            transform: open ? "none" : "translateX(calc(-100% - 1.5rem))",
            visibility: open ? "visible" : "hidden",
          }}
        >
          {/* The fixed corner controls stand over this space. The selected
              member names itself in its row below, so repeating that title in
              a header would make the same identifier compete with itself. */}
          <div className="strip-head h-[3.25rem] shrink-0" aria-hidden />

          <div className="strip-list scroll-stable min-h-0 min-w-0 flex-1 overflow-x-hidden pr-1.5 pb-3">
            <MemberList members={members} open={open} playing={playing} />
          </div>
        </div>
        {open && <StripResizer width={width} onWidth={setWidth} target={paneRef} />}
        {open && <DrawerGrip label="Resize the list" onShut={() => setOpen(false)} />}
      </div>

      {selectionOf(runtime) && (!sceneFrames(runtime) || rowsAreMembers(runtime)) && <SelectionSync />}

      {chrome && <FrameRail />}

      {chrome && (
        <StripControls open={open} setOpen={setOpen} />
      )}
    </>
  );
}

/** Keep a linked structure set following its list cursor without making the
 * whole pane subscribe to that cursor on every playback tick. */
function SelectionSync() {
  const runtime = useRuntime();
  const index = useSelection((state) => state.cursor);
  useEffect(() => {
    showMember(index, runtime);
  }, [index]);
  return null;
}

/** The small dynamic corner row; the list itself stays mounted while the
 * playhead changes. */
function StripControls({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen(open: boolean): void;
}) {
  const runtime = useRuntime();
  const { index: cursor, count } = usePlayhead();
  const playing = usePlayback((state) => state.playing);
  // Over a drawer the row stands on the scene, open or shut, so its buttons keep their glass.
  const drawer = useDrawer((state) => state.on);
  const floating = !open || drawer;
  return (
    <div className="strip-controls left-controls" data-cursor={cursor}>
      <IconButton
        title={`${open ? "Close" : "Open"} the list (L)`}
        onClick={() => {
          setOpen(!open);
          if (!open && !isShell(runtime) && isCovering(runtime)) useScene.of(runtime).getState().patch({ panelOpen: false });
        }}
        size={36}
        className={`strip-toggle ${floating ? "glass" : ""}`}
      >
        <PanelLeft
          size={16}
          strokeWidth={1.75}
          className={open ? "[[data-cover]_&]:hidden" : ""}
        />
        {open && <X size={16} strokeWidth={1.75} className="hidden [[data-cover]_&]:block" />}
      </IconButton>
      {/* One DOM instance in one fixed row: opening the pane changes only the
          material behind these controls, never their position, size, or
          meaning. The arrows remain present while the clock runs but are
          disabled until it stops. */}
      <PlaybackControls floating={floating}>
        <div className="strip-steps">
          <IconButton
            title="Previous (left or up arrow)"
            onClick={() => stepFrame(-1, runtime)}
            disabled={playing || cursor === 0}
            size={36}
            className={floating ? "glass" : ""}
          >
            <ChevronLeft size={16} strokeWidth={2} aria-hidden />
          </IconButton>
          <IconButton
            title="Next (right or down arrow)"
            onClick={() => stepFrame(1, runtime)}
            disabled={playing || cursor === count - 1}
            size={36}
            className={floating ? "glass" : ""}
          >
            <ChevronRight size={16} strokeWidth={2} aria-hidden />
          </IconButton>
        </div>
      </PlaybackControls>
      <RowEnd floating={floating} />
    </div>
  );
}

/**
 * The numeric playhead belongs to the controls above, not to the list as a
 * whole. Keeping this boundary stable means a playback tick does not even walk
 * the full row tree; the two rows whose selected boolean changed update from
 * their own narrow store selectors below.
 */
const MemberList = memo(function MemberList({
  members,
  open,
  playing,
}: {
  members: SelectionRow[];
  open: boolean;
  playing: boolean;
}) {
  if (members.length > WINDOWED) return <WindowedMembers members={members} open={open} playing={playing} />;
  return (
    <ul className="grid gap-0.5">
      {members.map((item, index) => (
        <Member
          key={`${item.name}-${index}`}
          item={item}
          index={index}
          open={open}
          playing={playing}
        />
      ))}
    </ul>
  );
});

/** Past this many rows the list draws only the ones in view. */
const WINDOWED = 1000;
/** Rows drawn beyond each edge of the view, so a scroll never shows a gap. */
const OVERSCAN = 20;

/**
 * A list of a hundred thousand frames, drawn as the forty in view.
 *
 * Every row is one caption, so they are one height, measured off the first
 * row drawn; the list is that height times the count, and only the rows the
 * scroll is over are elements. Where it scrolls to is kept from its own scroll
 * events, so following the playhead reads no layout: the list is moved only
 * when the frame playing leaves the view.
 */
function WindowedMembers({ members, open, playing }: { members: SelectionRow[]; open: boolean; playing: boolean }) {
  const list = useRef<HTMLUListElement>(null);
  const view = useRef({ top: 0, height: 600 });
  const [pitch, setPitch] = useState(30);
  const [first, setFirst] = useState(0);
  const { index } = usePlayhead();
  const shown = Math.ceil(view.current.height / pitch) + OVERSCAN * 2;

  useEffect(() => {
    const scroller = list.current?.parentElement;
    if (!scroller) return;
    view.current = { top: scroller.scrollTop, height: scroller.clientHeight || 600 };
    const rows = list.current!.children;
    if (rows.length > 2) {
      const measured = (rows[2] as HTMLElement).offsetTop - (rows[1] as HTMLElement).offsetTop;
      if (measured > 0) setPitch(measured);
    }
    const scrolled = () => {
      view.current = { top: scroller.scrollTop, height: scroller.clientHeight || view.current.height };
      setFirst(Math.max(0, Math.floor(view.current.top / pitch) - OVERSCAN));
    };
    scroller.addEventListener("scroll", scrolled, { passive: true });
    return () => scroller.removeEventListener("scroll", scrolled);
  }, [pitch, open]);

  useEffect(() => {
    if (!open) return;
    const scroller = list.current?.parentElement;
    if (!scroller) return;
    const { top, height } = view.current;
    const at = index * pitch;
    if (at >= top && at + pitch <= top + height) return;
    scroller.scrollTop = Math.max(0, at - height / 2);
  }, [index, open, pitch]);

  const last = Math.min(members.length, first + shown);
  return (
    <ul
      ref={list}
      className="grid gap-0.5"
      style={{ paddingTop: first * pitch, paddingBottom: (members.length - last) * pitch }}
    >
      {members.slice(first, last).map((item, offset) => (
        <Member
          key={first + offset}
          item={item}
          index={first + offset}
          open={open}
          playing={playing}
        />
      ))}
    </ul>
  );
}

/**
 * One member: what it is called, what it is, and nothing else.
 *
 * A row is two lines — the name the set calls it by, and the compound it is —
 * because those are the two facts that tell you whether this is the structure
 * you meant. A set that handed over titles is three: the words a reader knows
 * it by, then the identifier under them in the mono face, then the formula.
 * The title never replaces the identifier, because the identifier is what the
 * next call takes and what the copy glyph copies. Everything else the query handed over stays in the manifest, and
 * the list is a way into a scene rather than a table of somebody's numbers
 * rendered small.
 *
 * **Selecting is the only verb.** The list used to be one disclosure per
 * member, each offering a chevron that opened the row *and* selected it,
 * because a row's other values are worth nothing next to a structure you are
 * not looking at. So the chevron was a second press for a decision the first
 * press had already made, and its cost was a column of marks down the left of
 * every identifier saying "there is more here" about nine rows that were not
 * the subject. It is gone, and so is what it opened onto. The member the cursor
 * names wears the fill; every other member is the same two lines without it.
 *
 * The fill is a fill and not a border because the strip is already a surface:
 * the system's three levels are fill, then hairline, then nothing, and a box
 * drawn around a row inside a pane of glass would be a card in a card.
 *
 * The formula is drawn once, in the sans with its counts subscript — see
 * `Formula`. A corpus that carries its own `formula` column would otherwise
 * print it twice, in two spellings — the row's is counted off the document that
 * was built, the column's is whatever the exporter wrote — and two answers to
 * one question is worse than either.
 *
 * The identifier is a content hash and the next thing anybody does with one is
 * paste it, so every row carries a copy glyph in a column of its own. It is
 * held back until the row is pointed at or focused, and stays out on the member
 * that is showing, which is the panel's rule for an action that belongs to one
 * line. The column is reserved whether the glyph is showing or not: nothing on
 * the row may move because a pointer crossed it.
 */
const Member = memo(function Member({
  item,
  index,
  open,
  playing,
}: {
  item: SelectionRow;
  index: number;
  open: boolean;
  playing: boolean;
}) {
  const runtime = useRuntime();
  const row = useRef<HTMLLIElement>(null);
  const selected = useFrameSelected(index);
  const loading = useSelection((state) => state.loading === index);
  const failure = useSelection((state) => state.failed[index]);
  // What the row leads with, and what is left to go under it. A member handed
  // over in memory has no locator and no title, and then the formula is the
  // only thing there is to say: it leads, and the row is one line rather than
  // the same compound printed twice in two spellings.
  const lead = item.title || item.name;
  const identifier = item.title ? item.name : "";

  // `nearest`, so stepping the list scrolls it only when it has to. A row that
  // jumped to the middle on every step would move the whole list under a
  // pointer trying to click the next one. A closed list has nothing to keep in
  // view; scrolling its hidden pane on every playback tick only spends layout
  // work and can make unrelated floating controls react to an invisible move.
  useEffect(() => {
    if (selected && open) row.current?.scrollIntoView({ block: "nearest" });
  }, [selected, open]);

  return (
    <li
      ref={row}
      data-selected={selected}
      data-state={failure ? "error" : loading ? "loading" : selected ? "selected" : "default"}
      aria-busy={loading || undefined}
      className={`rounded-sm ${playing ? "" : "transition-colors duration-150"} ${
        selected ? "bg-ink/[0.05]" : "hover:bg-ink/[0.025]"
      }`}
    >
      {/* Named `row`, so the copy glyph can hold itself back until the pointer
          or the keyboard is on the line it belongs to. */}
      <div className="group/row flex items-start gap-1 pr-1.5 pl-2.5">
        <button
          type="button"
          aria-current={selected || undefined}
          onClick={() => openRow(index, runtime)}
          className="grid min-w-0 flex-1 gap-0.5 rounded-sm py-2 pr-1 text-left"
        >
          {/* Whole on the member that is showing, because a hash read to check
              it is the right one cannot be read to its last character
              anywhere else. */}
          {lead ? (
            <span
              className={`min-w-0 text-[13px] text-ink ${selected ? "break-all" : "truncate"}`}
            >
              {lead}
            </span>
          ) : null}
          {/* The identifier, when it is not already the line above. A set an
              agent hands over is keyed by a digest and read by a person who
              knows it as words, so both belong on the row: the words to
              recognise it, the key to paste. It is set in the mono face the
              rest of the product sets identifiers in, and it is the line the
              copy glyph belongs to either way. */}
          {identifier ? (
            <span
              className={`min-w-0 font-mono text-[11px] leading-4 text-ink-faint ${
                selected ? "break-all" : "truncate"
              }`}
            >
              {identifier}
            </span>
          ) : null}
          {/* The formula, or what is happening instead of it. A member the page
              was not handed has none until it arrives, so this slot carries the
              wait and then the answer rather than a second place for either —
              and it holds its 16px whether it has anything to say or not, so a
              set that is being fetched a member at a time does not shuffle the
              rows below each answer as it lands. */}
          <span
            className={`block min-h-4 min-w-0 truncate leading-4 ${
              lead ? "text-[11px]" : "text-[13px] leading-5"
            } ${failure ? "text-danger" : lead ? "text-ink-faint" : "text-ink"}`}
            aria-description={failure || undefined}
          >
            {failure ? "unavailable" : loading ? "opening…" : <Formula text={item.formula} />}
          </span>
        </button>
        {/* On the identifier's own line rather than centred on the block,
            because that line is what it copies: the button's 8px of padding and
            half a 19px line, less half a 24px box, is 6px down from the top of
            the row. It keeps its box while invisible, so nothing moves when it
            arrives, and a device with no pointer to hover with is simply given
            it.

            The row under the pointer or the keyboard, and no other — the
            selected row included. A glyph parked permanently on the selected
            row is a second mark on the one line that is already marked, and
            reading down a list of frames it is the thing that moves as the
            playhead does. Being selected is not being asked for. */}
        {item.name ? (
          <span
            aria-hidden={playing || undefined}
            inert={playing}
            className={`mt-1.5 shrink-0 ${
              playing
                ? "invisible"
                : "opacity-0 transition-opacity duration-150 group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100"
            }`}
          >
            <CopyButton
              text={() => item.name}
              title={`Copy ${item.name}`}
              done="Identifier copied"
              size={24}
            />
          </span>
        ) : null}
      </div>
    </li>
  );
});
