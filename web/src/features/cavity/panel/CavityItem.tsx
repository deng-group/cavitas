import { Eye, EyeOff } from "lucide-react";
import { ui, useScene } from "../../../feature/ui";
import type { CavityDocument } from "../document";
import { changeMarks, markDrawn } from "../by-hand";
import { cavityStyle, markerColor } from "../marks";
import { useCavities } from "./context";

const { Badge, IconButton, PageRow, Tag } = ui;

/**
 * One cavity: what it is, and the way into changing it.
 *
 * The row alone answers the question the list is usually opened for — which
 * cavities are filled, and how big each one is — and its eye is the one thing
 * the list is worked with. Everything else about a cavity, how it is drawn and
 * the pose of whatever sits in it, is on its own page, which a press on the row
 * opens. Its coordinates and its symmetry group are in the scene document and
 * not here; the panel is a set of controls, not a report.
 */
export function CavityItem({
  cavity,
  showRadius = true,
  nested = false,
}: {
  cavity: CavityDocument;
  /**
   * Off when the line above already says it. Symmetry-equivalent cavities are
   * the same void repeated, so a group states its radius once on its own line
   * rather than printing the identical number down every row under it.
   */
  showRadius?: boolean;
  /** Align this member's tag with the symmetry-group tag above it. */
  nested?: boolean;
}) {
  const { api } = useCavities();
  const settings = useScene((state) => state.settings);
  const override = useScene((state) => state.cavityOverrides[cavity.label]);
  const openItem = useScene((state) => state.openItem);
  const hasGuest = useScene((state) =>
    state.document.guests.some((guest) => guest.label === cavity.label),
  );

  const document = useScene((state) => state.document);
  const style = cavityStyle(cavity, document, settings, override);
  const hidden = !markDrawn(settings, style);
  // The tag names a marker in the scene, so it wears the colour that marker is
  // actually painted in rather than the one it was set to. The two differ only
  // once the palette filter is off full.
  const drawn = markerColor(style.color, settings);

  return (
    <PageRow
      onOpen={() => openItem(cavity.label)}
      nested={nested}
      label={hasGuest ? `Open ${cavity.label} and its guest` : `Open ${cavity.label}`}
      summary={
        <>
          {/* The badge the scene stamps on this cavity's marker, so the row and
              the marker are found by the same mark. */}
          <Tag
            label={cavity.label}
            color={drawn}
            hidden={hidden}
            ariaLabel={hidden ? `${cavity.label}, hidden` : cavity.label}
          />
          {showRadius && (
            <span className="font-mono text-[11px] tabular-nums text-ink-faint">
              {cavity.radius.toFixed(2)} Å
            </span>
          )}
          {/* A chip is only worth the room when it says something, and an
              empty cavity is the ordinary case. It is the hairline weight, not
              the filled one: the row already carries a filled pill — its tag —
              and a second one beside it would make every occupied cavity a
              contest between the thing's name and one fact about it. */}
          <span className="ml-auto flex items-center gap-1.5">
            {hasGuest && <Badge tone="outline">Guest</Badge>}
          </span>
        </>
      }
      aside={
        <span className="flex items-center gap-0.5">
          <IconButton
            title={hidden ? `Show ${cavity.label}` : `Hide ${cavity.label}`}
            onClick={() => changeMarks(api.scene, [cavity.label], { hidden: !hidden })}
            size={28}
          >
            {hidden ? (
              <EyeOff size={14} strokeWidth={1.75} />
            ) : (
              <Eye size={14} strokeWidth={1.75} />
            )}
          </IconButton>
        </span>
      }
    />
  );
}
