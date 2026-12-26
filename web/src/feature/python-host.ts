/** A feature's Python in the process that drew this page: a notebook's kernel, or whoever serves it (`cavitas/studio/feature_requests.py`). */
import { commFetcher } from "../lib/comm-fetch";
import { askPython, KERNEL_TIMEOUT, pythonChannel, requestId, sessionUrl } from "../lib/pythonChannel";
import { fetchPiece } from "../state/piece-fetch";
import type { Runtime } from "../state/runtime";
import { readNpy, withArrays } from "./answer";
import type { ComputeArray, ComputeRequest, ComputeResult } from "./types";

interface Told {
  work?: string;
  error?: string;
  seen?: number;
  progress?: [number, number] | null;
  end?: { error?: string; token: string; values: ComputeResult["values"]; layers: unknown; arrays: Numbers; layerArrays: Numbers } | null;
}
type Numbers = Record<string, number>;

/** The longest a timer waits. A kernel answers once the cell it is running ends, however long that takes. */
const NEVER = 2 ** 31 - 1;

export async function pythonCompute(request: ComputeRequest, runtime: Runtime): Promise<ComputeResult> {
  const { feature, command, parameters, first, last, run, snapshot, signal } = request;
  const work = requestId();
  const ask = (op: string, more: object = {}, timeout = KERNEL_TIMEOUT) =>
    askPython("compute", { id: requestId(), compute: { op, work, ...more } } as { id: string }, timeout, runtime) as Promise<Told>;
  const { moved } = await request.changes();
  signal.throwIfAborted();
  const cancel = () => void ask("cancel");
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const started = await ask("run", { feature, command, parameters, first, last, run: run.id, snapshot, moved }, NEVER);
    if (started.error) throw new Error(started.error);
    for (let seen = 0; ;) {
      signal.throwIfAborted();
      const told = await ask("wait", { seen });
      if (!told.work) {
        // A question the kernel has not reached yet is asked again; a server that did not answer is gone.
        if (pythonChannel() === "widget") continue;
        throw new Error(told.error ?? "the session did not answer");
      }
      seen = told.seen ?? seen;
      if (told.progress) request.progress(...told.progress);
      if (!told.end) continue;
      if (told.end.error) throw new Error(told.end.error);
      const { token, values, layers, arrays, layerArrays } = told.end;
      const [named, within] = [await read(token, arrays, signal), await read(token, layerArrays, signal)];
      return { values, arrays: named, layers: withArrays(layers, within) };
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    void ask("release");
  }
}

/** The arrays of an answer, over the comm in a notebook and from the served route elsewhere, as a run's frames come. */
async function read(token: string, numbers: Numbers, signal: AbortSignal): Promise<Record<string, ComputeArray>> {
  const served = async (path: string) => {
    const answer = await fetchPiece(`${sessionUrl("frames")}/${token}/${path}`, signal).catch(() => null);
    return answer?.ok ? answer.bytes : null;
  };
  const fetched = commFetcher({ token }, served) ?? served;
  const arrays = await Promise.all(Object.entries(numbers).map(async ([name, number]) => {
    const bytes = await fetched(`compute/${number}/0`, signal);
    signal.throwIfAborted();
    if (!bytes) throw new Error(`cavitas: the array "${name}" did not arrive`);
    return [name, readNpy(new Uint8Array(bytes))] as const;
  }));
  return Object.fromEntries(arrays);
}
