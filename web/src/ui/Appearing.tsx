import { useRef, type ReactNode } from "react";

let arrivals = 0;

/**
 * A control that comes and goes in a corner's row of buttons.
 *
 * A corner's own buttons hold the slots nearest the corner and never move. What
 * comes and goes — a reading such as the fill badge, a button only one page has —
 * takes the next slot past them, in the order it arrived, so nothing already on
 * screen is pushed aside by something new. It grows into its slot and shrinks out
 * of it, so a control past one that leaves slides one slot in rather than jumping.
 * Its row is a `.corner-extras`, laid out from the corner outwards.
 */
export function Appearing({ shown = true, children }: { shown?: boolean; children: ReactNode }) {
  const arrival = useRef(0);
  const wasShown = useRef(false);
  if (shown && !wasShown.current) arrival.current = ++arrivals;
  wasShown.current = shown;
  return (
    <div className="appearing" data-away={shown ? undefined : ""} style={{ order: arrival.current }}>
      {children}
    </div>
  );
}
