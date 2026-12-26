import { GripHorizontal, Plus, Search, X } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { useScene } from "../../state/store";
import { matchingContributed } from "../../feature/settings";
import { matchingSettings } from "../../settings/registry";
import { activeSet, WIDGETS_PER_SET } from "../../settings/widget-sets";
import { WidgetCapsule } from "./WidgetCapsule";
import { useWidgetSettings, type WidgetSetting } from "./widget-settings";
import { WidgetSetMenu } from "./WidgetSetMenu";

/** The gallery's width, and its margin from the scene's edges, in CSS pixels. */
const WIDTH = 320;
const EDGE = 12;

/**
 * The gallery the widgets are taken from while editing (`spec/panel/widgets.md`): a card that floats over the scene
 * and is moved by its grip, holding the set in use and its menu, a search of every setting, and the settings found,
 * grouped by where they live in the panel. A setting is dragged from its capsule onto a free cell, or added by its
 * button; one already on the scene says so.
 */
export function WidgetGallery({ shelf, placed, folded, onGrab, onAdd, onDone, onCancel }: {
  shelf: RefObject<HTMLDivElement | null>;
  placed: ReadonlySet<string>;
  folded: readonly string[];
  onGrab(key: string, event: ReactPointerEvent<HTMLElement>): void;
  onAdd(key: string): void;
  onDone(): void;
  onCancel(): void;
}) {
  const settings = useScene((state) => state.settings);
  const set = activeSet(settings.widgets);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const moving = useRef<{ dx: number; dy: number } | null>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => search.current?.focus({ preventScroll: true }), []);

  // Beside the grid on a wide scene; across the top half of a narrow one, so the foot where widgets go stays in view.
  const groundWidth = shelf.current?.parentElement?.getBoundingClientRect().width ?? Infinity;
  const narrow = groundWidth < WIDTH * 2;
  useEffect(() => {
    const card = shelf.current;
    const ground = card?.parentElement?.getBoundingClientRect();
    if (!card || !ground || at) return;
    setAt(ground.width < WIDTH * 2 ? { left: EDGE, top: EDGE } : { left: EDGE, top: Math.max(EDGE, (ground.height - card.offsetHeight) / 2) });
  }, [at, shelf]);

  const grip = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button, input")) return;
    const box = shelf.current?.getBoundingClientRect();
    if (!box) return;
    moving.current = { dx: event.clientX - box.left, dy: event.clientY - box.top };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const follow = (event: ReactPointerEvent<HTMLElement>) => {
    const card = shelf.current;
    const ground = card?.parentElement?.getBoundingClientRect();
    if (!moving.current || !card || !ground) return;
    setAt({
      left: Math.max(EDGE, Math.min(event.clientX - moving.current.dx - ground.left, ground.width - card.offsetWidth - EDGE)),
      top: Math.max(EDGE, Math.min(event.clientY - moving.current.dy - ground.top, ground.height - card.offsetHeight - EDGE)),
    });
  };

  // A setting whose own names hold the words comes before one found by its help text alone.
  const words = query.trim().toLocaleLowerCase();
  const named = ({ name, definition }: WidgetSetting) => `${name} ${definition.label}`.toLocaleLowerCase().includes(words);
  const known = useWidgetSettings();
  const found = [...matchingSettings(query), ...matchingContributed(known.contributed, query)].map(({ key }) => known.find(key)).filter((setting) => setting !== null)
    .sort((a, b) => (words ? Number(named(b)) - Number(named(a)) : 0));
  const groups = new Map<string, WidgetSetting[]>();
  for (const entry of found) groups.set(entry.definition.app, [...(groups.get(entry.definition.app) ?? []), entry]);
  const full = set.widgets.length >= WIDGETS_PER_SET;

  return (
    <div ref={shelf} role="dialog" aria-label="Widget gallery" className="widget-gallery" data-moving={moving.current ? "" : undefined}
      style={{
        left: at?.left ?? EDGE, top: at?.top ?? EDGE, visibility: at ? undefined : "hidden",
        width: narrow ? `calc(100% - ${EDGE * 2}px)` : `min(${WIDTH}px, calc(100% - ${EDGE * 2}px))`,
        maxHeight: narrow ? "52%" : undefined,
      }}>
      <div className="widget-gallery-head" onPointerDown={grip} onPointerMove={follow}
        onPointerUp={() => { moving.current = null; }} onPointerCancel={() => { moving.current = null; }}>
        <GripHorizontal size={14} strokeWidth={1.75} className="widget-gallery-grip" aria-hidden />
        <WidgetSetMenu />
        <button type="button" className="widget-cancel" onClick={onCancel}>Cancel</button>
        <button type="button" className="widget-done" onClick={onDone}>Done</button>
      </div>
      <label className="widget-search">
        <Search size={14} strokeWidth={1.75} aria-hidden />
        <input ref={search} type="search" aria-label="Find a setting to add" placeholder="Find a setting" value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Escape" && query) { event.stopPropagation(); event.preventDefault(); setQuery(""); } }} />
        {query && (
          <button type="button" className="icon-btn widget-search-clear" aria-label="Clear the search" onClick={() => setQuery("")}>
            <X size={12} strokeWidth={1.75} aria-hidden />
          </button>
        )}
      </label>
      <div className="widget-gallery-list">
        {!found.length && <p className="widget-gallery-none">No setting is called that.</p>}
        {[...groups].map(([app, entries]) => (
          <section key={app} aria-label={app}>
            <h3 className="widget-gallery-app">{app}</h3>
            <ul>
              {entries.map((entry) => {
                const on = placed.has(entry.key);
                const hidden = folded.includes(entry.key);
                return (
                  <li key={entry.key} className="widget-gallery-row" data-on={on || hidden || undefined}>
                    <span className="widget-gallery-pick" onPointerDown={(event) => onGrab(entry.key, event)}>
                      <WidgetCapsule setting={entry} inert />
                    </span>
                    <span className="widget-gallery-label">{words && entry.definition.label !== entry.name ? entry.definition.label : ""}</span>
                    {on || hidden ? (
                      <span className="widget-gallery-state">{hidden ? "Folded" : "On"}</span>
                    ) : (
                      <button type="button" className="icon-btn widget-gallery-add" disabled={full}
                        aria-label={full ? `${set.name} is full` : `Add ${entry.definition.ariaLabel} to the scene`}
                        onClick={() => onAdd(entry.key)}>
                        <Plus size={14} strokeWidth={1.75} aria-hidden />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
