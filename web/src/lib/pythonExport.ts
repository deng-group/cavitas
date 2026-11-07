import { onlyRuntime, type Runtime } from "../state/runtime";
import { useScene } from "../state/store";
import { exportRequest, type ExportKind, type ExportRequest } from "./exportRequest";
import { askPython, pythonChannel, KERNEL_TIMEOUT } from "./pythonChannel";
import type { SavePlace } from "./savePlace";

/**
 * Saving in the session that opened the panel, rather than in the browser.
 *
 * A download lands beside the browser. Over an SSH tunnel that is a laptop,
 * while the file is wanted on the machine holding the interpreter — and the
 * browser cannot write there, nor can it write a GLB at all: the model exporter
 * is in Python. So the panel does not write these files. It says what it drew,
 * what it wants written and which directory on that machine to write it in, and
 * Python writes it there and answers with the path.
 *
 * Where the file already exists as bytes — a capture the canvas made, a CIF this
 * page wrote — the request carries those bytes instead of a description, so the
 * same chosen directory serves every one of the panel's exports rather than the
 * two that only Python can build. See `lib/pythonChannel.ts` for how any of it
 * travels and `lib/savePlace.ts` for where the directory comes from.
 */

export type { ExportKind };

export interface PythonSaveResult {
  path?: string;
  error?: string;
}

export { pythonChannel };
export type { SavePlace };

/** Ask Python to write one file, and report where it landed or why it did not. */
export async function saveThroughPython(
  kind: ExportKind,
  format: string,
  place?: SavePlace,
  data?: string,
  runtime: Runtime = onlyRuntime(),
): Promise<PythonSaveResult> {
  const state = useScene.of(runtime).getState();
  const payload: ExportRequest = {
    ...exportRequest(kind, format, {
      document: state.document,
      settings: state.settings,
      overrides: state.cavityOverrides,
      poses: state.poses,
      fileName: place?.name ?? state.fileName,
    }, runtime),
    ...(place ? { directory: place.directory } : {}),
    ...(data ? { data } : {}),
  };
  return read(await askPython("export", payload, KERNEL_TIMEOUT, runtime));
}

/**
 * One blob as the text a JSON body and a Comm message can both carry.
 *
 * Chunked because `String.fromCharCode` is given the bytes as arguments, and a
 * few hundred thousand of them at once is how a large capture becomes a stack
 * overflow rather than a file.
 */
export async function encodeBlob(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary);
}

function read(answer: unknown): PythonSaveResult {
  const result = answer as { ok?: boolean; path?: string; error?: string } | null;
  if (result?.ok && typeof result.path === "string") return { path: result.path };
  return { error: result?.error || "the session could not write that file" };
}
