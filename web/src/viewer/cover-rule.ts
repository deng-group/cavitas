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

/** The width the list opens at: the frame strip's, until a hand drags it. */
export const LIST_WIDTH = 328;

/**
 * Which surfaces may stand open without a hand or a caller having asked: only those that float beside the structure (`covers`), so a viewer never opens on its controls with no structure in sight. The list comes first, since a set is what somebody arrived for, and the panel is judged in the width the list leaves. `listWidth` is 0 where there is no list, and a viewer not laid out yet has no room.
 */
export function roomBeside(width: number, height: number, panelWidth: number, listWidth: number): { list: boolean; panel: boolean } {
  const list = width > 0 && height > 0 && !covers(width, height, Math.max(panelWidth, listWidth));
  return { list, panel: list && !covers(width - listWidth, height, panelWidth) };
}
