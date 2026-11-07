/**
 * What the open control says while a press is in flight, and after it fails.
 *
 * The press that opens a second window is slow and can fail, and neither of
 * those used to be visible: the button looked unpressed for as long as Python
 * took, and said nothing at all when the window it opened turned out to be
 * pointed at a port nothing forwarded. Both readings are now worn by the
 * control itself, so this checks the three of them — including that the failing
 * one carries instructions rather than a name for the trouble.
 *
 * The readings are taken as the store is driven, before vitest runs the
 * assertions: `check` is handed a value, not a way of getting one.
 */

import { check } from "./harness";
import { useOpening } from "../src/link/opening";

const opening = () => useOpening.getState();

opening().opened();
const fresh = opening();
check("a control nobody has pressed is idle", fresh.state === "idle");
check("and has nothing to advise", fresh.advice.length === 0);

opening().opening();
check("a press in flight reads as opening", opening().state === "opening");

opening().opened();
check("a press that opened a reachable window goes back to idle", opening().state === "idle");

opening().opening();
opening().unreachable(["Remove the forwarded port.", "Or run the ssh -L line."]);
const failed = opening();
check("an unreachable window says so", failed.state === "unreachable");
check("and keeps what to do about it", failed.advice.length === 2);

// A second press has to clear the last failure before it is judged, or the
// button reports the previous outcome while the new press is still in flight.
opening().opening();
const again = opening();
check("pressing again reads as opening rather than as the failure before it", again.state === "opening");
check("and drops the advice that failure carried", again.advice.length === 0);

opening().opened();
const recovered = opening();
check("a reachable window after a failure clears the failure", recovered.state === "idle");
check("and leaves no advice behind", recovered.advice.length === 0);
