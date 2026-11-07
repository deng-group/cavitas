import { resourcePath, responseBytes } from "../library/source";
import { staticSource } from "../index";
import type { Source } from "../index";

export interface ExportStore {
  read(path: string, signal: AbortSignal): Promise<ArrayBuffer>;
  source(prefix: string): Source;
}

/** A file picker and inline data adapt bytes, never trajectory formats. */
export function localStore(read: ExportStore["read"], latency: "memory" | "disk"): ExportStore {
  return {
    read,
    source: (prefix) => ({
      info: () => ({ randomAccess: true, latency }),
      async read(key, signal) {
        signal.throwIfAborted();
        const bytes = await read(prefix + resourcePath(key), signal);
        const unpacked = await responseBytes(new Response(bytes));
        signal.throwIfAborted();
        return unpacked;
      },
    }),
  };
}

export function httpStore(): ExportStore {
  return {
    read: async (path, signal) => responseBytes(await fetch(`./${path}`, { signal })),
    source: (prefix) => staticSource(`./${prefix}`),
  };
}

export function pickedStore(files: FileList | File[]): ExportStore {
  const entries = new Map<string, File>();
  for (const file of files) {
    const relative = file.webkitRelativePath || file.name;
    entries.set(relative.slice(relative.indexOf("/") + 1), file);
  }
  return localStore(async (path, signal) => {
    signal.throwIfAborted();
    const file = entries.get(path);
    if (!file) throw new Error(`Missing ${path}; choose the export folder containing manifest.json.`);
    const bytes = await file.arrayBuffer();
    signal.throwIfAborted();
    return bytes;
  }, "disk");
}

export function inlineStore(resources: Record<string, string>): ExportStore {
  return localStore(async (path, signal) => {
    signal.throwIfAborted();
    const value = resources[path];
    if (value === undefined) throw new Error(`cavitas: inline export is missing ${path}`);
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at);
    return bytes.buffer;
  }, "memory");
}
