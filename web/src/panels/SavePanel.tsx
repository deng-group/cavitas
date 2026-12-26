import { portalHost, useRuntime } from "../state/runtime";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, ChevronRight, File, FolderClosed, FolderPlus, HardDrive, X } from "lucide-react";
import {
  crumbs,
  join,
  listDirectory,
  makeFolder,
  type Entry,
  type Listing,
  type SavePlace,
} from "../lib/savePlace";
import { Button } from "../ui/controls";
import { safeFileName } from "../lib/download";

/**
 * The save dialog the browser will not show, drawn here and browsing the far end.
 *
 * Chromium opens a real one; Firefox and Safari never have, and no browser opens
 * it inside a notebook frame or on an insecure origin — which is where this
 * viewer usually is. So a Save became a silent download, landing in a folder
 * nobody chose under a name nobody saw. Worse, that folder is beside the
 * *browser*: over an SSH tunnel the file lands on the laptop while the structure
 * is wanted on the cluster that computed it.
 *
 * This dialog browses the machine running Python instead, because that is the
 * machine the file is for and the one that will do the writing. It is the same
 * three questions any save dialog asks — which folder, what name, is something
 * there already — and it asks them of a filesystem across the tunnel.
 *
 * A folder opens on a single click. A double click is the desktop's convention
 * because a desktop icon is also a thing to drag, rename and select; nothing
 * here is any of those, so a second click would only be a way to be slower.
 * Files are listed even though none can be opened: they are what tells somebody
 * they are in the right directory, and what a name about to be written over
 * looks like.
 *
 * It is a window over the whole viewer rather than a sheet inside the panel: the
 * panel is 328 pixels wide, and a directory listing in a column that narrow is a
 * list of truncated names.
 */

/** Where the last save went, so the next one opens there rather than at home. */
let lastDirectory: string | null = null;

/** One save, from the first listing to the sentence saying where the file went. */
export function SavePanel({
  title,
  extension,
  fileName,
  onSave,
  onClose,
}: {
  title: string;
  extension: string;
  fileName: string;
  onSave(place: SavePlace): Promise<string | null>;
  onClose(): void;
}) {
  const runtime = useRuntime();
  const [listing, setListing] = useState<Listing | null>(null);
  const [reading, setReading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(() => safeFileName(fileName, extension));
  const [typedPath, setTypedPath] = useState("");
  const [naming, setNaming] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);

  /** Walk to one directory, or say why the panel is still where it was. */
  const open = async (path?: string) => {
    setReading(true);
    setError(null);
    const answer = await listDirectory(path, runtime);
    setReading(false);
    if (answer.listing) {
      setListing(answer.listing);
      setTypedPath(answer.listing.path);
      return;
    }
    setError(answer.error ?? null);
  };

  useEffect(() => {
    void open(lastDirectory ?? undefined);
    // Opening is what this dialog does on arrival, once, wherever it left off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // The name is what someone is here to type, so the caret starts in it, in
    // front of the extension rather than after it: the stem is the part worth
    // replacing and the suffix is not theirs to remove.
    const field = nameField.current;
    if (!field) return;
    field.focus();
    field.setSelectionRange(0, Math.max(0, field.value.length - extension.length - 1));
  }, [extension]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    // Captured, so the viewer's own Escape — which shuts the open cavities behind
    // this window — never hears the press that closed the dialog.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const separator = listing?.separator ?? "/";
  const finalName = safeFileName(name, extension);
  const clash = listing?.entries.some(
    (entry) => entry.kind === "file" && entry.name.toLowerCase() === finalName.toLowerCase(),
  );
  const ready = Boolean(listing) && name.trim().length > 0 && !saving && !reading;

  const save = async () => {
    if (!listing || !ready) return;
    setSaving(true);
    setError(null);
    const failure = await onSave({ directory: listing.path, name: finalName });
    setSaving(false);
    if (failure) {
      setError(failure);
      return;
    }
    lastDirectory = listing.path;
    onClose();
  };

  /** Take the typed path, if it is somewhere other than where the dialog is. */
  const walk = () => {
    const wanted = typedPath.trim();
    if (!wanted || wanted === listing?.path) return;
    void open(wanted);
  };

  const addFolder = async () => {
    if (!listing || naming === null) return;
    const wanted = naming.trim();
    if (!wanted) {
      setNaming(null);
      return;
    }
    setReading(true);
    const answer = await makeFolder(listing.path, wanted, runtime);
    setReading(false);
    setNaming(null);
    if (answer.listing) {
      setListing(answer.listing);
      setTypedPath(answer.listing.path);
      return;
    }
    setError(answer.error ?? null);
  };

  return createPortal(
    <div
      className="save-scrim"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="save-dialog glass animate-tab-in"
      >
        <header className="flex items-center justify-between gap-3 border-b border-line-soft px-3.5 py-2.5">
          <h2 className="truncate text-[13px] font-medium text-ink">{title}</h2>
          <button
            type="button"
            aria-label="Close without saving"
            onClick={onClose}
            className="icon-btn h-7 w-7"
          >
            <X size={14} strokeWidth={2} aria-hidden />
          </button>
        </header>

        <div className="flex items-center gap-1.5 px-3.5 pt-2.5">
          <button
            type="button"
            aria-label="Up one folder"
            disabled={!listing?.parent}
            onClick={() => listing?.parent && void open(listing.parent)}
            className="icon-btn h-7 w-7"
          >
            <ArrowUp size={14} strokeWidth={2} aria-hidden />
          </button>
          {/* Every step of the path, each one a way back up to it. */}
          <div className="save-crumbs flex min-w-0 flex-1 items-center gap-1 overflow-x-auto whitespace-nowrap">
            {crumbs(listing?.path ?? "", separator).map((step, index) => (
              <span key={step.path} className="flex shrink-0 items-center gap-1">
                {index > 0 && (
                  <ChevronRight size={11} strokeWidth={2} aria-hidden className="text-ink-faint" />
                )}
                <button
                  type="button"
                  onClick={() => void open(step.path)}
                  className="save-crumb rounded-full px-1.5 py-0.5 font-mono text-[11px] text-ink-muted hover:bg-whisper hover:text-ink"
                >
                  {step.label}
                </button>
              </span>
            ))}
          </div>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-[8.5rem_1fr] gap-2 px-3.5 py-2.5">
          <nav aria-label="Places" className="scroll-stable min-h-0 pr-0.5">
            <ul className="grid gap-0.5">
              {(listing?.places ?? []).map((place) => (
                <li key={place.path}>
                  <button
                    type="button"
                    aria-description={place.path}
                    onClick={() => void open(place.path)}
                    data-current={place.path === listing?.path}
                    className="save-place"
                  >
                    <HardDrive size={12} strokeWidth={1.75} aria-hidden className="shrink-0" />
                    <span className="truncate">{place.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>

          {/* A fixed height rather than a fitted one: a dialog that shrank
              around an empty folder and grew around a full one would move its
              own Save button while somebody was walking a tree with it. */}
          <div className="scroll-stable h-[13rem] rounded-md border border-line-soft bg-surface/50">
            {reading && !listing ? (
              <p className="px-3 py-2 text-[11px] text-ink-faint">Reading that directory…</p>
            ) : (
              <ul className="grid gap-px p-1">
                {naming !== null && (
                  <li className="px-1 py-1">
                    <label><input
                      autoFocus
                      value={naming}
                      spellCheck={false}
                      aria-label="Name for the new folder"
                      placeholder="New folder"
                      onChange={(event) => setNaming(event.target.value)}
                      onBlur={() => void addFolder()}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void addFolder();
                        if (event.key === "Escape") setNaming(null);
                      }}
                      className="field-input"
                    /></label>
                  </li>
                )}
                {(listing?.entries ?? []).map((entry) => (
                  <li key={`${entry.kind}:${entry.name}`}>
                    <EntryRow
                      entry={entry}
                      onOpen={() =>
                        entry.kind === "dir"
                          ? void open(join(listing?.path ?? "", entry.name, separator))
                          : setName(entry.name)
                      }
                    />
                  </li>
                ))}
                {listing && listing.entries.length === 0 && naming === null && (
                  <li className="px-2 py-1.5 text-[11px] text-ink-faint">This folder is empty.</li>
                )}
              </ul>
            )}
            {listing?.truncated && (
              <p className="px-2 py-1.5 text-[11px] text-ink-faint">
                Only the first names are listed. Type the path to reach the rest.
              </p>
            )}
          </div>
        </div>

        <div className="grid gap-2 border-t border-line-soft px-3.5 py-2.5">
          <label className="grid grid-cols-[4.5rem_1fr] items-center gap-2">
            <span className="text-[11px] text-ink-muted">File name</span>
            <input
              ref={nameField}
              type="text"
              value={name}
              spellCheck={false}
              aria-label="File name"
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => event.key === "Enter" && void save()}
              className="field-input"
            />
          </label>
          {/* Typing a path is the second way of getting to a folder, and the
              only way to one nobody wants to walk to — a scratch mount ten
              levels down, pasted in. It is applied where it is typed, so the
              listing above always shows the folder the name will be written in. */}
          <label className="grid grid-cols-[4.5rem_1fr] items-center gap-2">
            <span className="text-[11px] text-ink-muted">Folder</span>
            <input
              type="text"
              value={typedPath}
              spellCheck={false}
              aria-label="Folder to save in"
              placeholder="Type a path"
              onChange={(event) => setTypedPath(event.target.value)}
              onBlur={() => walk()}
              onKeyDown={(event) => {
                if (event.key === "Enter") walk();
                if (event.key === "Escape" && listing) setTypedPath(listing.path);
              }}
              className="field-input"
            />
          </label>
          <div className="flex min-h-[1.25rem] items-start gap-1.5">
            {error ? (
              <p className="text-[11px] leading-snug text-danger">{error}</p>
            ) : clash ? (
              <p className="text-[11px] leading-snug text-ink-muted">
                <span className="font-mono text-ink">{finalName}</span> is in that folder already
                and will be written over.
              </p>
            ) : listing && !listing.writable ? (
              <p className="text-[11px] leading-snug text-ink-muted">
                That folder cannot be written to by this session.
              </p>
            ) : null}
          </div>
        </div>

        <footer className="flex items-center justify-between gap-2 border-t border-line-soft px-3.5 py-2.5">
          <Button
            variant="quiet"
            onClick={() => setNaming("")}
            disabled={!listing || naming !== null}
            title="Make a folder here"
          >
            <FolderPlus size={13} strokeWidth={2} aria-hidden />
            New folder
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="solid" disabled={!ready} onClick={() => void save()}>
              {saving ? "Saving" : "Save"}
            </Button>
          </div>
        </footer>
      </div>
    </div>,
    portalHost(runtime),
  );
}

/** One name in the listing: a folder to walk into, or a file to write over. */
function EntryRow({ entry, onOpen }: { entry: Entry; onOpen(): void }) {
  const folder = entry.kind === "dir";
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={folder ? `Open ${entry.name}` : `Use the name ${entry.name}`}
      className={`save-entry flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-[11px] transition-colors duration-100 hover:bg-whisper ${
        folder ? "text-ink" : "text-ink-faint"
      }`}
    >
      {folder ? (
        <FolderClosed size={12} strokeWidth={1.75} aria-hidden className="shrink-0" />
      ) : (
        <File size={12} strokeWidth={1.75} aria-hidden className="shrink-0" />
      )}
      <span className="truncate font-mono">{entry.name}</span>
    </button>
  );
}

/**
 * The name as it will be written, with the one extension the format has.
 *
 * A save dialog that lets the extension be typed away produces a GLB called
 * `scene`, which nothing opens by double-clicking it. The suffix is kept rather
 * than offered, by the same function every download here already passes its name
 * through, so a file saved on the far machine is named exactly as one saved on
 * this one.
 */
