import { captureProbe } from "./probe";

/** CPU attribution for a command's forced draws, with no persistent GL hooks. */
export function measureFrames(gl: WebGL2RenderingContext) {
  const capture = captureProbe(), probe = capture.value;
  const frames: { phases: Record<string, number>; work: Record<string, number> }[] = [];
  let uploadMs = 0, uploadCalls = 0, suppliedBytes = 0;
  type Call = (...args: unknown[]) => unknown;
  const context = gl as unknown as Record<string, Call>;
  const originals = new Map<string, Call>();
  for (const name of ["texImage2D", "texSubImage2D", "bufferData", "bufferSubData"]) {
    const original = context[name]; originals.set(name, original);
    context[name] = (...args) => {
      const start = performance.now();
      try { return original.apply(gl, args); }
      finally {
        uploadMs += performance.now() - start; uploadCalls++;
        // Bytes of supplied views, not a claim about bytes copied by a driver.
        for (const arg of args) if (ArrayBuffer.isView(arg)) suppliedBytes += arg.byteLength;
      }
    };
  }
  const summarize = (which: "phases" | "work") => {
    const keys = [...new Set(frames.flatMap(frame => Object.keys(frame[which])))];
    return Object.fromEntries(keys.map(key => {
      const values = frames.map(frame => frame[which][key] ?? 0).sort((a, b) => a - b);
      const q = (share: number) => values[Math.min(values.length - 1, Math.floor(values.length * share))] ?? 0;
      return [key, { p50: q(.5), p95: q(.95), max: q(1), mean: values.reduce((a,b)=>a+b,0) / Math.max(1,values.length) }];
    }));
  };
  return {
    before() {
      probe.phases.length = 0; probe.trace.length = 0; probe.planChecks.length = 0; probe.plans.length = 0;
      probe.work = {}; uploadMs = 0; uploadCalls = 0; suppliedBytes = 0;
    },
    after() {
      const phases: Record<string, number> = {};
      for (const entry of probe.phases) for (const [key, value] of Object.entries(entry)) {
        if (key !== "t") phases[key] = (phases[key] ?? 0) + value;
      }
      phases.uploadCalls = uploadMs;
      frames.push({ phases, work: { ...probe.work, uploadCalls, suppliedBytes,
        plans: probe.plans.length, heldPlans: probe.planChecks.filter(Boolean).length } });
    },
    report: () => ({ phases_ms: summarize("phases"), work: summarize("work") }),
    stop() {
      for (const [name, original] of originals) context[name] = original;
      capture.stop();
    },
  };
}
