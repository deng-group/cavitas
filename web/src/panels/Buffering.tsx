/** One loading ring and purpose list for frames, caching and cavity searches. */
import { Download, LoaderCircle, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePlayback, sceneFrames } from "../state/playback";
import { useDownload } from "../state/download-playback";
import { waitProgress } from "../state/playback-buffer";
import { portalHost, useRuntime } from "../state/runtime";
import { useScene } from "../state/store";
import { Appearing } from "../ui/Appearing";
import { useCavitySearch } from "../state/cavities";

/** Preserve a positive reading even below one percent. */
export function progressSaid(share: number): string {
  const percent = Math.max(0, Math.min(1, share)) * 100;
  if (percent > 0 && percent < 0.01) return "< 0.01 %";
  return `${Number(percent.toFixed(percent < 1 ? 2 : 1))} %`;
}

/** Current-view loading, with the recent network rate. */
export function loadingSaid(share: number, perSecond: number): string {
  const speed = perSecond >= 1e5 ? `${(perSecond / 1e6).toFixed(1)} MB/s` : `${Math.round(perSecond / 1e3)} kB/s`;
  return `Loading view — ${progressSaid(share)} · ${speed}`;
}

export interface LoadingPurpose {
  key: string;
  said: string;
  progress?: { done: number; total: number };
}

/** The first measurable purpose owns the arc; all purposes remain named. */
export function LoadingSpinner({ purposes = [] }: { purposes?: LoadingPurpose[] }) {
  const measured = purposes.find((purpose) => purpose.progress && purpose.progress.total > 0);
  const progress = measured?.progress;
  const said = purposes.map((purpose) => purpose.said).join("; ");
  if (!progress) return <LoaderCircle size={22} strokeWidth={2} className="loading-spinner"
    role="progressbar" aria-label={said || "Loading"} data-ring="spinner" />;
  const done = Math.max(0, Math.min(progress.total, progress.done));
  return <svg width={22} height={22} viewBox="0 0 22 22" fill="none" role="progressbar"
    aria-label={measured.said} aria-valuetext={said} aria-valuemin={0} aria-valuemax={progress.total}
    aria-valuenow={done} data-ring="progress">
    <circle cx={11} cy={11} r={9} stroke="currentColor" strokeWidth={2} opacity={0.2} />
    <circle cx={11} cy={11} r={9} stroke="currentColor" strokeWidth={2} pathLength={1}
      strokeDasharray={`${done / progress.total} 1`} transform="rotate(-90 11 11)" />
  </svg>;
}

export function BufferingBadge({ floating }: { floating: boolean }) {
  const runtime = useRuntime();
  const showChrome = useScene((state) => state.settings.showChrome);
  const buffering = usePlayback((state) => state.buffering && !state.fromStore);
  const download = useDownload();
  const { running, following, progress } = useCavitySearch();
  const stream = useScene((state) => Boolean(state.document.frames?.stream));
  const [reading, setReading] = useState({ share: 0, perSecond: 0 });
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const shown = buffering || download.active || running || following || Boolean(download.error) || pinned || hovered;
  const listed = shown && (hovered || pinned);
  const [box, setBox] = useState({ top: 0, right: 8 });
  const badge = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const linger = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const restoring = useRef(false);
  const id = useId();
  const place = () => {
    const rect = badge.current?.getBoundingClientRect();
    if (rect) setBox({ top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) });
  };
  const enter = () => { clearTimeout(linger.current); place(); setHovered(true); };
  const leave = () => {
    clearTimeout(linger.current);
    linger.current = setTimeout(() => {
      const active = (badge.current?.getRootNode() as Document | ShadowRoot | undefined)?.activeElement;
      if (active !== badge.current && !card.current?.contains(active ?? null)) setHovered(false);
    }, 150);
  };
  const close = (restore = false) => {
    clearTimeout(linger.current); setHovered(false); setPinned(false);
    if (restore) { restoring.current = true; badge.current?.focus(); restoring.current = false; }
  };
  useEffect(() => () => clearTimeout(linger.current), []);
  useEffect(() => {
    if (!buffering && !running && !following && !download.active && !download.error && download.total > 0 && download.done === download.total) close();
  }, [buffering, running, following, download.active, download.error, download.done, download.total]);
  useEffect(() => {
    if (!shown) return;
    const read = () => {
      const stream = sceneFrames(runtime)?.stream;
      const { index, direction, fps } = usePlayback.of(runtime).getState();
      if (stream) setReading({ share: waitProgress(stream, index, direction, fps), perSecond: stream.downloadRate() });
    };
    read();
    const timer = setInterval(read, 250);
    return () => clearInterval(timer);
  }, [shown, runtime]);
  useEffect(() => {
    if (pinned) (card.current?.querySelector<HTMLButtonElement>("button") ?? card.current)?.focus();
  }, [pinned]);
  useEffect(() => {
    if (!listed) return;
    const dismiss = (event: PointerEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        event.stopPropagation(); close(true);
      } else if (!event.composedPath().includes(badge.current!) && !event.composedPath().includes(card.current!)) close();
    };
    const root = badge.current?.ownerDocument ?? document;
    root.addEventListener("pointerdown", dismiss, true);
    root.addEventListener("keydown", dismiss, true);
    window.addEventListener("resize", place);
    return () => {
      root.removeEventListener("pointerdown", dismiss, true);
      root.removeEventListener("keydown", dismiss, true);
      window.removeEventListener("resize", place);
    };
  }, [listed]);
  if (!showChrome) return null;
  const purposes: LoadingPurpose[] = [];
  if (buffering) purposes.push({ key: "view", said: loadingSaid(reading.share, reading.perSecond),
    ...(stream ? { progress: { done: reading.share * 100, total: 100 } } : {}) });
  if (download.active) {
    purposes.push({ key: "viewpoint", said: `Current viewpoint — ${download.viewTotal ? progressSaid(download.viewDone / download.viewTotal) : "preparing…"}` });
    purposes.push({ key: "cache", said: download.total ? loadingSaid(download.done / download.total, reading.perSecond).replace("Loading view", "All frames") : "Preparing cache…",
      ...(download.total ? { progress: { done: download.done, total: download.total } } : {}) });
  }
  if (running) purposes.push({ key: "search", said: "Searching cavities…" });
  if (following) purposes.push({ key: "cavities", said: progress
    ? `Cavities: ${progress.done} of ${progress.total} frames searched` : "Following cavities…",
    ...(progress ? { progress } : {}) });
  const measured = purposes.find((purpose) => purpose.progress && purpose.progress.total > 0)?.progress;
  const share = measured ? measured.done / measured.total : 0;
  const idle: LoadingPurpose = { key: "idle", said: download.error ? "Frame caching failed" : "Loading complete" };
  if (download.error) {
    if (download.total) idle.progress = { done: download.done, total: download.total };
  } else idle.progress = { done: 1, total: 1 };
  return (
    <Appearing shown={shown}>
      <button ref={badge} type="button" aria-label={purposes.map((purpose) => purpose.said).join("; ") || "Loading details"} aria-haspopup="dialog" aria-expanded={listed}
        aria-controls={listed ? id : undefined}
        onPointerEnter={enter} onPointerLeave={leave} onFocus={() => { if (!restoring.current) enter(); }} onBlur={leave}
        onClick={() => { place(); setPinned((was) => !was); if (pinned) setHovered(false); }}
        style={{ height: 36, width: 36 }} className={`icon-btn buffering-badge ${floating ? "glass" : ""}`}
        data-buffering={shown ? "" : undefined} data-progress={share.toFixed(5)} data-view-progress={download.viewTotal ? (download.viewDone / download.viewTotal).toFixed(5) : undefined}>
        <LoadingSpinner purposes={purposes.length ? purposes : [idle]} />
      </button>
      {listed && createPortal(
        <div ref={card} id={id} tabIndex={-1} role="dialog" aria-label="Loading details" className="effects-list effects-card buffering-popover"
          onPointerEnter={enter} onPointerLeave={leave} onFocus={enter} onBlur={leave}
          style={{ top: box.top, right: box.right, maxWidth: "calc(100vw - 16px)" }}>
          {purposes.map((purpose) => <div key={purpose.key} role="status" data-loading-purpose={purpose.key}
            className={`effects-line ${purpose.key === "viewpoint" ? "buffering-view-status" : "buffering-status"}`}>
            <span>{purpose.said}</span></div>)}
          {!purposes.length && !download.error && <div role="status" className="effects-line">Loading complete</div>}
          {download.error && <div role="alert" className="buffering-error">{download.error}</div>}
          {stream && <button type="button" className="effects-line effects-line-opens" onClick={download.active ? download.cancel : download.start}
            aria-description={download.active ? "Keep saved frames and the current playback state" : "Cache the current viewpoint, start playback, then cache the rest"}>
            {download.active ? <X size={14} aria-hidden /> : <Download size={14} aria-hidden />}
            <span>{download.active ? "Cancel caching" : "Cache all frames"}</span>
          </button>}
        </div>, portalHost(runtime))}
    </Appearing>
  );
}
