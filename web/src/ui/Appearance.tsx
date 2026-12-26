import { ColorField, Slider } from "./controls";
import { NumberField } from "./NumberField";

/**
 * How a mark is drawn — its colour and how solid it is — as one unlabelled line.
 *
 * The two settings are one question, so they are one control. Split across two
 * labelled rows they cost four lines and read as two unrelated decisions; a
 * "Colour" label beside a colour and an "Opacity" label beside a track were both
 * saying what the control beneath them already says, and the panel's own rule is
 * to say a thing where it is read rather than above it. A triplet's tracks carry
 * no captions for exactly this reason.
 *
 * The swatch is the `Tag`'s square at the `Tag`'s size, so the line opens with
 * the same mark the row above it wears. That is what says whose appearance this
 * is, and it is why the control needs no title of its own: under a group's tag
 * it is the group's colour, and inside a cavity's body it is the cavity's.
 *
 * One shape at both levels is deliberate. A group and a cavity are set the same
 * way and therefore look the same way; what tells them apart is where the line
 * sits, not a second design.
 */
export function Appearance({
  name,
  color,
  opacity,
  drawn,
  onColor,
  onOpacity,
}: {
  /** What a screen reader hears in place of the missing labels. */
  name: string;
  color: string;
  opacity: number;
  /** The colour the scene actually draws, when the palette filter has moved it. */
  drawn?: string;
  onColor(value: string): void;
  onOpacity(value: number): void;
}) {
  return (
    <div className="touch-row flex min-h-8 items-center gap-2.5">
      <ColorField value={color} swatch={drawn} onChange={onColor} ariaLabel={`${name} colour`} />
      <Slider
        value={opacity}
        onChange={onOpacity}
        ariaLabel={`${name} opacity`}
        className="min-w-0 flex-1"
      />
      <NumberField
        value={opacity}
        onChange={onOpacity}
        min={0}
        max={1}
        decimals={2}
        ariaLabel={`${name} opacity, as a number`}
        className="w-[4.25rem] shrink-0 py-1 text-right text-[12px]"
      />
    </div>
  );
}
