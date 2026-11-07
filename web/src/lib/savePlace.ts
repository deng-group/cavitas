import { onlyRuntime, type Runtime } from "../state/runtime";
import { askPython, requestId, BROWSE_TIMEOUT } from "./pythonChannel";

/**
 * Looking around the machine that will do the saving.
 *
 * The browser's own save dialog browses the browser's machine, and inside a
 * notebook frame it does not open at all. Neither is any use here: over a tunnel
 * the file is wanted where the interpreter is, which is the far end. So the
 * panel draws the dialog itself and asks Python what is on that filesystem —
 * this is the asking half. See `cavitas/studio/panel_browse.py` for the
 * answering half, and `panels/SavePanel.tsx` for the dialog itself.
 */

/** Where one save is going, once the dialog has been answered. */
export interface SavePlace {
  directory: string;
  name: string;
}

/** Bumped when a field's meaning changes; Python refuses a version it predates. */
export const PANEL_BROWSE_VERSION = 1;

/** One name in a directory. Only the two kinds the dialog draws differently. */
export interface Entry {
  name: string;
  kind: "dir" | "file";
}

/** A directory worth one click: the session's own, home, and the usual few. */
export interface Place {
  label: string;
  path: string;
}

/** One directory, as much of it as the dialog draws. */
export interface Listing {
  path: string;
  name: string;
  parent: string | null;
  entries: Entry[];
  truncated: boolean;
  writable: boolean;
  places: Place[];
  separator: string;
}

export interface BrowseResult {
  listing?: Listing;
  error?: string;
}

/** One question about that filesystem: look in here, or make one here. */
interface BrowseRequest {
  version: number;
  id: string;
  action: "list" | "folder";
  path: string;
  name?: string;
}

/** What is in one directory on the session's machine, or why it cannot be said. */
export async function listDirectory(path?: string, runtime: Runtime = onlyRuntime()): Promise<BrowseResult> {
  return ask({ ...asked(), action: "list", path: path ?? "" }, runtime);
}

/** Make one directory there, and answer with it opened. */
export async function makeFolder(path: string, name: string, runtime: Runtime = onlyRuntime()): Promise<BrowseResult> {
  return ask({ ...asked(), action: "folder", path, name }, runtime);
}

function asked(): { version: number; id: string } {
  return { version: PANEL_BROWSE_VERSION, id: requestId() };
}

async function ask(request: BrowseRequest, runtime: Runtime): Promise<BrowseResult> {
  return read(await askPython("browse", request, BROWSE_TIMEOUT, runtime));
}

/** One path with one name under it, in the separator that machine uses. */
export function join(path: string, name: string, separator: string): string {
  return path.endsWith(separator) ? `${path}${name}` : `${path}${separator}${name}`;
}

/**
 * A path shown as the steps it is made of, for a row of buttons back up it.
 *
 * The first step keeps whatever the path opened with — a leading slash, a drive
 * letter, a UNC share — because that part is not a name to be walked past but
 * the thing every later step hangs from.
 */
export function crumbs(path: string, separator: string): { label: string; path: string }[] {
  const parts = path.split(separator);
  const root = parts.shift() ?? "";
  const steps = [{ label: root || separator, path: root || separator }];
  for (const part of parts) {
    if (!part) continue;
    const previous = steps[steps.length - 1].path;
    steps.push({ label: part, path: join(previous, part, separator) });
  }
  return steps;
}

function read(answer: unknown): BrowseResult {
  const result = answer as (Listing & { ok?: boolean; error?: string }) | null;
  if (result?.ok && typeof result.path === "string") return { listing: result };
  return { error: result?.error || "that directory could not be read" };
}
