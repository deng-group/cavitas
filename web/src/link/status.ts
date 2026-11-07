import { create } from "zustand";

/**
 * Whether the other copy of this viewer can still be reached.
 *
 * This exists for the linked window rather than for the source. The window has
 * no use for a button that opens a window — it is the window — and it does have
 * a question the source does not: whether what is on screen is still being kept
 * in step with the notebook, or whether it is a picture of a moment that has
 * passed. Nothing else in the application can answer that. The transports can,
 * so they report here and one indicator reads it.
 *
 * `waiting` rather than `broken` is the honest reading of a link that has gone
 * quiet. An event stream reconnects by itself, a laptop that slept comes back,
 * and a forwarded port blinks; announcing failure the moment a packet is late
 * would be wrong most of the times it was said. `closed` is said only when this
 * page has itself stopped listening.
 */
export type LinkHealth = "live" | "waiting" | "closed";

interface LinkStatusState {
  health: LinkHealth;
  /**
   * Whether the peer itself has been heard from, not merely the transport.
   *
   * A connection to the session proves the session is there. It does not prove
   * anybody is on the other end of it, which is the difference between a window
   * that is linked and one that is merely served.
   */
  heard: boolean;
  report(health: LinkHealth): void;
  heardFromPeer(): void;
  peerGone(): void;
}

export const useLinkStatus = create<LinkStatusState>((set) => ({
  health: "closed",
  heard: false,
  report: (health) => set(health === "closed" ? { health, heard: false } : { health }),
  heardFromPeer: () => set({ heard: true }),
  peerGone: () => set({ heard: false }),
}));

/** Report from a transport, which is not a React component and holds no hook. */
export function reportLinkHealth(health: LinkHealth): void {
  useLinkStatus.getState().report(health);
}

/** Note that something arrived from the far end, whatever it was. */
export function notePeerHeard(): void {
  if (!useLinkStatus.getState().heard) useLinkStatus.getState().heardFromPeer();
}

/** Note that the far end said goodbye, without giving up the transport itself. */
export function notePeerGone(): void {
  useLinkStatus.getState().peerGone();
}
