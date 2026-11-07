/**
 * The modifier keys a gesture reads, by the keyboard under the hand.
 *
 * Zoom is the embedded map's binding on both systems: Ctrl + scroll on a PC,
 * ⌘ + scroll on a Mac. The fog takes the Alt key, which a Mac calls Option (⌥).
 * A pinch arrives as a scroll with Control held, on both (`spec/panel/shortcuts.md`).
 */

type Modified = { altKey: boolean; ctrlKey: boolean; metaKey: boolean };

export function isMac(platform: string = navigatorPlatform()): boolean {
  return /mac|iphone|ipad/i.test(platform);
}

function navigatorPlatform(): string {
  if (typeof navigator === "undefined") return "";
  const data = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  return data?.platform || navigator.platform || navigator.userAgent || "";
}

const MAC = isMac();

/** The key that lets a scroll reach an embedded scene: Ctrl on a PC (the Windows key too), ⌘ on a Mac. */
export function bypass(event: Modified, mac = MAC): boolean {
  return mac ? event.metaKey : event.ctrlKey || event.metaKey;
}

/** The fog's key: Alt on a PC, ⌥ on a Mac. */
export function fogKey(event: Modified): boolean {
  return event.altKey;
}

/**
 * Whether a scroll is a pinch, which always zooms. On a Mac, Control is held for a
 * pinch and never by a hand that wants anything else from a scroll. On a PC a pinch
 * and Ctrl + scroll are one event, told apart by whether a trackpad sent it.
 */
export function pinch(event: Modified, precise: boolean, mac = MAC): boolean {
  return event.ctrlKey && (mac || precise);
}

/** On a Mac, Control with the left button pans, as the right button does: a trackpad has no right drag of its own. */
export function panClick(event: Modified & { button: number }, mac = MAC): boolean {
  return mac && event.button === 0 && event.ctrlKey;
}

/** Key names as this keyboard prints them. */
export const KEY = MAC
  ? { bypass: "⌘", fog: "⌥", rightDrag: "Right or ⌃ drag" }
  : { bypass: "Ctrl", fog: "Alt", rightDrag: "Right drag" };
