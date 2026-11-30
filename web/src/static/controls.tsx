import { useEffect, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { Button, Slider, Toggle } from "../ui/controls";
import { clockTime, readMotion } from "../shell/clock";
import { joinGroup, type GroupSession } from "../link/group";
import { GROUP_CHANNELS, type GroupChannel, type LinkGroup } from "../link/protocol";

/**
 * The control page of a link group (`cavitas.Controls`, `spec/split/link-groups.md`): no structure, only the group's
 * playhead, its camera turned home or down a lattice vector, and one switch a channel, for every page of the group.
 */

const LABELS: Record<GroupChannel, string> = { rotation: "Rotation", pan: "Pan", zoom: "Zoom", playhead: "Playhead" };
const LOOKS = [["home", "Reset view"], ["a", "Down a"], ["b", "Down b"], ["c", "Down c"]] as const;

function useStanding(session: GroupSession) {
  return useSyncExternalStore(session.store.subscribe, session.store.getState);
}

/** Where the group's playhead stands, read on every animation frame while it moves. */
function usePlayhead(session: GroupSession): { at: number; playing: boolean } {
  const { motion } = useStanding(session);
  const read = () => {
    const place = readMotion(motion, clockTime());
    return { at: place.play ? place.play.index : place.at, playing: Boolean(place.play?.playing) };
  };
  const [shown, setShown] = useState(read);
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const now = read();
      setShown((was) => (was.at === now.at && was.playing === now.playing ? was : now));
      if (!readMotion(motion, clockTime()).settled) frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [motion]);
  return shown;
}

function GroupControls({ session, name }: { session: GroupSession; name: string }) {
  const { channels, rail, pages, fps } = useStanding(session);
  const { at, playing } = usePlayhead(session);
  const bonded = (channel: GroupChannel) => channels.includes(channel);
  const bond = (channel: GroupChannel, on: boolean) =>
    session.bond(GROUP_CHANNELS.filter((each) => (each === channel ? on : bonded(each))));
  return (
    <main className="grid min-h-full content-start gap-4 bg-canvas p-4 text-[13px] text-ink" aria-label={`Controls of ${name}`}>
      <header className="flex items-baseline justify-between gap-3">
        <h1 className="font-semibold">{name}</h1>
        <span className="text-ink-muted" data-pages={pages}>{pages === 1 ? "1 page" : `${pages} pages`}</span>
      </header>
      <section className="flex items-center gap-3" aria-label="Playhead">
        <Button variant="solid" onClick={() => session.hand.play(!playing)}>{playing ? "Pause" : "Play"}</Button>
        <div className="flex flex-1 items-center gap-3" onPointerUp={() => session.hand.release()}>
          <Slider value={Math.round(at)} min={0} max={Math.max(1, rail - 1)} step={1} ariaLabel="Frame" className="flex-1"
            onChange={(value) => session.hand.to(value)} />
        </div>
        <span className="tabular-nums text-ink-muted" data-frame={Math.round(at)} data-count={rail}>{Math.round(at) + 1} / {rail}</span>
      </section>
      <section className="flex items-center gap-3" aria-label="Rate">
        <span className="w-20 text-ink-muted">Frames/s</span>
        <Slider value={fps} min={1} max={60} step={1} ariaLabel="Frames per second" className="flex-1" onChange={(value) => session.hand.retime(value)} />
        <span className="w-8 text-right tabular-nums" data-fps={fps}>{fps}</span>
      </section>
      <section className="flex flex-wrap gap-2" aria-label="Camera">
        {LOOKS.map(([at, label]) => (
          <Button key={at} variant="outline" onClick={() => session.look(at)}>{label}</Button>
        ))}
      </section>
      <section className="grid grid-cols-2 gap-x-6 gap-y-2" aria-label="Bonded">
        {GROUP_CHANNELS.map((channel) => (
          <label key={channel} className="flex items-center justify-between gap-3">
            <span>{LABELS[channel]}</span>
            <Toggle checked={bonded(channel)} ariaLabel={`Bond ${LABELS[channel].toLowerCase()}`} onChange={(on) => bond(channel, on)} />
          </label>
        ))}
      </section>
    </main>
  );
}

/** Mount the control page of `group` in `host`. */
export function mountControls(host: HTMLElement, group: LinkGroup): GroupSession {
  const session = joinGroup(group, { count: null, fps: 12 });
  createRoot(host).render(<GroupControls session={session} name={group.name} />);
  window.addEventListener("pagehide", () => session.close(), { once: true });
  return session;
}
