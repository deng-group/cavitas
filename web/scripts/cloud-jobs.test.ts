import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CloudService } from "../src/cloud/service";
import { commandRunner, shell, type Job, type RunnerConfig } from "../src/cloud/jobs";

let root: string;
let service: CloudService;

/**
 * A stand-in for `python -m cavitas.cavity`: it writes one line per structure to `--out DIR/cavities.jsonl`, waits
 * `SLEEP` seconds first, and fails when a structure's name holds "bad".
 */
const FAKE = `#!/bin/sh
out=""; files=""
while [ $# -gt 0 ]; do
  case "$1" in --out) out="$2"; shift 2;; --probe|--depth|--separation|--grid|--frames) shift 2;; -m) shift 2;; *) files="$files $1"; shift;; esac
done
sleep \${SLEEP:-0}
case "$files" in *bad*) exit 3;; esac
for f in $files; do echo "{\\"structure\\": \\"$f\\", \\"frame\\": 0, \\"table\\": []}" >> "$out/cavities.jsonl"; done
`;

function start(runner: string | undefined, extra: Record<string, unknown> = {}) {
  service = new CloudService({
    dir: join(root, "agent"), state: join(root, "state.json"), host: "login1",
    jobs: { root: join(root, "cloud"), config: { runner, python: join(root, "fake-python"), local: { concurrency: 1 }, ...extra } },
  });
  return service.start();
}

async function until(id: string, state: Job["state"]): Promise<Job> {
  for (let i = 0; i < 100; i++) {
    const job = ((await service.answer({ route: "job", method: "show", params: { id } })) as { job: Job }).job;
    if (job.state === state) return job;
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error(`job ${id} never became ${state}`);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cavitas-jobs-"));
  writeFileSync(join(root, "fake-python"), FAKE);
  chmodSync(join(root, "fake-python"), 0o755);
  writeFileSync(join(root, "a.cif"), "data_a\n");
  writeFileSync(join(root, "bad.cif"), "data_bad\n");
});

afterEach(() => {
  service?.stop();
  rmSync(root, { recursive: true, force: true });
});

const submit = (params: Record<string, unknown>) => service.answer({ route: "job", method: "submit", params }) as Promise<{ ok: boolean; job: Job; error?: string; fix?: string }>;

describe("the backend's job queue", () => {
  it("refuses to run anything until the user has chosen a runner, naming how to choose", async () => {
    await start(undefined);
    const answer = await submit({ paths: [join(root, "a.cif")], probe: 1.2 });
    expect(answer).toMatchObject({ ok: false, error: expect.stringContaining("no runner is chosen"), fix: expect.stringContaining("cloud.json") });
  });

  it("runs a cavity search through the chosen runner, and answers the same job again from its result", async () => {
    await start("local");
    const first = (await submit({ paths: [join(root, "a.cif")], probe: 1.2, by: "cloud astra" })).job;
    expect(first).toMatchObject({ runner: "local", by: "cloud astra", inputs: [{ hash: expect.stringMatching(/^[0-9a-f]{64}$/) }] });
    const done = await until(first.id, "done");
    expect((done as Job & { lines: unknown[] }).lines).toEqual([expect.objectContaining({ structure: join(root, "a.cif") })]);
    const again = (await submit({ paths: [join(root, "a.cif")], probe: 1.2 })).job;
    expect(again).toMatchObject({ state: "done", cached: true, key: first.key });
    const other = (await submit({ paths: [join(root, "a.cif")], probe: 1.5 })).job;
    expect(other.key).not.toBe(first.key);
  });

  it("runs the highest priority first, as many at once as the runner allows, and cancels", async () => {
    process.env.SLEEP = "0.4";
    try {
      await start("local");
      const low = (await submit({ paths: [join(root, "a.cif")], probe: 1, priority: 0 })).job;
      const second = (await submit({ paths: [join(root, "a.cif")], probe: 2, priority: 0 })).job;
      const high = (await submit({ paths: [join(root, "a.cif")], probe: 3, priority: 5 })).job;
      expect((await until(low.id, "running")).state).toBe("running");
      const cancelled = ((await service.answer({ route: "job", method: "cancel", params: { id: second.id } })) as { job: Job }).job;
      expect(cancelled.state).toBe("cancelled");
      await until(low.id, "done");
      expect((await until(high.id, "running")).state).toBe("running");
      await until(high.id, "done");
    } finally {
      delete process.env.SLEEP;
    }
  });

  it("tries a failed job again as often as asked, then says it failed and where to look", async () => {
    await start("local");
    const job = (await submit({ paths: [join(root, "bad.cif")], probe: 1, retries: 1 })).job;
    const failed = await until(job.id, "failed");
    expect(failed).toMatchObject({ attempts: 2, error: expect.stringContaining("ended with 3") });
  });

  it("puts a finished search on the tab it was asked for, for every linked peer", async () => {
    await start("local");
    const opened = (await service.answer({ route: "app", method: "tab.open", params: { path: join(root, "a.cif") } })) as { pane: string };
    const job = (await submit({ pane: opened.pane, probe: 1.2 })).job;
    await until(job.id, "done");
    expect(service.replica.get("main", `pane/${opened.pane}/cavities`)).toMatchObject({ job: job.id, key: job.key });
    expect(((await service.answer({ route: "sessions" })) as { jobs: Record<string, number> }).jobs).toMatchObject({ done: 1 });
  });

  it("refuses a runner that is not set up, and a structure that is not there", async () => {
    await start("local");
    expect(await submit({ paths: [join(root, "a.cif")], probe: 1, runner: "elsewhere" })).toMatchObject({ ok: false, error: expect.stringContaining("no runner elsewhere") });
    expect(await submit({ paths: [join(root, "none.cif")], probe: 1 })).toMatchObject({ ok: false, error: expect.stringContaining("has no file") });
  });

  it("hands each job to the user's own submit command as a script, and cancels it with theirs", async () => {
    const submitter = join(root, "my-submit");
    // `set -m` gives the job a process group of its own, which the canceller ends; macOS has no `setsid`.
    writeFileSync(submitter, `#!/bin/bash\nset -m\necho "$2" >> ${root}/submitted\nbash "$1" > /dev/null 2>&1 &\necho handle-$!\n`, { mode: 0o755 });
    const canceller = join(root, "my-cancel");
    writeFileSync(canceller, `#!/bin/sh\necho "$1" >> ${root}/cancelled\nkill -- -\${1#handle-}\n`, { mode: 0o755 });
    const config: RunnerConfig = { runner: "command", python: join(root, "fake-python"),
      command: { submit: [submitter, "{script}", "{dir}"], cancel: [canceller, "{id}"], concurrency: 2 } };
    service = new CloudService({ dir: join(root, "agent"), state: join(root, "state.json"), host: "login1",
      jobs: { root: join(root, "cloud"), config, runners: new Map([["command", commandRunner(config, 50)]]) } });
    await service.start();
    const done = (await submit({ paths: [join(root, "a.cif")], probe: 1.2 })).job;
    expect((await until(done.id, "done")).runner).toBe("command");
    expect(readFileSync(join(root, "submitted"), "utf8")).toContain(done.id);
    process.env.SLEEP = "5";
    try {
      const slow = (await submit({ paths: [join(root, "a.cif")], probe: 2 })).job;
      await until(slow.id, "running");
      await service.answer({ route: "job", method: "cancel", params: { id: slow.id } });
      await new Promise((settled) => setTimeout(settled, 200));
      expect(readFileSync(join(root, "cancelled"), "utf8")).toMatch(/^handle-\d+/);
    } finally {
      delete process.env.SLEEP;
    }
    expect(existsSync(join(root, "cloud", "jobs", done.id, "job.sh"))).toBe(true);
  });

  it("writes a remote command its environment can stand after nice", () => {
    expect(shell(["python", "-m", "cavitas.cavity", "a b.cif"], { PYTHONPATH: "/home/x/cavitas" }))
      .toBe("env PYTHONPATH='/home/x/cavitas' 'python' '-m' 'cavitas.cavity' 'a b.cif'");
    expect(shell(["python"], {})).toBe("'python'");
  });
});
