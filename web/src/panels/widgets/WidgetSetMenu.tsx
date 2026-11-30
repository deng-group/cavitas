import { Check, ChevronDown, Copy, Download, FilePlus2, Pencil, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useScene } from "../../state/store";
import {
  activeSet, chooseSet, deleteSet, duplicateSet, exportedSet, importedSet, newSet, renameSet, WIDGET_SETS, type Widgets,
} from "../../settings/widget-sets";

/**
 * The set in use and what can be done with sets (`spec/panel/widgets.md`): its name opens a menu of every set, to use
 * another, and of New, Rename, Duplicate, Export, Import and Delete. Rename turns the name into a field in place;
 * Delete asks once more in the same place, naming the set.
 */
export function WidgetSetMenu() {
  const widgets = useScene((state) => state.settings.widgets);
  const patch = useScene((state) => state.patch);
  const set = activeSet(widgets);
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const write = (next: Widgets) => patch({ widgets: next });

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.composedPath()[0] as Node)) { setOpen(false); setDeleting(false); }
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      setDeleting(false);
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);

  const exportSet = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([exportedSet(set)], { type: "application/json" }));
    link.download = `${set.name.replace(/[^\w .-]+/g, "_")}.cavitas-widgets.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    setOpen(false);
  };

  const importSet = async (picked: File | undefined) => {
    if (!picked) return;
    const result = importedSet(widgets, await picked.text());
    if ("refused" in result) setRefused(result.refused);
    else { write(result.widgets); setRefused(null); setOpen(false); }
  };

  if (renaming) {
    return (
      <input className="widget-set-rename" aria-label={`Rename ${set.name}`} defaultValue={set.name} autoFocus maxLength={40}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={(event) => { write(renameSet(widgets, set.id, event.currentTarget.value)); setRenaming(false); }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") { event.stopPropagation(); event.preventDefault(); setRenaming(false); }
        }} />
    );
  }

  const item = "widget-set-item";
  return (
    <div ref={root} className="widget-set-menu">
      <button type="button" className="widget-set-name" aria-haspopup="menu" aria-expanded={open} aria-label={`Widget set: ${set.name}`}
        onClick={() => { setOpen(!open); setDeleting(false); setRefused(null); }}>
        <span>{set.name}</span>
        <ChevronDown size={13} strokeWidth={1.75} aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label="Widget sets" className="widget-set-popover"
          ref={(menu) => { if (menu && !menu.contains(document.activeElement)) menu.querySelector<HTMLElement>("[role^=menuitem]")?.focus(); }}
          onKeyDown={(event) => {
            const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[role^=menuitem]:not(:disabled)")];
            const at = items.indexOf(document.activeElement as HTMLButtonElement);
            const step = { ArrowDown: 1, ArrowUp: -1, Home: -at, End: items.length - 1 - at }[event.key];
            if (step === undefined) return;
            event.preventDefault();
            items[(at + step + items.length) % items.length]?.focus();
          }}>
          {widgets.sets.map((entry) => (
            <button key={entry.id} type="button" role="menuitemradio" aria-checked={entry.id === set.id} className={item}
              onClick={() => { write(chooseSet(widgets, entry.id)); setOpen(false); }}>
              <Check size={13} strokeWidth={2} aria-hidden style={{ opacity: entry.id === set.id ? 1 : 0 }} />
              <span className="truncate">{entry.name}</span>
              <span className="widget-set-count">{entry.widgets.length}</span>
            </button>
          ))}
          <hr />
          <button type="button" role="menuitem" className={item} disabled={widgets.sets.length >= WIDGET_SETS}
            onClick={() => { write(newSet(widgets)); setOpen(false); setRenaming(true); }}>
            <FilePlus2 size={13} strokeWidth={1.75} aria-hidden />New set
          </button>
          <button type="button" role="menuitem" className={item} onClick={() => { setOpen(false); setRenaming(true); }}>
            <Pencil size={13} strokeWidth={1.75} aria-hidden />Rename
          </button>
          <button type="button" role="menuitem" className={item} disabled={widgets.sets.length >= WIDGET_SETS}
            onClick={() => { write(duplicateSet(widgets, set.id)); setOpen(false); }}>
            <Copy size={13} strokeWidth={1.75} aria-hidden />Duplicate
          </button>
          <button type="button" role="menuitem" className={item} onClick={exportSet}>
            <Download size={13} strokeWidth={1.75} aria-hidden />Export
          </button>
          <button type="button" role="menuitem" className={item} onClick={() => file.current?.click()}>
            <Upload size={13} strokeWidth={1.75} aria-hidden />Import
          </button>
          <input ref={file} type="file" accept=".json,application/json" hidden aria-hidden
            onChange={(event) => { void importSet(event.target.files?.[0]); event.target.value = ""; }} />
          <button type="button" role="menuitem" className={`${item} widget-set-delete`} data-confirm={deleting || undefined}
            data-agent-confirm={`Deletes the widget set ${set.name}`}
            onClick={() => {
              if (!deleting) { setDeleting(true); return; }
              write(deleteSet(widgets, set.id));
              setDeleting(false);
              setOpen(false);
            }}>
            <Trash2 size={13} strokeWidth={1.75} aria-hidden />{deleting ? `Delete ${set.name} for good` : widgets.sets.length === 1 ? "Empty this set" : "Delete"}
          </button>
          {refused && <p role="alert" className="widget-set-refused">{refused}</p>}
        </div>
      )}
    </div>
  );
}
