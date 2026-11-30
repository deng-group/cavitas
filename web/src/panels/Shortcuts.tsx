import { KEY } from "../lib/platform";
import { useScene } from "../state/store";
import { plainScrollIsPage } from "../viewer/wheel";
import type { Settings } from "../types";

const READING = { auto: "Zoom; a trackpad pans", zoom: "Zoom", pan: "Pan" } as const;

function mouse(settings: Settings): [string, string][] {
  const rows: [string, string][] = [
    ["Drag", "Rotate"],
    [KEY.rightDrag, "Pan"],
    ["Scroll", plainScrollIsPage(settings.plainScroll) ? "Scroll the page" : READING[settings.scroll]],
    [`${KEY.bypass} scroll`, settings.ctrlScroll === "zoom" ? "Zoom" : "Pan"],
  ];
  if (settings.altScroll === "fog") rows.push([`${KEY.fog} scroll`, "Depth fog"]);
  rows.push(
    ["Drag an axes ring", "Turn about that axis"],
    ["Shift drag a ring", "In fifteen degrees"],
    ["Click an axes arm", "Look along it"],
  );
  return rows;
}

const TOUCH: [string, string][] = [
  ["One finger", "Rotate"],
  ["Two fingers", "Pan"],
  ["Pinch", "Zoom"],
  ["Twist", "Roll"],
];

function trackpad(settings: Settings): [string, string][] {
  const page = plainScrollIsPage(settings.plainScroll);
  return [
    ["Two fingers", page ? "Scroll the page" : settings.scroll === "zoom" ? "Zoom" : "Pan"],
    ["Pinch", "Zoom"],
  ];
}

// `L` and the two arrows sit beside `P` rather than in a list of their own, so
// the split between the two edges of the window is legible here as well: `P`
// is the settings for what is on screen, `L` is the list of what could be.
// Arrow keys mean two things and always have — a focused number field steps its
// own value, because the window handler stands down on any focused field.
const KEYS: [string, string][] = [
  ["P", "Panel"],
  ["L", "List of structures"],
  ["W", "Edit the widgets"],
  ["← →", "Step the list"],
  ["Space", "Play or pause the frames"],
  ["F", "Fit all cells"],
  ["C", "Fit central cell"],
  ["X Y Z", "Look along an axis"],
  ["I", "Isometric"],
  ["← ↑ ↓ →", "Step a number, in a field"],
  ["Esc", "Close"],
];


/**
 * What the mouse, the trackpad, a finger and the keyboard do.
 *
 * It sits at the foot of the Interaction app, under the settings it reports, and
 * prints the bindings as they are set, in this keyboard's key names.
 *
 * The four devices are named because they no longer agree: two fingers pan on a
 * trackpad and zoom on nothing, a wheel zooms, and which of those a scroll turns
 * out to be is a guess the Two fingers setting above can settle; in a notebook
 * a plain scroll is the page's whichever it is. A twist is
 * listed for touch alone because a trackpad reports a scroll and a scale and
 * never an angle, so there is nothing there to read a roll from.
 */
export function Shortcuts() {
  const settings = useScene((state) => state.settings);
  const groups: [string, [string, string][]][] = [
    ["Mouse", mouse(settings)],
    ["Trackpad", trackpad(settings)],
    ["Touch", TOUCH],
    ["Keys", KEYS],
  ];
  return (
    <div className="grid gap-4 pt-1">
      {groups.map(([name, rows]) => (
        <div key={name} className="grid gap-1.5">
          <h4 className="text-[12px] font-semibold text-ink-muted">{name}</h4>
          <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1.5">
            {rows.map(([key, meaning]) => (
              <div key={key} className="contents">
                <dt className="font-mono text-[11px] text-ink-muted">{key}</dt>
                <dd className="text-[12px] text-ink">{meaning}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
  );
}
