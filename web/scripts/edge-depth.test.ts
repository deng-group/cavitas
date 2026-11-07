/**
 * Which borders an `edge_through="parts"` scene cuts per pixel, which parts feed
 * the parts depth, where that depth is read, and the shader edit that reads it.
 *
 * Pure, so checked here rather than in front of a renderer; the picture itself
 * is checked by eye on a saved still.
 */

import { check } from "./harness";
import { cutByPartsDepth, depthWindow, feedsPartsDepth } from "../src/viewer/gl/edge-depth";
import { withPartsTest } from "../src/viewer/gl/parts-depth";

check("a \"parts\" border is cut per pixel", cutByPartsDepth({ through: "parts", stacked: false }));
check("a true border is not", !cutByPartsDepth({ through: true, stacked: false }));
check("a false border is not", !cutByPartsDepth({ through: false, stacked: false }));
check("a stacked \"parts\" border keeps its stated order", !cutByPartsDepth({ through: "parts", stacked: true }));

const edged = { edged: true, drawn: true, hidden: false, stacked: false };
check("a drawn edged part feeds the parts depth", feedsPartsDepth(edged));
check("a part with no edge does not", !feedsPartsDepth({ ...edged, edged: false }));
check("a copy drawn at nothing does not", !feedsPartsDepth({ ...edged, drawn: false }));
check("a hidden group does not", !feedsPartsDepth({ ...edged, hidden: true }));
check("a stacked layer does not", !feedsPartsDepth({ ...edged, stacked: true }));

const pane = depthWindow({ x: 120.4, y: 30, z: 640, w: 479.6 });
check("a pane is read at its own offset", pane[0] === 120 && pane[1] === 30);
check("and at its own size", pane[2] === 640 && pane[3] === 480);
const empty = depthWindow({ x: 0, y: 0, z: 0, w: 0 });
check("an empty viewport still reads one pixel", empty[2] === 1 && empty[3] === 1);

const shader = "void main() {\n  gl_FragDepth = clip.z / clip.w * 0.5 + 0.5;\n  fragment = vec4(1.0);\n}";
const edited = withPartsTest(shader);
check("the test is declared", edited.includes("uniform highp sampler2D partsDepth;"));
check(
  "and read straight after the fragment's own depth",
  edited.indexOf("texelFetch(partsDepth") > edited.indexOf("gl_FragDepth =") &&
    edited.indexOf("texelFetch(partsDepth") < edited.indexOf("fragment = vec4"),
);
let refused = false;
try {
  withPartsTest("void main() { fragment = vec4(1.0); }");
} catch {
  refused = true;
}
check("a shader writing no depth is refused rather than left untested", refused);
