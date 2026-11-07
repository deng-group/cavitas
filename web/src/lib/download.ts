/** Where a saved file ended up, so the interface can say so plainly. */
export interface SaveResult {
  name: string;
  /** True when the operating system's own save dialog placed the file. */
  chosen: boolean;
}

interface FileKind {
  description: string;
  extension: string;
  mimeType: string;
}

/**
 * The browser's directory picker, where it exists.
 *
 * Chromium exposes it; Firefox and Safari do not, and neither does any browser
 * on an insecure origin or inside a cross-origin iframe — which is exactly where
 * this viewer usually runs, inside a notebook cell. The call is therefore probed
 * rather than assumed, and its absence is a normal outcome, not an error.
 */
type Picker = (options: Record<string, unknown>) => Promise<FileSystemFileHandle>;

function picker(): Picker | null {
  const call = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker;
  return typeof call === "function" ? call : null;
}

/** Whether this browser can offer the operating system's own save dialog. */
export function canChooseLocation(): boolean {
  return picker() !== null;
}

/**
 * Save a generated file, through the system dialog when the browser offers one.
 *
 * Someone editing over SSH in a remote VS Code window has no idea where a
 * silent download lands: it goes to the browser's download directory on
 * whichever machine is running the browser, under a name they never saw. Where
 * the browser can open the real save dialog, the file gets a name and a folder
 * they picked. Where it cannot — every notebook iframe, every Firefox — the
 * anchor download is still taken, and the caller is told the name it used so it
 * can say where to look.
 */
export async function save(
  name: string,
  contents: string | Blob,
  kind: FileKind,
): Promise<SaveResult | null> {
  const fileName = safeFileName(name, kind.extension);
  const blob =
    typeof contents === "string" ? new Blob([contents], { type: kind.mimeType }) : contents;

  const choose = picker();
  if (choose) {
    try {
      const handle = await choose({
        suggestedName: fileName,
        types: [{ description: kind.description, accept: { [kind.mimeType]: [`.${kind.extension}`] } }],
      });
      const stream = await handle.createWritable();
      await stream.write(blob);
      await stream.close();
      return { name: handle.name || fileName, chosen: true };
    } catch (error) {
      // A cancelled dialog is a decision, not a failure: nothing is saved and
      // nothing is reported. Anything else falls back to the plain download.
      if (error instanceof DOMException && error.name === "AbortError") return null;
    }
  }

  download(fileName, blob, kind.mimeType);
  return { name: fileName, chosen: false };
}

/** Hand a generated file to the browser's own download machinery. */
export function download(name: string, contents: string | Blob, mimeType: string): void {
  const blob = typeof contents === "string" ? new Blob([contents], { type: mimeType }) : contents;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = safeFileName(name);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Strip the characters Windows and POSIX disagree about, and force an extension. */
export function safeFileName(name: string, extension?: string): string {
  let cleaned = name.trim().replace(/[\\/:*?"<>|]+/g, "-") || "cavitas";
  if (extension && !cleaned.toLowerCase().endsWith(`.${extension}`)) cleaned += `.${extension}`;
  return cleaned;
}
