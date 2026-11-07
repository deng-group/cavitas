/**
 * The backend's job queue (`spec/desktop/cloud-link.md`, "The backend and its queue").
 *
 * The backend keeps the queue — each job's state, priority, progress, retries, cancel and result — and hands a job to
 * the runner the user chose. The work is the cavity component's own command (`python -m cavitas.cavity`), so a
 * runner only has to run a command somewhere and say when it ended: on this machine (small work), on a node over SSH,
 * through PBS, or through a submit command of the user's own (`command`), which is handed each job as a script. A job is known by what it was given (its inputs' hashes, its parameters, the cavitas version), and a
 * job asked for again is answered from the result already made.
 */
import { spawn, execFile, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Refusal } from "../link/ops";

export type JobState = "queued" | "running" | "done" | "failed" | "cancelled";

/** A cavity search's parameters, as `python -m cavitas.cavity` takes them. */
export interface CavityParams {
  probe: number;
  depth?: number;
  separation?: number;
  grid?: number;
  frames?: string;
}

export interface Job {
  id: string;
  kind: "cavity";
  inputs: { path: string; hash: string }[];
  params: CavityParams;
  version: string;
  /** What the job was given, hashed: equal keys are the same work. */
  key: string;
  state: JobState;
  priority: number;
  runner: string;
  by: string;
  submitted: string;
  started?: string;
  ended?: string;
  attempts: number;
  retries: number;
  /** Where the result is: a folder holding `cavities.jsonl`. */
  result?: string;
  /** Taken from a result made before for the same key. */
  cached?: boolean;
  error?: string;
  /** The Workspace tab the result goes to, if the job was asked for one. */
  tab?: { ws: string; pane: string };
}

/** How the user set up the runners, read from `~/.config/cavitas/cloud.json` (`runner` and one block per runner). */
export interface RunnerConfig {
  runner?: string;
  python?: string;
  /** A cavitas checkout put first on the job's PYTHONPATH. */
  pythonpath?: string;
  local?: { concurrency?: number };
  ssh?: { host: string; concurrency?: number; python?: string };
  pbs?: { queue?: string; select?: string; walltime?: string; concurrency?: number; python?: string };
  /**
   * The user's own submission: `submit` runs with `{script}` (the job's script) and `{dir}` (its folder) put in; what
   * it prints is the job's handle, given to `cancel` as `{id}`. The script writes the job's exit code to `exit-code`.
   */
  command?: { submit: string[]; cancel?: string[]; concurrency?: number; python?: string };
}

/** A job handed to a runner: `wait` settles with the exit code; `cancel` stops it. */
export interface Running {
  wait: Promise<number>;
  cancel(): void;
}

export interface Runner {
  readonly name: string;
  readonly concurrency: number;
  run(command: string[], env: Record<string, string>, dir: string): Running;
}

const quote = (part: string) => `'${part.replaceAll("'", `'\\''`)}'`;
/** A command line for a shell, its environment set through `env` so it can stand after `nice` or any other prefix. */
export const shell = (command: string[], env: Record<string, string>) => {
  const names = Object.entries(env).map(([name, value]) => `${name}=${quote(value)}`);
  return [...(names.length ? ["env", ...names] : []), ...command.map(quote)].join(" ");
};

function child(process: ChildProcess, log: string): Running {
  const wait = new Promise<number>((done) => {
    process.on("exit", (code) => done(code ?? 1));
    process.on("error", (failure) => {
      writeFileSync(join(log, "runner-error.txt"), String(failure));
      done(127);
    });
  });
  return { wait, cancel: () => process.kill("SIGTERM") };
}

/** On this machine: for small work only, since the backend runs on a shared login node. */
export function localRunner(config: RunnerConfig): Runner {
  return {
    name: "local",
    concurrency: config.local?.concurrency ?? 1,
    run(command, env, dir) {
      return child(spawn(command[0], command.slice(1), { cwd: dir, env: { ...process.env, ...env }, stdio: ["ignore", "ignore", "ignore"] }), dir);
    },
  };
}

/** On a node reached by `ssh HOST`: the account's home is shared, so the job's folder is too. */
export function sshRunner(config: RunnerConfig): Runner {
  const ssh = config.ssh!;
  return {
    name: "ssh",
    concurrency: ssh.concurrency ?? 2,
    run(command, env, dir) {
      const line = `cd ${quote(dir)} && nice -n 10 ${shell(command, env)} > ${quote(join(dir, "out.txt"))} 2>&1`;
      return child(spawn("ssh", ["-o", "BatchMode=yes", ssh.host, line], { stdio: ["ignore", "ignore", "ignore"] }), dir);
    },
  };
}

/** Through PBS: one `qsub` a job, its end read from the exit code the script writes. */
export function pbsRunner(config: RunnerConfig): Runner {
  const pbs = config.pbs ?? {};
  return {
    name: "pbs",
    concurrency: pbs.concurrency ?? 8,
    run(command, env, dir) {
      const script = join(dir, "job.pbs");
      writeFileSync(script, [
        "#!/bin/bash",
        "#PBS -N cavitas-job",
        ...(pbs.queue ? [`#PBS -q ${pbs.queue}`] : []),
        ...(pbs.select ? [`#PBS -l select=${pbs.select}`] : []),
        ...(pbs.walltime ? [`#PBS -l walltime=${pbs.walltime}`] : []),
        `#PBS -o ${dir}/pbs.out`,
        `#PBS -e ${dir}/pbs.err`,
        `cd ${quote(dir)}`,
        `${shell(command, env)} > out.txt 2>&1`,
        `echo $? > exit-code`,
        "",
      ].join("\n"));
      let id = "";
      let stopped = false;
      const wait = new Promise<number>((done) => {
        execFile("qsub", [script], (failure, stdout) => {
          if (failure) {
            writeFileSync(join(dir, "runner-error.txt"), String(failure));
            done(127);
            return;
          }
          id = stdout.trim();
          const poll = setInterval(() => {
            const code = join(dir, "exit-code");
            if (existsSync(code)) {
              clearInterval(poll);
              done(Number(readFileSync(code, "utf8").trim()) || 0);
            } else if (stopped) {
              clearInterval(poll);
              done(143);
            }
          }, 5000);
        });
      });
      return { wait, cancel: () => { stopped = true; if (id) execFile("qdel", [id], () => undefined); } };
    },
  };
}

/** How often a runner that hands a job away looks for the exit code its script writes. */
export const EXIT_POLL_MS = 5000;

/** Wait for the script's `exit-code` in `dir`, or 143 once `stopped()`; 127 if the hand-off itself failed. */
function exitCode(dir: string, stopped: () => boolean, every = EXIT_POLL_MS): Promise<number> {
  return new Promise<number>((done) => {
    const poll = setInterval(() => {
      const code = join(dir, "exit-code");
      if (existsSync(code)) {
        clearInterval(poll);
        done(Number(readFileSync(code, "utf8").trim()) || 0);
      } else if (stopped()) {
        clearInterval(poll);
        done(143);
      }
    }, every);
  });
}

const filled = (template: string[], values: Record<string, string>) =>
  template.map((part) => part.replace(/\{(script|dir|id)\}/g, (_, name: string) => values[name] ?? ""));

/**
 * Through the user's own submit command: each job is a script in its folder (`job.sh`) that runs the search and
 * writes its exit code; how and where the script runs is the submit command's business.
 */
export function commandRunner(config: RunnerConfig, every = EXIT_POLL_MS): Runner {
  const own = config.command!;
  return {
    name: "command",
    concurrency: own.concurrency ?? 1,
    run(command, env, dir) {
      const script = join(dir, "job.sh");
      writeFileSync(script, ["#!/bin/bash", `cd ${quote(dir)}`, `${shell(command, env)} > out.txt 2>&1`, "echo $? > exit-code", ""].join("\n"), { mode: 0o700 });
      rmSync(join(dir, "exit-code"), { force: true });
      let id = "";
      let stopped = false;
      const [program, ...args] = filled(own.submit, { script, dir });
      const wait = new Promise<number>((done) => {
        execFile(program, args, { cwd: dir }, (failure, stdout) => {
          if (failure) {
            writeFileSync(join(dir, "runner-error.txt"), String(failure));
            done(127);
            return;
          }
          id = stdout.trim();
          if (stopped) cancelHanded();
          void exitCode(dir, () => stopped, every).then(done);
        });
      });
      const cancelHanded = () => {
        if (!own.cancel) return;
        const [stop, ...rest] = filled(own.cancel, { script, dir, id });
        execFile(stop, rest, () => undefined);
      };
      // Cancelled before the submit command answered: the cancel goes out once its handle is known.
      const cancel = () => {
        stopped = true;
        if (id) cancelHanded();
      };
      return { wait, cancel };
    },
  };
}

/** The runners a config sets up, by name. */
export function runnersOf(config: RunnerConfig): Map<string, Runner> {
  const runners = new Map<string, Runner>([["local", localRunner(config)], ["pbs", pbsRunner(config)]]);
  if (config.ssh?.host) runners.set("ssh", sshRunner(config));
  if (config.command?.submit?.length) runners.set("command", commandRunner(config));
  return runners;
}

export function configPath(): string {
  return process.env.CAVITAS_CLOUD_CONFIG ?? join(homedir(), ".config", "cavitas", "cloud.json");
}

export function readConfig(path = configPath()): RunnerConfig {
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as RunnerConfig) : {};
}

const ORDER: Record<JobState, number> = { running: 0, queued: 1, failed: 2, cancelled: 3, done: 4 };

export interface QueueOptions {
  root?: string;
  config?: RunnerConfig;
  runners?: Map<string, Runner>;
  version?: string;
  /** Hash a file; the backend's own by default. */
  hash: (path: string) => Promise<string>;
  /** Hears every change of a job's state. */
  changed: (job: Job) => void;
}

export class JobQueue {
  readonly root: string;
  private readonly jobs = new Map<string, Job>();
  private readonly running = new Map<string, Running>();
  private config: RunnerConfig;
  private runners: Map<string, Runner>;
  private readonly version: string;

  constructor(private readonly options: QueueOptions) {
    this.root = options.root ?? join(homedir(), ".cache", "cavitas", "cloud");
    this.config = options.config ?? readConfig();
    this.runners = options.runners ?? runnersOf(this.config);
    this.version = options.version ?? "cavitas";
    this.load();
  }

  private jobDir(id: string): string {
    return join(this.root, "jobs", id);
  }

  private resultDir(key: string): string {
    return join(this.root, "results", key);
  }

  private load(): void {
    const dir = join(this.root, "jobs");
    for (const id of existsSync(dir) ? readdirSync(dir) : []) {
      try {
        const job = JSON.parse(readFileSync(join(dir, id, "job.json"), "utf8")) as Job;
        // A job running when the backend stopped is run again: its runner's handle went with it.
        if (job.state === "running") job.state = "queued";
        this.jobs.set(job.id, job);
      } catch {
        // A folder without its record: not a job.
      }
    }
  }

  private save(job: Job): void {
    mkdirSync(this.jobDir(job.id), { recursive: true, mode: 0o700 });
    const path = join(this.jobDir(job.id), "job.json");
    writeFileSync(`${path}.partial`, JSON.stringify(job, null, 1), { mode: 0o600 });
    renameSync(`${path}.partial`, path);
    this.options.changed(job);
  }

  /** The runner a job names, or the one chosen in the settings; refused, naming the choice, when there is none. */
  private runnerFor(name: unknown): Runner {
    const chosen = typeof name === "string" ? name : this.config.runner;
    if (!chosen) {
      throw new Refusal("no runner is chosen for cavitas jobs, and the login node is not where they run",
        `choose one in ${configPath()}: {"runner": "command", "command": {"submit": ["my-submit", "{script}"]}}, or "ssh", "pbs", or "local" for small work`);
    }
    const runner = this.runners.get(chosen);
    if (!runner) throw new Refusal(`there is no runner ${chosen}; set up: ${[...this.runners.keys()].join(", ")}`, `${configPath()}`);
    return runner;
  }

  async submit(request: { paths: string[]; params: CavityParams; priority?: number; runner?: string; retries?: number; by: string; tab?: Job["tab"] }): Promise<Job> {
    if (!request.paths.length) throw new Refusal("a job needs at least one structure", "cavitas job submit FILE --probe P");
    if (!(Number(request.params?.probe) > 0)) throw new Refusal("a cavity search needs a probe, in Å, above zero", "cavitas job submit FILE --probe 1.2");
    const runner = this.runnerFor(request.runner);
    const inputs = await Promise.all(request.paths.map(async (path) => ({ path, hash: await this.options.hash(path) })));
    const params: CavityParams = {
      probe: Number(request.params.probe),
      ...(request.params.depth !== undefined ? { depth: Number(request.params.depth) } : {}),
      ...(request.params.separation !== undefined ? { separation: Number(request.params.separation) } : {}),
      ...(request.params.grid !== undefined ? { grid: Number(request.params.grid) } : {}),
      ...(request.params.frames !== undefined ? { frames: String(request.params.frames) } : {}),
    };
    const key = createHash("sha256").update(JSON.stringify({ kind: "cavity", inputs: inputs.map((input) => input.hash), params, version: this.version })).digest("hex");
    const job: Job = {
      id: `job-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`,
      kind: "cavity", inputs, params, version: this.version, key, state: "queued",
      priority: request.priority ?? 0, runner: runner.name, by: request.by, submitted: new Date().toISOString(),
      attempts: 0, retries: request.retries ?? 1, ...(request.tab ? { tab: request.tab } : {}),
    };
    if (existsSync(join(this.resultDir(key), "cavities.jsonl"))) {
      Object.assign(job, { state: "done", cached: true, result: this.resultDir(key), ended: new Date().toISOString() });
    }
    this.jobs.set(job.id, job);
    this.save(job);
    this.pump();
    return job;
  }

  list(): Job[] {
    return [...this.jobs.values()].sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.priority - a.priority || a.submitted.localeCompare(b.submitted));
  }

  show(id: unknown): Job & { lines?: unknown[] } {
    const job = this.jobs.get(String(id));
    if (!job) throw new Refusal(`there is no job ${String(id)}`, "cavitas job list");
    if (job.state !== "done" || !job.result) return job;
    const lines = readFileSync(join(job.result, "cavities.jsonl"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    return { ...job, lines };
  }

  cancel(id: unknown): Job {
    const job = this.jobs.get(String(id));
    if (!job) throw new Refusal(`there is no job ${String(id)}`, "cavitas job list");
    if (job.state === "done" || job.state === "failed" || job.state === "cancelled") return job;
    this.running.get(job.id)?.cancel();
    this.running.delete(job.id);
    job.state = "cancelled";
    job.ended = new Date().toISOString();
    this.save(job);
    this.pump();
    return job;
  }

  /** Start queued jobs, highest priority first, while their runner has room. */
  pump(): void {
    for (const job of this.list()) {
      if (job.state !== "queued") continue;
      const runner = this.runners.get(job.runner);
      if (!runner) continue;
      const busy = [...this.running.keys()].filter((id) => this.jobs.get(id)?.runner === runner.name).length;
      if (busy >= runner.concurrency) continue;
      this.start(job, runner);
    }
  }

  private start(job: Job, runner: Runner): void {
    const dir = this.jobDir(job.id);
    const out = join(dir, "out");
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true, mode: 0o700 });
    const p = job.params;
    const command = [
      ({ ssh: this.config.ssh?.python, pbs: this.config.pbs?.python, command: this.config.command?.python } as Record<string, string | undefined>)[runner.name] ?? this.config.python ?? "python",
      "-m", "cavitas.cavity", ...job.inputs.map((input) => input.path), "--probe", String(p.probe),
      ...(p.depth !== undefined ? ["--depth", String(p.depth)] : []),
      ...(p.separation !== undefined ? ["--separation", String(p.separation)] : []),
      ...(p.grid !== undefined ? ["--grid", String(p.grid)] : []),
      ...(p.frames !== undefined ? ["--frames", p.frames] : []),
      "--out", out,
    ];
    const env: Record<string, string> = this.config.pythonpath ? { PYTHONPATH: this.config.pythonpath } : {};
    job.state = "running";
    job.attempts += 1;
    job.started = new Date().toISOString();
    this.save(job);
    const handle = runner.run(command, env, dir);
    this.running.set(job.id, handle);
    void handle.wait.then((code) => this.ended(job, code, out));
  }

  private ended(job: Job, code: number, out: string): void {
    if (!this.running.has(job.id)) return; // cancelled meanwhile
    this.running.delete(job.id);
    const made = join(out, "cavities.jsonl");
    if (code === 0 && existsSync(made)) {
      const result = this.resultDir(job.key);
      mkdirSync(join(result, ".."), { recursive: true, mode: 0o700 });
      rmSync(result, { recursive: true, force: true });
      renameSync(out, result);
      Object.assign(job, { state: "done", result, ended: new Date().toISOString() });
      delete job.error;
    } else if (job.attempts <= job.retries) {
      job.state = "queued";
      job.error = `attempt ${job.attempts} ended with ${code}`;
    } else {
      Object.assign(job, { state: "failed", ended: new Date().toISOString(), error: `ended with ${code}; see ${this.jobDir(job.id)}` });
    }
    this.save(job);
    this.pump();
  }

  /** Stop every job this backend started (the backend is stopping): each goes back to the queue. */
  stop(): void {
    for (const [id, handle] of this.running) {
      handle.cancel();
      const job = this.jobs.get(id);
      if (job) {
        job.state = "queued";
        this.save(job);
      }
    }
    this.running.clear();
  }
}
