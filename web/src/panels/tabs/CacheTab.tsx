import { useRuntime } from "../../state/runtime";
import { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { clearRuns, useFrameStore } from "../../state/frame-store";
import { listHere, listRuns, storeEstimate, type RunEntry } from "../../state/frame-store-listing";
import type { StoreEstimate, StoreKind } from "../../state/frame-store-backends";
import { Button, IconButton, Note } from "../../ui/controls";
import { notify } from "../../ui/Notice";
import { DeviceRow } from "../DeviceRow";

/**
 * The fetched frames this browser keeps (`spec/panel/cache-tab.md`): every run, how much of it, and when it was
 * last used, against what the browser allows; one button clears a run and one clears them all. Nothing else
 * removes a kept frame. The store is the browser's, so the list is every run this origin keeps, whichever
 * scene is on screen.
 */
export function CacheTab() {
  const runtime = useRuntime();
  const status = useFrameStore((state) => state.status);
  const kind = useFrameStore((state) => state.kind);
  const reason = useFrameStore((state) => state.reason);
  const onScreen = useFrameStore((state) => state.onScreen);
  const unnamed = useFrameStore((state) => state.unnamed);
  const skipped = useFrameStore((state) => state.skipped);
  // The runs on screen at once, from what this page knows it keeps; every run once the store has been read.
  const [runs, setRuns] = useState<RunEntry[]>(listHere);
  const [whole, setWhole] = useState(false);
  const [estimate, setEstimate] = useState<StoreEstimate | null>(null);

  const read = useCallback((persist = false) => {
    void listRuns().then(
      (listed) => {
        setRuns(listed ?? []);
        setWhole(true);
      },
      () => setWhole(true),
    );
    void storeEstimate(persist).then(setEstimate, () => setEstimate(null));
  }, []);
  useEffect(() => read(true), [read]);

  const clear = async (folder: string | null, bytes: number) => {
    await clearRuns(folder);
    notify(`Cleared ${size(bytes)}`, undefined, runtime);
    read();
  };

  const total = runs.reduce((sum, run) => sum + run.bytes, 0);
  const identities = new Set(onScreen.map((folder) => folder.split("-")[0]));

  return (
    <>
      <div className="grid gap-0.5 pt-1 pb-2" data-cache="head">
        <span className="text-[13px] text-ink" data-cache="total">
          {size(total)}
        </span>
        {estimate && estimate.quota > 0 && (
          <span className="text-[11px] text-ink-faint" data-cache="estimate">
            of {size(estimate.quota)} the browser allows · {size(estimate.usage)} in use
          </span>
        )}
        {kind && (
          <span className="text-[11px] text-ink-faint">
            {PLACE[kind]} · {estimate?.persisted ? "Kept until cleared here" : "The browser may clear them when its disk runs short"}
          </span>
        )}
        {estimate && estimate.quota > 0 && (
          <div className="cache-bar" role="img" aria-label={`${((100 * total) / estimate.quota).toFixed(1)}% of what the browser allows`}>
            <span style={{ width: `${Math.min(100, (100 * total) / estimate.quota)}%` }} />
          </div>
        )}
      </div>
      <Problems status={status} reason={reason} unnamed={unnamed} skipped={skipped} estimate={estimate ?? undefined} />
      {runs.length ? (
        <>
          <table className="summary-table cache-table" data-cache="runs">
            <thead>
              <tr>
                <th scope="col">Run</th>
                <th scope="col">Size</th>
                <th scope="col">Frames</th>
                <th scope="col">Used</th>
                <th scope="col" aria-label="Clear" />
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <RunRow
                  key={run.folder}
                  run={run}
                  shown={onScreen.includes(run.folder)}
                  earlier={!onScreen.includes(run.folder) && identities.has(run.folder.split("-")[0])}
                  onClear={() => void clear(run.folder, run.bytes)}
                />
              ))}
            </tbody>
          </table>
          <Button variant="outline" className="mt-3 w-full" onClick={() => void clear(null, total)}>
            Clear all
          </Button>
        </>
      ) : (
        status !== "refused" &&
        (whole ? (
          <Note>No frames are kept yet. A streamed run's frames are kept here as they arrive, and replayed from here after a reload.</Note>
        ) : (
          <Note>Reading what this browser keeps…</Note>
        ))
      )}
      <DeviceRow />
    </>
  );
}

const PLACE: Record<StoreKind, string> = {
  opfs: "In this page's private file system",
  indexeddb: "In this page's IndexedDB",
  window: "In the notebook's storage",
  memory: "In memory",
};

function Problems({
  status,
  reason,
  unnamed,
  skipped,
  estimate,
}: {
  status: string;
  reason: string;
  unnamed: number;
  skipped: number;
  estimate: StoreEstimate | undefined;
}) {
  const lines: string[] = [];
  if (status === "refused") lines.push(`This page cannot keep frames: ${reason}. They come from the kernel each time.`);
  if (status === "full") {
    const used = estimate && estimate.quota ? ` (${size(estimate.usage)} of ${size(estimate.quota)})` : "";
    lines.push(`Storage is full${used}: frames past this point come from the kernel and are not kept. Clear a run to make room.`);
  }
  if (status === "failed") lines.push(`Frames are no longer being kept: ${reason}. They come from the kernel.`);
  if (unnamed > 0) lines.push("This run's frames have no file or array behind them to name the run by, so they are not kept.");
  if (!lines.length && !skipped) return null;
  return (
    <div className="grid gap-1 pb-2">
      {lines.map((line) => (
        <p key={line} role="alert" className="text-[11px] leading-snug text-danger" data-cache="problem">
          {line}
        </p>
      ))}
      {skipped > 0 && (
        <p className="text-[11px] leading-snug text-ink-faint">
          {skipped} {skipped === 1 ? "piece" : "pieces"} not kept: the disk fell behind the link.
        </p>
      )}
    </div>
  );
}

function RunRow({ run, shown, earlier, onClear }: { run: RunEntry; shown: boolean; earlier: boolean; onClear(): void }) {
  const record = run.record;
  const title = record?.title || run.folder;
  const used = record?.used ? new Date(record.used) : null;
  return (
    <tr data-run={run.folder}>
      <th scope="row" className="cache-run">
        <span className="block truncate">{title}</span>
        <span className="cache-id">
          {run.folder.slice(0, 8)}
          {shown ? " · on screen" : earlier ? " · earlier layout" : ""}
        </span>
      </th>
      <td data-cache="size">{size(run.bytes)}</td>
      <td data-cache="frames">
        {run.whole === null ? "–" : run.whole.toLocaleString("en-US")}
        {record && <span className="cache-sub">of {record.count.toLocaleString("en-US")}</span>}
        {run.part ? <span className="cache-sub">+ {run.part.toLocaleString("en-US")} in part</span> : null}
      </td>
      <td aria-description={used ? used.toLocaleString() : undefined}>{used ? since(used.getTime()) : "–"}</td>
      <td className="cache-clear">
        <IconButton title="Clear this run's frames" size={24} tooltip="left" onClick={onClear}>
          <Trash2 size={13} strokeWidth={1.75} aria-hidden />
        </IconButton>
      </td>
    </tr>
  );
}

/** Bytes in kB, MB or GB, three significant figures. */
export function size(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const [unit, scale] = bytes < 1e6 ? ["kB", 1e3] : bytes < 1e9 ? ["MB", 1e6] : ["GB", 1e9];
  return `${(bytes / scale).toPrecision(3)} ${unit}`;
}

/** How long ago, as `now`, `5 min`, `3 h`, `2 d`, or the date. */
export function since(at: number, now = Date.now()): string {
  const seconds = Math.max(0, (now - at) / 1000);
  if (seconds < 60) return "now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h`;
  if (seconds < 86400 * 30) return `${Math.floor(seconds / 86400)} d`;
  return new Date(at).toLocaleDateString();
}
