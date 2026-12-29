/** The gap kept between the list's row and the panel's button. */
const CLEARANCE = 8;

/** What stands along the top of a lone viewer, in CSS pixels. */
export interface CornerRow {
  /** From the viewer's edge to the first button, on either side. */
  inset: number;
  gap: number;
  /** The panel's button, and each badge's slot beside it. */
  button: number;
  /** The list's button, 0 where there is none. */
  list: number;
  /** The rest of the row in the order it is put away: the frame arrows, the window's control, the transport; 0 where there is none. */
  pieces: readonly number[];
}

/** The badges that come and go beside the panel's button: the loading ring and the effects in force. */
const BADGES = 2;

/**
 * How the row and the panel's button share the top of a viewer `width` wide, always on one line: `stacked` puts the badges under the panel's button, and `folded` is how many of the row's pieces are put away where even that is too narrow.
 *
 * Room is kept for both badges whether or not either is shown, so the answer turns on the width alone and no button moves as a badge arrives while a run loads or plays.
 */
export function cornerRoom(width: number, row: CornerRow): { stacked: boolean; folded: number } {
  const needs = (folded: number): number => {
    let across = row.inset * 2 + CLEARANCE + row.button;
    for (const piece of [row.list, ...row.pieces.slice(folded)]) if (piece > 0) across += piece + row.gap;
    return across - row.gap;
  };
  let folded = 0;
  while (folded < row.pieces.length && needs(folded) > width) folded += 1;
  return { stacked: needs(0) + BADGES * (row.button + row.gap) > width, folded };
}
