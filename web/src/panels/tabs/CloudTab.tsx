import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Minus, X } from "lucide-react";
import { Button, Note } from "../../ui/controls";
import { CopyButton } from "../../ui/CopyButton";
import { useCloudProvider, type CloudCheck, type CloudLinkView, type CloudSetup, type CloudStep } from "../../state/cloud";

/**
 * The Cloud app (`spec/desktop/cloud-link.md`): connect this window to a cloud cavitas, see what the cloud holds and
 * who else is linked, and what changed across the link and by whom. A person does here what an agent does with
 * `cavitas link` and `cavitas sessions`.
 *
 * Nothing happens by itself (user, 2026-11-06: "link should not be automatic and should have gui to set it up"): a
 * cloud is set up in a form (a name, the server's address, user, port and SSH key) and kept on this machine, and it is
 * only tested or linked when its button is pressed. A test or a link goes in three steps (reach it over SSH, find cloud
 * cavitas running there, link), and a step that fails says why in a sentence and the one thing to do (user,
 * 2026-11-06: "cloud interface u need to explain, e.g. by gui if user can conenct to their cloud cavitas").
 */
export function CloudTab() {
  const cloud = useCloudProvider();
  const [links, setLinks] = useState<CloudLinkView[]>([]);
  const [clouds, setClouds] = useState<CloudSetup[]>([]);
  const [editing, setEditing] = useState<{ cloud: CloudSetup; previous?: string } | null>(null);
  const [tuning, setTuning] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [check, setCheck] = useState<CloudCheck | null>(null);
  const asked = useRef(0);
  const [, setTick] = useState(0);

  const read = useCallback(() => {
    if (!cloud) return;
    void cloud.links().then(setLinks, (failure: unknown) => setProblem(String(failure)));
    void cloud.clouds?.().then(setClouds, (failure: unknown) => setProblem(String(failure)));
  }, [cloud]);
  useEffect(() => {
    if (!cloud) return;
    read();
    return cloud.subscribe(() => {
      read();
      setTick((tick) => tick + 1);
    });
  }, [cloud, read]);

  // Asked only on a press; only the newest question's answer is shown.
  const ask = useCallback(async (target: string): Promise<CloudCheck | null> => {
    if (!cloud?.check || !target) return null;
    const id = ++asked.current;
    setCheck(pendingCheck(target));
    const answer = await cloud.check(target);
    if (id !== asked.current) return null;
    setCheck(answer);
    return answer;
  }, [cloud]);

  if (!cloud) return <Note>This window cannot link to a cloud.</Note>;

  const act = async (what: string, run: () => Promise<void>) => {
    setBusy(what);
    setProblem(null);
    try {
      await run();
    } catch (failure) {
      setProblem(String((failure as Error)?.message ?? failure));
    } finally {
      setBusy(null);
      read();
    }
  };
  const link = (target: string) => act(`link ${target}`, async () => {
    const found = await ask(target);
    if (found && !found.ok) return;
    if (found) setCheck(withLink(found, { state: "pending", said: "linking" }));
    try {
      await cloud.connect(target);
      setCheck(null);
    } catch (failure) {
      const why = String((failure as Error)?.message ?? failure);
      if (!found) throw failure;
      setCheck(withLink(found, { state: "failed", said: "failed", why, fix: "Test again; if it keeps failing, the reason above is ssh's own." }));
    }
  });
  const save = (setup: CloudSetup, previous?: string) => act("save", async () => {
    if (!cloud.saveCloud) return;
    setClouds(await cloud.saveCloud(setup, previous));
    setEditing(null);
  });
  const remove = (name: string) => act("remove", async () => {
    if (!cloud.removeCloud) return;
    setClouds(await cloud.removeCloud(name));
    setEditing(null);
    if (check?.host === name) setCheck(null);
  });
  const recent = cloud.recent().slice(0, 8);
  const linked = new Set(links.map((each) => each.host));
  const settable = Boolean(cloud.clouds && cloud.saveCloud);

  return (
    <>
      {links.length === 0 && (
        <p className="pt-1 pb-1 text-[12px] leading-[1.45] text-ink-muted">
          Cloud cavitas runs on your server's login node. Linked, this window and the server share one Workspace.
        </p>
      )}
      {links.map((each) => (
        <div key={each.host}>
          <LinkCard link={each} busy={busy} onOff={() => act(`off ${each.host}`, () => cloud.disconnect(each.host))}
            onSettings={cloud.cloudSettings ? () => setTuning(tuning === each.host ? null : each.host) : undefined} />
          {tuning === each.host && <CloudSettings host={each.host} onClose={() => setTuning(null)} />}
        </div>
      ))}
      {links.length > 0 && (
        <p className="pb-1 text-[11px] leading-snug text-ink-faint">
          Shared both ways: tabs, splits, frames, cameras and scene settings; the newest change wins. Window size and
          light or dark stay on this Mac. Unlink ends the sharing, and each side keeps what it has.
        </p>
      )}
      {settable && clouds.filter((each) => !linked.has(each.name)).map((each) => (
        <section key={each.name} className="grid gap-1 border-t border-[var(--color-line)] py-2 first:border-t-0" data-cloud="setup">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] text-ink">{each.name}</div>
              <div className="truncate text-[11px] text-ink-faint">{reachedAs(each)}</div>
            </div>
            <Button variant="quiet" onClick={() => setEditing({ cloud: each, previous: each.name })} disabled={busy !== null}>Edit</Button>
            {cloud.cloudSettings && (
              <Button variant="quiet" onClick={() => setTuning(tuning === each.name ? null : each.name)} disabled={busy !== null}
                aria-expanded={tuning === each.name}>Settings</Button>
            )}
            <Button variant="quiet" onClick={() => void act(`test ${each.name}`, async () => { await ask(each.name); })} disabled={busy !== null}>
              {busy === `test ${each.name}` ? "Testing…" : "Test"}
            </Button>
            <Button variant="outline" onClick={() => void link(each.name)} disabled={busy !== null}>
              {busy === `link ${each.name}` ? "Linking…" : "Link"}
            </Button>
          </div>
          {tuning === each.name && <CloudSettings host={each.name} onClose={() => setTuning(null)} />}
          {check && check.host === each.name && (
            <CheckSteps check={check} onAgain={() => void act(`test ${each.name}`, async () => { await ask(each.name); })} busy={busy !== null} />
          )}
        </section>
      ))}
      {settable && editing && (
        <CloudForm
          key={editing.previous ?? "new"}
          start={editing.cloud}
          editing={editing.previous}
          busy={busy !== null}
          chooseKey={cloud.chooseKey}
          onSave={(setup) => void save(setup, editing.previous)}
          onCancel={() => { setEditing(null); setProblem(null); }}
          onRemove={editing.previous ? () => void remove(editing.previous!) : undefined}
        />
      )}
      {settable && !editing && (
        <div className="pt-1 pb-2">
          <Button variant={clouds.length ? "quiet" : "outline"} onClick={() => setEditing({ cloud: { name: "", address: "", user: "", port: null, key: "" } })}>
            {clouds.length ? "Add a cloud" : "Set up a cloud"}
          </Button>
        </div>
      )}
      {problem && <Note>{problem}</Note>}
      {recent.length > 0 && (
        <section className="grid gap-1 py-2" data-cloud="recent">
          <h3 className="text-[11px] font-medium text-ink-muted">Recent changes</h3>
          <ul className="grid gap-0.5">
            {recent.map((change, index) => (
              <li key={`${change.at}-${index}`} className="flex justify-between gap-3 text-[12px]">
                <span className="truncate text-ink">{describe(change.field)}</span>
                <span className="shrink-0 text-ink-faint">{change.here ? "here" : change.by ?? change.host} · {ago(change.at)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

type Runner = "" | "local" | "ssh" | "pbs" | "command";
type Settings = Record<string, unknown> & {
  runner?: string; python?: string; pythonpath?: string;
  local?: { concurrency?: number };
  ssh?: { host?: string; concurrency?: number };
  pbs?: { queue?: string; select?: string; walltime?: string; concurrency?: number };
  command?: { submit?: string[]; cancel?: string[]; concurrency?: number };
};
const RUNNERS: { value: Runner; label: string; said: string }[] = [
  { value: "", label: "None", said: "Jobs are refused until a runner is chosen." },
  { value: "ssh", label: "SSH node", said: "Each job runs on a node reached by ssh from the server, a held GPU node say." },
  { value: "pbs", label: "PBS", said: "Each job is one qsub." },
  { value: "command", label: "Own command", said: "Your own submit command is handed each job's script." },
  { value: "local", label: "Server", said: "On the server itself: small work only, since it is a shared login node." },
];

/**
 * The cloud's own settings, read from and written to its `cloud.json` over SSH (user, 2026-11-06: "also it should
 * enable user to perform cloud setting via gui as well"): which runner its jobs go to and that runner's options, and
 * the Python and cavitas checkout a job runs with. Keys this form does not know are kept as they were.
 */
function CloudSettings({ host, onClose }: { host: string; onClose(): void }) {
  const cloud = useCloudProvider();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [state, setState] = useState<"reading" | "ready" | "saving" | "saved" | "restarting" | "restarted">("reading");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!cloud?.cloudSettings) return;
    void cloud.cloudSettings(host).then((read) => { setSettings(read as Settings); setState("ready"); },
      (failure: unknown) => { setProblem(String((failure as Error)?.message ?? failure)); setState("ready"); });
  }, [cloud, host]);
  if (!cloud?.cloudSettings) return null;
  const runner = (settings?.runner ?? "") as Runner;
  const block = <K extends "local" | "ssh" | "pbs" | "command">(key: K) => (settings?.[key] ?? {}) as NonNullable<Settings[K]>;
  const put = (patch: Partial<Settings>) => { setSettings((now) => ({ ...(now ?? {}), ...patch })); setState("ready"); };
  const putIn = <K extends "local" | "ssh" | "pbs" | "command">(key: K, patch: Partial<NonNullable<Settings[K]>>) =>
    put({ [key]: { ...block(key), ...patch } } as Partial<Settings>);
  const words = (list?: string[]) => (list ?? []).join(" ");
  const split = (text: string) => text.trim() ? text.trim().split(/\s+/) : undefined;
  const number = (text: string) => (text ? Math.max(1, Math.round(Number(text))) : undefined);
  const row = (label: string, input: React.ReactNode, hint?: string) => (
    <label className="grid gap-0.5">
      <span className="text-[11px] font-medium text-ink-muted">{label}</span>
      {input}
      {hint && <span className="text-[11px] leading-snug text-ink-faint">{hint}</span>}
    </label>
  );
  const input = (value: string | number | undefined, onChange: (text: string) => void, label: string, placeholder = "", type = "text") => (
    <input type={type} value={value ?? ""} placeholder={placeholder} aria-label={label} spellCheck={false} autoCapitalize="off"
      autoCorrect="off" onChange={(event) => onChange(event.target.value)} className="field-input font-sans" />
  );
  const save = async () => {
    if (!settings || !cloud.saveCloudSettings) return;
    setState("saving"); setProblem(null);
    const clean = { ...settings, runner: runner || undefined };
    try { await cloud.saveCloudSettings(host, JSON.parse(JSON.stringify(clean)) as Record<string, unknown>); setState("saved"); }
    catch (failure) { setProblem(String((failure as Error)?.message ?? failure)); setState("ready"); }
  };
  const restart = async () => {
    if (!cloud.restartCloud) return;
    setState("restarting"); setProblem(null);
    try { await cloud.restartCloud(host); setState("restarted"); }
    catch (failure) { setProblem(String((failure as Error)?.message ?? failure)); setState("saved"); }
  };
  return (
    <section className="grid gap-2.5 rounded-xl border border-[var(--color-line)] p-3 my-1" data-cloud="settings"
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
      <h3 className="text-[12px] font-medium text-ink">Settings of cloud cavitas on {host}</h3>
      {state === "reading" && <p className="text-[11px] text-ink-faint">Reading its cloud.json…</p>}
      {settings && (
        <>
          <div className="grid gap-1">
            <span className="text-[11px] font-medium text-ink-muted">Jobs run on</span>
            <div role="radiogroup" aria-label="Where jobs run" className="flex flex-wrap gap-1">
              {RUNNERS.map((choice) => (
                <button key={choice.value} type="button" role="radio" aria-checked={runner === choice.value}
                  onClick={() => put({ runner: choice.value || undefined })}
                  className={`rounded-full px-2.5 py-1 text-[12px] transition-colors duration-[var(--dur)] ${runner === choice.value
                    ? "bg-ink-strong text-[var(--color-canvas)]" : "bg-[color-mix(in_srgb,var(--color-ink)_6%,transparent)] text-ink"}`}>
                  {choice.label}
                </button>
              ))}
            </div>
            <span className="text-[11px] leading-snug text-ink-faint">{RUNNERS.find((choice) => choice.value === runner)?.said}</span>
          </div>
          {runner === "ssh" && (
            <div className="grid grid-cols-[1fr_5.5rem] gap-2">
              {row("Node", input(block("ssh").host, (text) => putIn("ssh", { host: text || undefined }), "Node, as ssh names it on the server", "gpu-node-07"))}
              {row("At once", input(block("ssh").concurrency, (text) => putIn("ssh", { concurrency: number(text) }), "Jobs at once", "2", "number"))}
            </div>
          )}
          {runner === "pbs" && (
            <>
              <div className="grid grid-cols-2 gap-2">
                {row("Queue", input(block("pbs").queue, (text) => putIn("pbs", { queue: text || undefined }), "PBS queue"))}
                {row("Walltime", input(block("pbs").walltime, (text) => putIn("pbs", { walltime: text || undefined }), "PBS walltime", "01:00:00"))}
              </div>
              <div className="grid grid-cols-[1fr_5.5rem] gap-2">
                {row("Select", input(block("pbs").select, (text) => putIn("pbs", { select: text || undefined }), "PBS select", "1:ncpus=8"))}
                {row("At once", input(block("pbs").concurrency, (text) => putIn("pbs", { concurrency: number(text) }), "Jobs at once", "8", "number"))}
              </div>
            </>
          )}
          {runner === "command" && (
            <>
              {row("Submit", input(words(block("command").submit), (text) => putIn("command", { submit: split(text) }), "Submit command", "my-submit {script}"),
                "{script} is the job's script and {dir} its folder; what it prints is the job's handle.")}
              {row("Cancel", input(words(block("command").cancel), (text) => putIn("command", { cancel: split(text) }), "Cancel command", "my-cancel {id}"))}
            </>
          )}
          {runner === "local" && (
            row("At once", input(block("local").concurrency, (text) => putIn("local", { concurrency: number(text) }), "Jobs at once", "1", "number"))
          )}
          {runner && (
            <div className="grid grid-cols-2 gap-2">
              {row("Python", input(settings.python, (text) => put({ python: text || undefined }), "Python for jobs", "python3"))}
              {row("cavitas checkout", input(settings.pythonpath, (text) => put({ pythonpath: text || undefined }), "cavitas checkout for jobs", "~/cavitas"))}
            </div>
          )}
          <div className="flex items-center gap-2 pt-0.5">
            <Button variant="outline" onClick={() => void save()} disabled={state === "saving" || state === "restarting"}>
              {state === "saving" ? "Saving…" : "Save"}
            </Button>
            <Button variant="quiet" onClick={onClose}>Close</Button>
            {(state === "saved" || state === "restarting" || state === "restarted") && cloud.restartCloud && (
              <Button variant="quiet" className="ml-auto" onClick={() => void restart()} disabled={state === "restarting"}>
                {state === "restarting" ? "Restarting…" : "Restart cloud cavitas"}
              </Button>
            )}
          </div>
          {state === "saved" && <p className="text-[11px] leading-snug text-ink-faint">Saved on {host}. Cloud cavitas reads it when it starts: restart it to use it now.</p>}
          {state === "restarted" && <p className="text-[11px] leading-snug text-ink-faint">Restarted with these settings. A linked window links again by itself.</p>}
        </>
      )}
      {problem && <Note>{problem}</Note>}
    </section>
  );
}

/** How a saved cloud is reached, in one faint line under its name. */
function reachedAs(cloud: CloudSetup): string {
  if (!cloud.address) return `${cloud.name} in ~/.ssh/config`;
  return `${cloud.user ? `${cloud.user}@` : ""}${cloud.address}${cloud.port ? `:${cloud.port}` : ""}${cloud.key ? " · key " + cloud.key.split("/").pop() : ""}`;
}

/**
 * Setting a cloud up, or changing one: what ssh needs to reach the server, each with a line saying what it is for.
 * Saving checks the fields (the host refuses anything ssh could read as an option) and keeps the cloud on this
 * machine; it reaches nothing. Test and Link on the cloud's row do.
 */
function CloudForm({ start, editing, busy, chooseKey, onSave, onCancel, onRemove }: {
  start: CloudSetup; editing?: string; busy: boolean; chooseKey?: () => Promise<string | null>;
  onSave(cloud: CloudSetup): void; onCancel(): void; onRemove?: () => void;
}) {
  const [cloud, setCloud] = useState<CloudSetup>(start);
  const [shown, setShown] = useState(false);
  useEffect(() => { const frame = requestAnimationFrame(() => setShown(true)); return () => cancelAnimationFrame(frame); }, []);
  const set = (patch: Partial<CloudSetup>) => setCloud((now) => ({ ...now, ...patch }));
  const field = (id: keyof CloudSetup, label: string, hint: string, input: React.ReactNode) => (
    <label className="grid gap-0.5" htmlFor={`cloud-${id}`}>
      <span className="text-[11px] font-medium text-ink-muted">{label}</span>
      {input}
      {hint && <span className="text-[11px] leading-snug text-ink-faint">{hint}</span>}
    </label>
  );
  const text = (id: "name" | "address" | "user" | "key", placeholder: string, label: string) => (
    <input id={`cloud-${id}`} type="text" value={cloud[id]} placeholder={placeholder} aria-label={label} spellCheck={false}
      autoCapitalize="off" autoCorrect="off" onChange={(event) => set({ [id]: event.target.value })} className="field-input font-sans" />
  );
  const named = cloud.name.trim();
  return (
    <form
      className="grid gap-2.5 rounded-xl border border-[var(--color-line)] p-3 my-1 transition-[opacity,transform] duration-[var(--dur)] ease-[var(--ease)] motion-reduce:transition-none"
      style={{ opacity: shown ? 1 : 0, transform: shown ? "none" : "translateY(-4px)" }}
      data-cloud="form"
      onSubmit={(event) => { event.preventDefault(); if (named) onSave(cloud); }}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onCancel(); } }}
    >
      <h3 className="text-[12px] font-medium text-ink">{editing ? `Change ${editing}` : "Set up a cloud"}</h3>
      {field("name", "Name", "What this window and `cavitas link` call it.", text("name", "myserver", "Cloud name"))}
      {field("address", "Server address", "Its host name or IP. Empty: the host of this name in ~/.ssh/config.",
        text("address", "192.0.2.10", "Server address"))}
      <div className="grid grid-cols-[1fr_5.5rem] gap-2">
        {field("user", "User", "", text("user", "your login", "User name on the server"))}
        {field("port", "Port", "", (
          <input id="cloud-port" type="number" min={1} max={65535} value={cloud.port ?? ""} placeholder="22" aria-label="SSH port"
            onChange={(event) => set({ port: event.target.value ? Number(event.target.value) : null })} className="field-input font-sans" />
        ))}
      </div>
      {field("key", "SSH key", "The private key that logs in without a password. Empty: ssh's own keys.", (
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">{text("key", "~/.ssh/id_ed25519", "SSH key file")}</div>
          {chooseKey && (
            <Button variant="quiet" type="button" disabled={busy} onClick={() => void chooseKey().then((key) => { if (key) set({ key }); })}>Choose…</Button>
          )}
        </div>
      ))}
      <div className="flex items-center gap-2 pt-0.5">
        <Button variant="outline" type="submit" disabled={busy || !named}>Save</Button>
        <Button variant="quiet" type="button" onClick={onCancel}>Cancel</Button>
        {onRemove && <Button variant="quiet" type="button" onClick={onRemove} disabled={busy} className="ml-auto">Remove</Button>}
      </div>
    </form>
  );
}

/** Every step waiting, for a host whose check has just been asked. */
function pendingCheck(host: string): CloudCheck {
  return { host, ok: false, steps: [
    { step: "ssh", state: "pending" },
    { step: "service", state: "pending" },
    { step: "link", state: "skipped" },
  ] };
}

function withLink(check: CloudCheck, link: Omit<CloudStep, "step">): CloudCheck {
  return { ...check, steps: check.steps.map((step) => (step.step === "link" ? { step: "link", ...link } : step)) };
}

function stepName(step: CloudStep["step"], host: string): string {
  if (step === "ssh") return `Reach ${host} over SSH`;
  if (step === "service") return `Cloud cavitas on ${host}`;
  return "Link this window";
}

/**
 * The three steps, each a mark, a name and what happened; a failed one opens to why and what to do. The link step
 * shows only once it can be taken, so a host that is not reachable reads as one problem, not three.
 */
function CheckSteps({ check, onAgain, busy }: { check: CloudCheck; onAgain(): void; busy: boolean }) {
  const failed = check.steps.find((step) => step.state === "failed");
  const shown = check.steps.filter((step) => !(step.step === "link" && step.state === "skipped" && !failed));
  return (
    <section className="grid gap-1 pt-1 pb-2" data-cloud="check" aria-live="polite">
      <ol className="grid gap-1">
        {shown.map((step) => (
          <li key={step.step} className="grid gap-0.5" data-step={step.step} data-state={step.state}>
            <div className="flex items-center gap-2 text-[12px]">
              <StepMark state={step.state} />
              <span className={step.state === "skipped" ? "text-ink-faint" : "text-ink"}>{stepName(step.step, check.host)}</span>
              {step.said && <span className="ml-auto shrink-0 text-[11px] text-ink-faint">{step.said}</span>}
            </div>
            {step.state === "failed" && (
              <div className="grid gap-1 pl-5 text-[11px] leading-snug text-ink-muted">
                {step.why && <p>{step.why}</p>}
                {step.fix && <p>{step.fix}</p>}
                {step.code && (
                  <div className="flex items-center gap-1">
                    <code className="min-w-0 flex-1 truncate rounded-md bg-[color-mix(in_srgb,var(--color-ink)_5%,transparent)] px-2 py-1 font-mono text-[11px] text-ink">
                      {step.code}
                    </code>
                    <CopyButton text={() => step.code ?? ""} title="Copy the command" done="Command copied" size={22} glyph={12} />
                  </div>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
      {failed && (
        <div>
          <Button variant="quiet" onClick={onAgain} disabled={busy}>Check again</Button>
        </div>
      )}
    </section>
  );
}

/** A step's mark: a turning ring while it waits, a tick, a cross, or a dash for a step not reached. */
function StepMark({ state }: { state: CloudStep["state"] }) {
  const box = "inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center";
  if (state === "pending") {
    return <span aria-label="checking" className={box}><span className="h-3 w-3 animate-spin rounded-full motion-reduce:animate-none border border-[var(--color-ink-faint)] border-t-[var(--color-ink)]" /></span>;
  }
  if (state === "ok") return <span aria-label="passed" className={box}><Check size={13} strokeWidth={2.25} aria-hidden /></span>;
  if (state === "failed") return <span aria-label="failed" className={`${box} text-ink`}><X size={13} strokeWidth={2.25} aria-hidden /></span>;
  return <span aria-label="not reached" className={`${box} text-ink-faint`}><Minus size={12} strokeWidth={2} aria-hidden /></span>;
}

function LinkCard({ link, busy, onOff, onSettings }: { link: CloudLinkView; busy: string | null; onOff: () => void; onSettings?: () => void }) {
  const remote = link.remote as { workspaces?: { workspace: string; tabs: { title: string; source?: { peer?: string } }[] }[];
    linked?: { peer: string; host: string; heard: string }[]; jobs?: Record<string, number> } | undefined;
  const tabs = remote?.workspaces?.flatMap((workspace) => workspace.tabs) ?? [];
  const jobs = Object.entries(remote?.jobs ?? {});
  return (
    <section className="grid gap-1 py-2" data-cloud="link" data-up={link.up ? "" : undefined}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-[13px] text-ink">
          <span aria-hidden className={`inline-block h-2 w-2 rounded-full ${link.up ? "bg-[var(--color-ink)]" : "border border-[var(--color-ink-faint)]"}`} />
          {link.host}
          <span className="text-[11px] text-ink-faint">{link.up ? "linked" : "down"}</span>
        </span>
        <span className="flex items-center gap-1">
          {onSettings && <Button variant="quiet" onClick={onSettings} disabled={busy !== null}>Settings</Button>}
          <Button variant="quiet" onClick={onOff} disabled={busy !== null}>Unlink</Button>
        </span>
      </div>
      <dl className="grid grid-cols-[5.5rem_1fr] gap-x-2 gap-y-0.5 text-[12px]">
        <dt className="text-ink-muted">Tabs</dt>
        <dd className="text-ink">{tabs.length ? tabs.map((tab) => tab.title).join(", ") : "none"}</dd>
        <dt className="text-ink-muted">Linked</dt>
        <dd className="text-ink">{(remote?.linked ?? []).map((peer) => peer.host).join(", ") || "only this window"}</dd>
        <dt className="text-ink-muted">Jobs</dt>
        <dd className="text-ink">{jobs.length ? jobs.map(([state, count]) => `${count} ${state}`).join(", ") : "none"}</dd>
      </dl>
    </section>
  );
}

/** A field's name in words: `pane/<tab>/setting/background` → "background"; `layout` → "tabs and splits". */
function describe(field: string): string {
  if (field === "layout") return "tabs and splits";
  if (field === "distribution") return "frames";
  if (field === "link") return "links";
  const setting = field.match(/\/setting\/(.+)$/);
  if (setting) return setting[1].replaceAll("_", " ");
  const part = field.match(/^pane\/[^/]+\/(\w+)$/);
  if (part) return part[1];
  if (field.startsWith("tab/")) return "a tab";
  return field;
}

function ago(at: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  return `${Math.round(seconds / 3600)}h`;
}
