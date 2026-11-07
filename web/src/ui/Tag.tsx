import { readableInk, TAG_ABSENT } from "../lib/color";

/**
 * A name in the scene's own colour: one shape, one weight, one ink.
 *
 * A cavity used to arrive in the panel as two things — a coloured dot, then its
 * label in body ink — and a group as a third arrangement of the same two. Three
 * kinds of mark down one column is a column that has to be re-read at every
 * line. There is one mark now, and only what is written on it changes: `A` over
 * the group, `A1` and `A2` on the cavities inside it, the same strings Python
 * labels them with and the scene stamps on the markers themselves.
 *
 * It is drawn in SVG because a tag is geometry, not a paragraph: the rectangle,
 * its corner and its text sit on one grid against a fixed monospaced advance,
 * so tags of different labels are the same shape, share a baseline, and do not
 * shift by a subpixel as the row around them grows.
 *
 * The shape is a square, and stays one for as long as the name fits in it: `A`
 * and `A1` and `B6` — which is very nearly every label a cell produces — are
 * all the same 22px chip, so the column reads as one straight edge of identical
 * marks rather than as a ragged run of pills. It grows into a rectangle only
 * when a third character will not fit, and then only by that character's width.
 *
 * The fill is the colour the scene actually paints that cavity — its own, an
 * override if it has one, and then the palette filter over whichever of the two
 * it is. Ink flips between white and near-black when contrast requires it, just
 * as the badge in the 3D scene does, so changing a cavity never leaves its panel
 * tag behind. A cavity that is not being drawn keeps the shape and loses the
 * colour.
 */
export function Tag({
  label,
  color,
  hidden = false,
  ariaLabel,
}: {
  label: string;
  color: string;
  hidden?: boolean;
  /** What a reader who cannot see the tag hears instead. */
  ariaLabel?: string;
}) {
  const text = label || "—";
  const width = Math.max(SIDE, 2 * PAD + text.length * ADVANCE);
  return (
    <svg
      role="img"
      aria-label={ariaLabel ?? text}
      width={width}
      height={SIDE}
      viewBox={`0 0 ${width} ${SIDE}`}
      className="block shrink-0"
    >
      <rect
        width={width}
        height={SIDE}
        rx={RADIUS}
        fill={hidden ? TAG_ABSENT : color}
        className="transition-[fill] duration-200"
      />
      <text
        x={width / 2}
        y={SIDE / 2}
        textAnchor="middle"
        dominantBaseline="central"
        fill={hidden ? "#ffffff" : readableInk(color)}
        fontFamily="var(--font-mono)"
        fontSize={FONT}
        fontWeight={600}
        letterSpacing="0.01em"
      >
        {text}
      </text>
    </svg>
  );
}

/** The square a tag is, and the height it keeps once a long name widens it. */
const SIDE = 22;
/**
 * A seventh of the side, which is the corner an icon of this size is cut with:
 * enough to read as drawn rather than as clipped, and short of the pill that
 * every control in this panel already is.
 */
const RADIUS = 7;
const FONT = 11;
/** One character of the panel's mono stack at 11px. */
const ADVANCE = 6.7;
/** What a third character has to clear before the square becomes a rectangle. */
const PAD = 4;
