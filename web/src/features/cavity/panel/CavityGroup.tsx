import { useEffect } from "react";
import { Eye, EyeOff } from "lucide-react";
import { ui, useScene } from "../../../feature/ui";
import type { CavityDocument, CavityOverride } from "../document";
import { changeMarks, markDrawn } from "../by-hand";
import { cavityStyle, markerColor } from "../marks";
import { CavityItem } from "./CavityItem";
import { useCavities } from "./context";

const { Appearance, Fold, IconButton, Tag, foldIsOpen } = ui;

/**
 * The cavities one symmetry group holds, and the settings that reach all of them.
 *
 * A group is what the labels already say — A1 and A2 are both group A, the same
 * void the cell repeats — so it is the unit somebody works in: a scene with
 * eight cavities in three groups is three decisions, not eight. It is also the
 * name Python takes in `cavity_groups`, so what is folded here is what can be
 * asked for there.
 *
 * The header is one line and stays one line: the group's tag carrying the name
 * Python takes, how many cavities it holds, the radius they share, and the eye
 * that draws them or does not. Hiding a group is the thing this list is worked
 * with, so it is the one control that never has to be asked for.
 *
 * It is a row and not a heading. Nothing captions it, nothing is written under
 * it to say what a symmetry group is, and it takes no title type of its own:
 * what tells it from the cavities beneath it is where it sits, not a second
 * design and not a subtitle the reader has to step over on every pass down the
 * list. Its tag stands on the same vertical rail as its members' tags — 24px
 * from the list's edge, which is this card's 4px, the fold's 12px chevron and
 * the 8px gap behind it, where a member reaches the same number by a different
 * sum — so changing a chevron or a gap on either row breaks the one column the
 * list is read down. `design.md` states both rules under the cavity list.
 *
 * How the group is drawn is the first line of its body — a swatch under the
 * group's own tag, in the group's own tag column, with the opacity track running
 * off it — and then a hairline, and then the members. It was a settings popover
 * before, which is one press too many for two settings and a surface of glass
 * laid over a list of glass; the pane it opened onto barely separated from the
 * rows behind it, and its contents overran a 224px card. Nothing here needs a
 * layer of its own: the group has a body, and this belongs in it.
 *
 * The group's controls write the same per-cavity overrides the rows below
 * write, so nothing new is stored, the scene reads them as it always did, and a
 * member can still be taken off its group's value afterwards. A disagreement is
 * not invented: the header shows the value the members share, or the first
 * one's, and setting it puts every member on that value. The eye reads as
 * hidden only when the whole group is, because a group with one marker still up
 * is a group you can see; while the markers are off, that is every group, and
 * any change made here draws them.
 */
export function CavityGroup({ name, cavities }: { name: string; cavities: CavityDocument[] }) {
  const { api } = useCavities();
  const id = `cavities.group.${name}`;
  const settings = useScene((state) => state.settings);
  const overrides = useScene((state) => state.cavityOverrides);
  const openFold = useScene((state) => state.openFold);
  const open = useScene((state) => foldIsOpen(state.folds, id));

  const document = useScene((state) => state.document);
  const styles = cavities.map((cavity) => cavityStyle(cavity, document, settings, overrides[cavity.label]));
  const color = shared(styles.map((style) => style.color)) ?? styles[0].color;
  // What the scene paints this group in, which is the colour above once the
  // palette filter has been over it. See `markerColor`.
  const drawn = markerColor(color, settings);
  const opacity = shared(styles.map((style) => style.opacity)) ?? styles[0].opacity;
  const hidden = !styles.some((style) => markDrawn(settings, style));
  const radius = shared(cavities.map((cavity) => cavity.radius.toFixed(2)));
  const labels = cavities.map((cavity) => cavity.label);

  function each(values: CavityOverride): void {
    changeMarks(api.scene, labels, values);
  }

  // The cavity whose page was just left has to be found again in the list, and
  // a folded group hides it. Opening on that rather than on every render leaves
  // a group the reader shut alone until one of its pages is opened again.
  const holdsOpen = useScene((state) => state.focus !== null && labels.includes(state.focus));
  useEffect(() => {
    if (holdsOpen) openFold(id);
  }, [holdsOpen, id, openFold]);

  return (
    <div
      data-cavity-group={name}
      data-open={open}
      className={`rounded-lg px-1 transition-colors duration-200 ${
        open ? "bg-whisper" : ""
      }`}
    >
      <Fold
        id={id}
        flush
        summary={
          // The group's own tag, in the members' tag column, so a group and the
          // cavities under it are read down one edge rather than two. It is the
          // same tag they carry, saying the name Python takes — `A`, where the
          // cavities under it say `A1` and `A2` — and what tells the two apart is
          // where they sit, not a second design.
          <span className="flex min-w-0 items-center gap-2.5">
            <Tag
              label={name}
              color={drawn}
              hidden={hidden}
              ariaLabel={hidden ? `Group ${name}, hidden` : `Group ${name}`}
            />
            <span className="font-mono text-[11px] tabular-nums">×{cavities.length}</span>
          </span>
        }
        value={radius ? `${radius} Å` : undefined}
        control={
          <IconButton
            title={hidden ? `Show group ${name}` : `Hide group ${name}`}
            onClick={() => each({ hidden: !hidden })}
            size={28}
          >
            {hidden ? (
              <EyeOff size={14} strokeWidth={1.75} />
            ) : (
              <Eye size={14} strokeWidth={1.75} />
            )}
          </IconButton>
        }
      >
        {/* Indented onto the tag column, so the swatch lands directly under the
            group's own tag and reads as that tag without its name on it, and
            stopped on the eye's drawn edge rather than on its button box. */}
        <div className="pr-[7px] pl-5">
          <Appearance
            name={`Group ${name}`}
            color={color}
            drawn={drawn}
            opacity={opacity}
            onColor={(value) => each({ color: value })}
            onOpacity={(value) => each({ opacity: value })}
          />
        </div>
        {/* One hairline, so a column of squares does not read as one list: above
            it is the group being set, below it are the cavities it holds. */}
        <div data-cavity-list className="grid gap-0.5 border-t border-line-soft pt-1.5">
          {cavities.map((cavity) => (
            <CavityItem key={cavity.index} cavity={cavity} showRadius={!radius} nested />
          ))}
        </div>
      </Fold>
    </div>
  );
}

/** The one value every member carries, or nothing when they disagree. */
function shared<T>(values: T[]): T | undefined {
  const [first] = values;
  return values.every((value) => value === first) ? first : undefined;
}
