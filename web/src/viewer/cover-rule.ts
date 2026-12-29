/** The share of the viewer's width a floating card (the panel, or the list) may take; a wider card covers the viewer. */
export const CARD_SHARE_OF_WIDTH = 0.45;

/** The share of the viewer's height a floating card may need; a taller need covers the viewer. */
export const CARD_SHARE_OF_HEIGHT = 0.85;

/** The height a floating card needs: the panel's home, its header, four rows of sections and the frame card's button, within the inset. */
export const CARD_HEIGHT = 362;

/**
 * Whether a viewer `width` by `height` pixels opens its panel and its list as the whole viewer rather than as floating cards `cardWidth` wide.
 *
 * A surface is a floating card or the whole viewer, never in between: a card that would take more than `CARD_SHARE_OF_WIDTH` of the width, or need more than `CARD_SHARE_OF_HEIGHT` of the height, covers the viewer instead.
 */
export function covers(width: number, height: number, cardWidth: number): boolean {
  if (width <= 0 || height <= 0) return false;
  return cardWidth > width * CARD_SHARE_OF_WIDTH || CARD_HEIGHT > height * CARD_SHARE_OF_HEIGHT;
}

/** The least height of a viewer whose surfaces open as a drawer; in a lower one half the height holds no page, and they cover it. */
export const DRAWER_VIEWER_HEIGHT = 400;

/** The least height a drawer rests at: its grip, the panel's header and two rows. */
export const DRAWER_LEAST = 160;

/** A drawer let go lower than this is shut. */
export const DRAWER_SHUT = 110;

/** What a drawer pulled all the way up leaves of the viewer's top: the corner rows of buttons. */
export const DRAWER_CLEARANCE = 64;

/** The share of the viewer's height a drawer opens at, until a hand drags it. */
export const DRAWER_SHARE = 0.5;

/** The scene left above a drawer under which the playhead and the axis key stand down: they would meet the corner rows. */
export const DRAWER_SCENE_LEAST = 240;

/** How a viewer's panel and list open: a floating card beside the scene, a drawer along its foot, or the whole viewer. */
export type Fit = "card" | "drawer" | "whole";

/** Where a floating card does not fit (`covers`) for want of width, the surfaces are a drawer, with the scene above it; for want of height, the whole viewer. */
export function fitOf(width: number, height: number, cardWidth: number): Fit {
  if (!covers(width, height, cardWidth)) return "card";
  return cardWidth > width * CARD_SHARE_OF_WIDTH && height >= DRAWER_VIEWER_HEIGHT ? "drawer" : "whole";
}

/** The highest a drawer can be pulled in a viewer `viewerHeight` tall. */
export function drawerMost(viewerHeight: number): number {
  return Math.max(DRAWER_LEAST, viewerHeight - DRAWER_CLEARANCE);
}

/** The height a drawer rests at for the share of the viewer it was left at. */
export function drawerHeight(viewerHeight: number, share: number): number {
  return Math.round(Math.min(drawerMost(viewerHeight), Math.max(DRAWER_LEAST, viewerHeight * share)));
}

/** The width the list opens at: the frame strip's, until a hand drags it. */
export const LIST_WIDTH = 328;

/**
 * Which surfaces may stand open without a hand or a caller having asked: only those that float beside the structure (`covers`), so a viewer never opens on its controls with no structure in sight. The list comes first, since a set is what somebody arrived for, and the panel is judged in the width the list leaves. `listWidth` is 0 where there is no list, and a viewer not laid out yet has no room.
 */
export function roomBeside(width: number, height: number, panelWidth: number, listWidth: number): { list: boolean; panel: boolean } {
  const list = width > 0 && height > 0 && !covers(width, height, Math.max(panelWidth, listWidth));
  return { list, panel: list && !covers(width - listWidth, height, panelWidth) };
}
