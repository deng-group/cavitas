/** The compiled readers (`rust/cavitas-wasm`) as one function; it lets go of the file when nothing holds it. */
export type Reader = (request: Request) => ArrayBuffer;

/** A file's bytes, and its name, which says its format. */
export interface NamedBytes { bytes: ArrayBuffer | Uint8Array; name: string }

export type Request =
  | { ask: "open"; file: NamedBytes; topology?: NamedBytes }
  | { ask: "resource"; path: string }
  | { ask: "frame"; frame: number; damping: number };

interface Exports {
  memory: WebAssembly.Memory;
  allocate(length: number): number;
  open_file(...pointersAndLengths: number[]): number;
  read_resource(path: number, length: number): number;
  read_frame(frame: number, damping: number): number;
  answer_at(): number;
  answer_length(): number;
}

export async function loadReader(url: string): Promise<Reader> {
  const instance = await WebAssembly.instantiate(await compiled(url));
  const wasm = instance.exports as unknown as Exports;
  /** `bytes` copied into the module's memory, as the pointer and length its calls take. */
  const give = (bytes: ArrayBuffer | Uint8Array): [number, number] => {
    const at = wasm.allocate(bytes.byteLength) >>> 0;
    new Uint8Array(wasm.memory.buffer).set(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), at);
    return [at, bytes.byteLength];
  };
  const text = (value: string) => give(new TextEncoder().encode(value));
  const none: NamedBytes = { bytes: new Uint8Array(), name: "" };
  const call = (request: Request): number => {
    if (request.ask === "resource") return wasm.read_resource(...text(request.path));
    if (request.ask === "frame") return wasm.read_frame(request.frame, request.damping);
    const { file, topology = none } = request;
    return wasm.open_file(...give(file.bytes), ...text(file.name), ...give(topology.bytes), ...text(topology.name));
  };
  const answer = () => {
    const at = wasm.answer_at() >>> 0;
    return wasm.memory.buffer.slice(at, at + wasm.answer_length()) as ArrayBuffer;
  };
  return (request) => {
    let done: number;
    try {
      done = call(request);
    } catch (fault) {
      throw new Error(`cavitas: the reader stopped (${new TextDecoder().decode(answer()) || (fault as Error).message}); open the file again.`);
    }
    if (!done) throw new Error(new TextDecoder().decode(answer()));
    return answer();
  };
}

/** Node has no fetch for files, and reads the module from beside this one. */
async function compiled(url: string): Promise<WebAssembly.Module> {
  const node = (globalThis as { process?: { getBuiltinModule?(name: string): any } }).process;
  if (url.startsWith("file:") && node?.getBuiltinModule) return WebAssembly.compile(await node.getBuiltinModule("node:fs/promises").readFile(new URL(url)));
  const response = await fetch(url);
  if (!response.ok) throw new Error(`cavitas: ${url} returned HTTP ${response.status}; serve cavitas.wasm beside the package's other files.`);
  return WebAssembly.compile(await response.arrayBuffer());
}
