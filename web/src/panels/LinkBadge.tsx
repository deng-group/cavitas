import { Link2, Link2Off, Unlink } from "lucide-react";
import { useLinkStatus, type LinkHealth } from "../link/status";

/**
 * Whether this window is still in step, in the slot the open button occupies.
 *
 * A linked window has no use for a control that opens a linked window. What it
 * needs in that place is the answer to the only question its position raises:
 * is what I am looking at still following the notebook, or is it a picture of a
 * moment that has passed? So the same slot, the same size and the same floating
 * treatment carry a reading instead of a press.
 *
 * It is deliberately not a button. There is nothing here to do — a dropped
 * stream is already being reopened by the browser, and a notebook that has gone
 * comes back when it comes back — and a control that looks pressable and does
 * nothing is worse than a label.
 */

/** What each state looks like and, more importantly, what it is called. */
function reading(health: LinkHealth, heard: boolean) {
  if (health === "closed") return { Icon: Link2Off, title: "Not linked to the notebook" };
  if (health === "waiting") return { Icon: Unlink, title: "Reconnecting to the notebook" };
  if (!heard) return { Icon: Unlink, title: "Waiting for the notebook" };
  return { Icon: Link2, title: "Linked to the notebook" };
}

export function LinkBadge({ className, floating }: { className: string; floating: boolean }) {
  const health = useLinkStatus((state) => state.health);
  const heard = useLinkStatus((state) => state.heard);
  const { Icon, title } = reading(health, heard);
  const settled = health === "live" && heard;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={title}
      data-health={settled ? "live" : health}
      style={{ height: 36, width: 36 }}
      className={`icon-btn link-badge ${className} ${floating ? "glass" : ""}`}
    >
      <Icon size={16} strokeWidth={1.75} aria-hidden />
    </div>
  );
}
