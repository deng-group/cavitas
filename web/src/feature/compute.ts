/** A feature's work beside the page: the command goes to whoever hosts the viewer, and its answer comes back while it is still about the coordinates on screen. */
import { changesOf } from "./changes";
import { pythonCompute } from "./python-host";
import { onRunChanged, runOf, runSnapshot } from "./run";
import { pythonChannel } from "../lib/pythonChannel";
import { bootValue, type Runtime } from "../state/runtime";
import type { ComputeHost, ComputeOptions, ComputeResult } from "./types";

type ProvidedHost = (request: Parameters<ComputeHost>[0], runtime: Runtime) => ReturnType<ComputeHost>;

let provided: ProvidedHost | null = null;

/** Who would answer a command: a host that reads the run itself, the Python session the page came from, or nobody. */
export const canCompute = (runtime: Runtime): "host" | "session" | null =>
  bootValue<ComputeHost>(runtime, "__CAVITAS_COMPUTE__") ?? provided ? "host" : pythonChannel() ? "session" : null;

/** Answer every viewer's commands that has no host of its own: a page of several, such as the Workspace, provides one. */
export function provideCompute(host: ProvidedHost | null): void {
  provided = host;
}

export async function compute(runtime: Runtime, feature: { id: string; name: string }, command: string, parameters: object,
  { first = 0, last, progress, signal, held }: ComputeOptions, removed: AbortSignal): Promise<ComputeResult> {
  const own = bootValue<ComputeHost>(runtime, "__CAVITAS_COMPUTE__");
  const other = provided ?? (pythonChannel() ? pythonCompute : null);
  const host: ComputeHost | null = own ?? (other && ((request) => other(request, runtime)));
  if (!host) throw new Error(`cavitas: ${feature.name} asked for "${command}", and this viewer has no Python to run it`);
  const run = runOf(runtime);
  const end = last ?? run.frames - 1;
  if (!Number.isInteger(first) || !Number.isInteger(end) || first < 0 || end < first || end >= run.frames) {
    throw new RangeError(`cavitas: frames ${first} to ${end} are not in this run (0 to ${run.frames - 1})`);
  }
  const work = new AbortController(), cancelled = work.signal;
  const stops = held ? [] : [onRunChanged(runtime, () => work.abort(new DOMException(`the run changed while "${command}" was working`, "AbortError")))];
  for (const from of [removed, signal]) {
    if (!from) continue;
    const pass = () => work.abort(from.reason);
    if (from.aborted) pass();
    from.addEventListener("abort", pass, { once: true });
    stops.push(() => from.removeEventListener("abort", pass));
  }
  try {
    cancelled.throwIfAborted();
    const answer = host({
      feature: feature.id, command, parameters, first, last: end, run, snapshot: held?.snapshot ?? runSnapshot(runtime), signal: cancelled,
      held: held !== undefined, asRead: held?.asRead ?? false,
      changes: async () => held
        ? { ...held.changes, moved: held.changes.moved.filter(({ frame }) => frame >= first && frame <= end) }
        : changesOf(runtime, first, end, cancelled),
      progress: (done, total) => { if (!cancelled.aborted) progress?.(done, total); },
    });
    const { values = {}, arrays = {}, layers = {} } = await unlessAborted(answer, cancelled);
    return { values, arrays, layers };
  } finally {
    for (const stop of stops) stop();
  }
}

/** `answer`, or the signal's reason as soon as it is aborted, whatever the host goes on to say. */
function unlessAborted<T>(answer: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    answer.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
