/**
 * Which parts are traced together, and which are traced apart.
 *
 * A part's edge is normally cut from that part's own union, so two parts drawn
 * over each other are outlined separately. That is right for two molecules and
 * wrong for a stack of trajectory layers: every layer of a trace overlaps every
 * other by construction, so outlining each one draws a nest of concentric rings
 * around whatever barely moved. An edge that names a group shares one stencil
 * bit with every other part naming it, which is one line around the union.
 *
 * The handout is pure, so it is checked here rather than in front of a renderer.
 */

import { check } from "./harness";
import { edgeBlends, silhouetteMarks } from "../src/viewer/gl/scene";

const edge = (group?: string) => ({
  color: "#ffffff",
  width: 0.06,
  through: true,
  opacity: 1,
  ...(group === undefined ? {} : { group }),
});

const part = (name: string, group?: string) =>
  ({ name, sites: [0], bonds: [], fingerprints: [], edge: edge(group) }) as never;

check("a part with no edge takes no bit", () => {
  const marks = silhouetteMarks([{ name: "quiet", sites: [0], bonds: [], fingerprints: [], edge: null }] as never);
  return marks.size === 0;
});

check("two ungrouped parts are traced apart", () => {
  const marks = silhouetteMarks([part("a"), part("b")]);
  return marks.get("a")!.mark !== marks.get("b")!.mark;
});

check("parts naming one group share a bit and keep their own spec", () => {
  const marks = silhouetteMarks([part("frame 1", "trace"), part("frame 2", "trace"), part("other")]);
  const first = marks.get("frame 1")!;
  const second = marks.get("frame 2")!;
  return (
    first.mark === second.mark &&
    marks.get("other")!.mark !== first.mark &&
    first.spec !== second.spec
  );
});

check("every bit is a single distinct bit of one byte", () => {
  const marks = silhouetteMarks([part("a"), part("b"), part("c")]);
  const bits = [...marks.values()].map((held) => held.mark);
  return (
    new Set(bits).size === bits.length &&
    bits.every((bit) => bit > 1 && bit < 256 && (bit & (bit - 1)) === 0)
  );
});

check("an eighth silhouette shares with the first, a group of any size does not", () => {
  const many = Array.from({ length: 8 }, (_unused, index) => part(`p${index}`));
  const bits = [...silhouetteMarks(many).values()].map((held) => held.mark);
  const grouped = Array.from({ length: 20 }, (_unused, index) => part(`g${index}`, "trace"));
  const shared = new Set([...silhouetteMarks(grouped).values()].map((held) => held.mark));
  return bits[7] === bits[0] && shared.size === 1;
});

check("a stacked layer's opaque edge stays in the opaque pass", () => {
  const stacked = { drawn: true, alpha: 1, stacked: true, resting: 1, forced: false };
  return !edgeBlends(stacked) && edgeBlends({ ...stacked, alpha: 0.5 });
});

check("an edge that is not a stacked layer's is blended as before", () => {
  const guest = { drawn: true, alpha: 1, stacked: false, resting: 1, forced: false };
  return edgeBlends(guest) && !edgeBlends({ ...guest, drawn: false });
});

check("a translucent group or a forced pass blends whatever the edge asks", () => {
  const layer = { drawn: true, alpha: 1, stacked: true, resting: 1, forced: false };
  return edgeBlends({ ...layer, resting: 0.4 }) && edgeBlends({ ...layer, forced: true });
});

/**
 * Whose body hides whose ink.
 *
 * Paint order settles a stack only where the later layer is drawn, and a layer's
 * fill is depth-tested against the structure while its edge is not. Two poses
 * both buried behind the same framework atom therefore paint no fill and two
 * edges, and the earlier pose's line is left lying across the later pose. The
 * cut mask is what closes that: a layer's edge reads the marks above it too.
 */
import { edgeCuts } from "../src/viewer/gl/scene";

check("a layer's edge is cut by itself and by every layer above it", () => {
  const cuts = edgeCuts([
    { name: "frame 0", mark: 0b0010, stack: 0 },
    { name: "frame 6", mark: 0b0100, stack: 1 },
    { name: "frame 12", mark: 0b1000, stack: 2 },
  ]);
  return (
    cuts.get("frame 0") === 0b1110 &&
    cuts.get("frame 6") === 0b1100 &&
    cuts.get("frame 12") === 0b1000
  );
});

check("a part that is not a stacked layer is cut by its own bit alone", () => {
  const cuts = edgeCuts([
    { name: "guest", mark: 0b0010 },
    { name: "frame 0", mark: 0b0100, stack: 0 },
    { name: "frame 6", mark: 0b1000, stack: 1 },
  ]);
  return cuts.get("guest") === 0b0010 && cuts.get("frame 0") === 0b1100;
});

check("a stacked layer is not cut by an unstacked part over it", () => {
  const cuts = edgeCuts([
    { name: "frame 0", mark: 0b0010, stack: 0 },
    { name: "other molecule", mark: 0b0100 },
  ]);
  return cuts.get("frame 0") === 0b0010;
});

check("layers sharing one bit cut to that bit, so a merged trace is unchanged", () => {
  const cuts = edgeCuts([
    { name: "frame 0", mark: 0b0010, stack: 0 },
    { name: "frame 6", mark: 0b0010, stack: 1 },
  ]);
  return cuts.get("frame 0") === 0b0010 && cuts.get("frame 6") === 0b0010;
});

/**
 * An edge does not outlive its body.
 *
 * A part is drawn several times over -- the cell under study, each lattice
 * repeat, the periodic context completing a face -- and a trace layer sets its
 * copies to nothing. The fill obeyed that and the edge did not, leaving a ring
 * of ink at the faces around a body that was never painted.
 */
import { edgeShows } from "../src/viewer/gl/scene";

check("a copy drawn at nothing is traced at nothing", () => {
  return !edgeShows({ inked: true, resting: 0 }) && edgeShows({ inked: true, resting: 1 });
});

check("a faded copy keeps its edge", () => edgeShows({ inked: true, resting: 0.2 }));

check("a group with no ink is never traced, whatever its strength", () => {
  return !edgeShows({ inked: false, resting: 1 });
});

/**
 * A pose's own atoms hide one another by depth.
 *
 * A stacked layer wrote no depth so that it never hid a later one, and its own atoms were then painted in order:
 * seen end-on, a CO2's far O covered its C. Drawn only where no later layer is marked, a layer shares no pixel with
 * the layers over it and may write depth.
 */
import { bodyCut } from "../src/viewer/gl/scene";

const poses = [
  { stack: 0, bit: 0b0010, marked: true, opacity: 1 },
  { stack: 1, bit: 0b0100, marked: true, opacity: 1 },
  { stack: 2, bit: 0b1000, marked: true, opacity: 1 },
];

check("a pose writes depth and is cut by every later pose", () => {
  const first = bodyCut(poses[0], poses);
  const last = bodyCut(poses[2], poses);
  return first.depth && first.cut === 0b1100 && last.depth && last.cut === 0;
});

check("a later pose drawn at nothing cuts nothing", () => {
  const layers = [...poses, { stack: 3, bit: 0b10000, marked: false, opacity: 0 }];
  const first = bodyCut(layers[0], layers);
  return first.depth && first.cut === 0b1100;
});

check("under an unmarked, merged or faded later layer a pose paints in order", () => {
  const unmarked = [poses[0], { ...poses[1], marked: false }];
  const merged = [poses[0], { ...poses[1], bit: poses[0].bit }];
  const faded = [poses[0], { ...poses[1], opacity: 0.4 }];
  return [unmarked, merged, faded].every((layers) => {
    const result = bodyCut(layers[0], layers);
    return !result.depth && result.cut === 0;
  });
});
