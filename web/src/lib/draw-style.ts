import type { PartStyleDocument, SceneDocument, Settings } from "../types";
import { sizesFor, type DrawnSizes } from "./sizes";

/** Enough group identity to resolve every atom and bond draw setting. */
export interface StyledGroup {
  central: boolean;
  context: boolean;
  guest: boolean;
  part?: string;
}

/** The six fields a draw group consumes after inheritance is resolved. */
export interface DrawStyle extends DrawnSizes {
  opacity: number;
  periodicOpacity: number;
  fog: number;
}

/** The sparse style carried by one named part, when the group belongs to it. */
export function partStyle(document: SceneDocument, name?: string): PartStyleDocument | undefined {
  if (name === undefined) return undefined;
  return document.parts?.find((part) => part.name === name)?.style;
}

/** The one colour a part's atoms are drawn in, packed, or `undefined` to keep the element colours. */
export function partColor(document: SceneDocument, name?: string): number | undefined {
  const color = partStyle(document, name)?.color;
  return color === undefined ? undefined : parseInt(color.slice(1), 16);
}

/** Where a part sits in the paint order, or `undefined` if it is drawn in place. */
export function partStack(document: SceneDocument, name?: string): number | undefined {
  if (name === undefined) return undefined;
  return document.parts?.find((part) => part.name === name)?.stack;
}

/**
 * Resolve shared style, then the guest/framework shortcut, then a named part.
 *
 * A part is deliberately sparse: omitting `atomScale`, for example, keeps the
 * scale that the atom's guest/framework classification chose. Zero is an
 * explicit value throughout and is never treated as omission.
 */
export function drawStyleFor(
  settings: Settings,
  document: SceneDocument,
  group: Pick<StyledGroup, "guest" | "part">,
): DrawStyle {
  const sizes = sizesFor(settings, group.guest);
  const inherited: DrawStyle = {
    ...sizes,
    opacity: group.guest ? settings.guestOpacity : settings.frameworkOpacity,
    periodicOpacity: group.guest ? settings.periodicGuestOpacity : settings.periodicOpacity,
    fog: settings.fog,
  };
  const own = partStyle(document, group.part);
  if (!own) return inherited;
  return {
    radii: own.atomRadii ?? inherited.radii,
    scale: own.atomScale ?? inherited.scale,
    stick: own.stickRadius ?? inherited.stick,
    opacity: own.opacity ?? inherited.opacity,
    periodicOpacity: own.periodicOpacity ?? inherited.periodicOpacity,
    fog: own.fog ?? inherited.fog,
  };
}

/** The copy layer's multiplier, apart from the atom or bond's own opacity.
 *
 * A neighbouring cell fades by the framework or guest shortcut. A boundary copy
 * completes the cell under study rather than repeating it, so it answers to the
 * context layer's own opacity alone, framework and guest alike; whether guests
 * are drawn there at all is the layer's own switch. A part that names its own
 * periodic opacity still applies it to its copies of either kind.
 */
export function copyOpacity(
  settings: Settings,
  document: SceneDocument,
  group: StyledGroup,
): number {
  if (group.central) return 1;
  if (!group.context) return drawStyleFor(settings, document, group).periodicOpacity;
  const own = partStyle(document, group.part);
  return settings.periodicContextOpacity * (own?.periodicOpacity ?? 1);
}

/** The opacity actually drawn for one central, repeated, or context group. */
export function drawOpacity(
  settings: Settings,
  document: SceneDocument,
  group: StyledGroup,
): number {
  const style = drawStyleFor(settings, document, group);
  return style.opacity * copyOpacity(settings, document, group);
}
