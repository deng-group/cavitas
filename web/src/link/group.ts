import { createStore, type StoreApi } from "zustand/vanilla";
import { clockTime, readMotion, type Motion } from "../shell/clock";
import { CAMERA_CHANNELS, type CameraChannel } from "../shell/protocol";
import { startPlayback, type PlaybackMode } from "../state/playback-mode";
import type { AxisName } from "../document/structure-types";
import { groupTransport, type GroupTransport } from "./group-channel";
import type { GroupChannel, GroupReading, LinkGroup, LinkMessage } from "./protocol";

/**
 * One page's place in a link group: the playhead and the camera link a split's shell owns, kept alike across separate
 * pages (`spec/split/link-groups.md`).
 *
 * A split's shell holds one motion and one last view for every pane in its document. A group has no such document, so
 * every page holds the group's motion and last view itself, and says each change on the group's line: the same
 * `motion` and `view` messages a split page says to its synchronized window. A page that opens asks where the group
 * stands and takes the first answer, so it opens on the group's frame and camera.
 */

/** How long a page that opened waits for an answer before it starts the group itself. */
const JOIN_WAIT = 250;

export interface GroupStanding {
  motion: Motion;
  fps: number;
  channels: GroupChannel[];
  /** The longest page's frames: the playhead's length, as a split's rail is its longest pane's. */
  rail: number;
  /** How many pages with a structure are in the group, this one included. */
  pages: number;
  /** Whether this page has heard where the group stands, or started it. */
  joined: boolean;
}

/** What the page does with what the group says. */
export interface GroupHooks {
  motion?(motion: Motion): void;
  view?(view: number[], channels: CameraChannel[]): void;
  look?(at: "home" | AxisName): void;
}

/** A hand on the group's playhead, from a page's own controls or the control page's. */
export interface GroupHand {
  play(playing: boolean): void;
  retime(fps: number, mode?: PlaybackMode): void;
  to(at: number): void;
  release(): void;
  step(at: number): void;
}

export interface GroupSession {
  store: StoreApi<GroupStanding>;
  hand: GroupHand;
  /** A view this page's own hand made. */
  view(view: number[]): void;
  /** This page's opening view, which the group takes only if no page answered with one: never said. */
  opening(view: number[]): void;
  bond(channels: GroupChannel[]): void;
  look(at: "home" | AxisName): void;
  close(): void;
}

/** The scope a page joins under: the host's `link_scope` in the page's address before the export's own. */
export function groupScope(group: LinkGroup): string {
  return new URLSearchParams(location.search).get("link_scope") ?? group.scope ?? "";
}

export function cameraOf(channels: readonly GroupChannel[]): CameraChannel[] {
  return CAMERA_CHANNELS.filter((channel) => channels.includes(channel));
}

/**
 * Join `group` as a page of `count` frames, or as a control page (`count` null), standing at frame `at` until the
 * group says otherwise. `fps` and `mode` are how this page plays when it starts the playhead.
 */
export function joinGroup(group: LinkGroup, own: { count: number | null; at?: number; fps: number; mode?: PlaybackMode }, hooks: GroupHooks = {}): GroupSession {
  const counts: Record<string, number> = {};
  const store = createStore<GroupStanding>(() => ({
    motion: { kind: "still", at: own.at ?? 0 },
    fps: own.fps,
    channels: [...group.channels],
    rail: Math.max(1, own.count ?? 1),
    pages: own.count === null ? 0 : 1,
    joined: false,
  }));
  let mode: PlaybackMode = own.mode ?? "loop";
  let lastView: number[] | null = null;
  let viewHeard = false;
  let transport: GroupTransport;

  const tally = () => {
    const all = Object.values(counts).concat(own.count === null ? [] : [own.count]);
    store.setState({ rail: Math.max(1, ...all), pages: all.length });
  };
  const sharing = (channel: GroupChannel) => store.getState().channels.includes(channel);

  /** Take a motion: draw it here, and say it unless it was heard. */
  function move(motion: Motion, say: boolean): void {
    store.setState({ motion, ...(motion.kind === "play" ? { fps: motion.clock.fps } : {}) });
    hooks.motion?.(motion);
    if (say && sharing("playhead")) transport.send({ kind: "motion", motion });
  }

  const standing = () => readMotion(store.getState().motion, clockTime());
  const last = () => store.getState().rail - 1;
  const clamp = (at: number) => Math.max(0, Math.min(last(), at));

  function playFrom(index: number, direction: 1 | -1, phase: number, fps: number, since = clockTime()): void {
    move({ kind: "play", clock: { since, index, phase, direction, mode, count: store.getState().rail, fps } }, true);
  }

  const hand: GroupHand = {
    play(playing) {
      const place = standing();
      if (!playing) {
        move({ kind: "still", at: place.play ? place.play.index : Math.round(place.at) }, true);
        return;
      }
      const start = startPlayback(Math.round(place.at), 1, mode, store.getState().rail);
      if (start.playing) playFrom(start.index, start.direction, 0, store.getState().fps);
    },
    retime(fps, next) {
      mode = next ?? mode;
      store.setState({ fps });
      const place = standing();
      if (place.play?.playing) playFrom(place.play.index, place.play.direction, place.play.phase, fps);
    },
    to: (at) => move({ kind: "still", at: clamp(at) }, true),
    release: () => move({ kind: "still", at: clamp(Math.round(standing().at)) }, true),
    step: (at) => move({ kind: "still", at: clamp(at) }, true),
  };

  function reading(): GroupReading {
    const { motion, fps, channels } = store.getState();
    const all = { ...counts };
    if (own.count !== null) all[transport.member] = own.count;
    return { motion, fps, view: lastView, channels, counts: all };
  }

  function receive(message: LinkMessage, from: string): void {
    switch (message.kind) {
      case "join":
        if (message.count !== null) counts[from] = message.count;
        tally();
        if (store.getState().joined) transport.send({ kind: "reading", to: from, reading: reading() });
        break;
      case "reading": {
        if (message.to !== transport.member) break;
        Object.assign(counts, message.reading.counts);
        tally();
        const first = !store.getState().joined;
        if (first) {
          store.setState({ joined: true, channels: message.reading.channels, fps: message.reading.fps });
          if (sharing("playhead")) move(message.reading.motion, false);
        }
        if (!viewHeard && message.reading.view) {
          viewHeard = true;
          lastView = message.reading.view;
          hooks.view?.(message.reading.view, cameraOf(store.getState().channels));
        }
        break;
      }
      case "closing":
        delete counts[from];
        tally();
        break;
      case "motion":
        if (sharing("playhead")) move(message.motion, false);
        break;
      case "view":
        lastView = message.view;
        viewHeard = true;
        if (cameraOf(store.getState().channels).length > 0) hooks.view?.(message.view, cameraOf(store.getState().channels));
        break;
      case "channels":
        store.setState({ channels: message.channels });
        break;
      case "look":
        hooks.look?.(message.at);
        break;
    }
  }

  transport = groupTransport(group.name, groupScope(group), receive);
  hooks.motion?.(store.getState().motion);
  transport.send({ kind: "join", count: own.count });
  const waiting = window.setTimeout(() => store.setState({ joined: true }), JOIN_WAIT);

  return {
    store,
    hand,
    view(view) {
      lastView = view;
      viewHeard = true;
      if (cameraOf(store.getState().channels).length > 0) transport.send({ kind: "view", pane: 0, view });
    },
    opening(view) {
      if (!viewHeard) lastView = view;
    },
    bond(channels) {
      store.setState({ channels });
      transport.send({ kind: "channels", channels });
    },
    look(at) {
      hooks.look?.(at);
      transport.send({ kind: "look", at });
    },
    close() {
      window.clearTimeout(waiting);
      transport.close();
    },
  };
}
