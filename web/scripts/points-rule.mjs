// Copied unchanged from Research experiments/60_cavitas-million-atoms/laptop/proto10m-v7/js/check.js (sha256
// 27271d3bb0eba2f73393fefc658a33eed29c73da8dd82c632da89ea1c36e3f11): the prototype's colour bound and motion-aware
// rule, read by scripts/points-pictures.mjs.
/**
 * The exact and the approximate picture of one camera, compared pixel by pixel. Each picture carries, per pixel, the
 * projected centre of the atom it shows (exact positions for the exact picture; quantised ones, or the coarse
 * representative's, for the approximate one), its id, and how far inside that atom's silhouette the pixel centre
 * lies in device px.
 *
 * - idDiffer: pixels whose ids differ; of those, `centreWithin1px` / `centreBeyond1px` where both show an atom, and
 *   `exactOnly` / `approxOnly` where one shows background (the simple test).
 * - shiftPx: how far the same atom's projected centre moved between the pictures (the quantisation), max and p99.9.
 * - edgeFlips: differing pixels whose centre lies within `edgePx` of the front atom's silhouette in either picture,
 *   edgePx = max(0.02, 2 x the largest shift): a silhouette moved by the shift covers or uncovers exactly these.
 * - cutFlips: differing pixels whose front atom, in either picture, lies within 0.002 A of the cut plane (marked -1).
 * - unmatched (the bound): any other differing pixel whose atom, in either picture, has no pixel of the other
 *   picture's 3 x 3 neighbourhood showing an atom centred within one device pixel of it. Zero means every atom of
 *   either picture stands within one device pixel of where the other picture draws it.
 * - vanished / appeared: atoms the exact picture shows and the approximate one does not, and the reverse, with the
 *   largest such atom's pixel count in the picture that shows it (an atom showing only by a pixel whose silhouette
 *   edge the quantisation moved can flip; `poppedAtoms` counts those over one pixel).
 * - rgba: a histogram of each pixel's largest channel difference.
 */
const NO_ID = 0xffffffff;
const RGBA_BINS = [0, 2, 8, 32, 128, 255];
const MIN_EDGE_PX = 0.02;

export function comparePictures(exact, approx, examples = 8) {
  const { width: W, height: H } = exact;
  const ids = (picture) => new Uint32Array(picture.centre.buffer, picture.centre.byteOffset, picture.centre.length);
  const idE = ids(exact), idA = ids(approx);
  const cE = exact.centre, cA = approx.centre;
  const shifts = [];
  for (let p = 0; p < W * H; p += 1) {
    if (idE[4 * p + 2] !== NO_ID && idE[4 * p + 2] === idA[4 * p + 2]) shifts.push(Math.hypot(cE[4 * p] - cA[4 * p], cE[4 * p + 1] - cA[4 * p + 1]));
  }
  shifts.sort((a, b) => a - b);
  const maxShift = shifts.length ? shifts[shifts.length - 1] : 0;
  const edgePx = Math.max(MIN_EDGE_PX, 2 * maxShift);
  const out = { pixels: W * H, litExact: 0, litApprox: 0, idDiffer: 0, centreWithin1px: 0, centreBeyond1px: 0, exactOnly: 0, approxOnly: 0,
    shiftPx: { max: +maxShift.toFixed(5), p999: shifts.length ? +shifts[Math.floor(0.999 * (shifts.length - 1))].toFixed(5) : 0 },
    edgePx: +edgePx.toFixed(4), edgeFlips: 0, cutFlips: 0, unmatchedExact: 0, unmatchedApprox: 0,
    rgba: Object.fromEntries(RGBA_BINS.map((b) => [`<=${b}`, 0])), examples: [] };
  const matched = (centres, idsOf, x, y, cx, cy) => {
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const qx = x + dx, qy = y + dy;
      if (qx < 0 || qy < 0 || qx >= W || qy >= H) continue;
      const q = qy * W + qx;
      if (idsOf[4 * q + 2] !== NO_ID && Math.hypot(centres[4 * q] - cx, centres[4 * q + 1] - cy) <= 1) return true;
    }
    return false;
  };
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const p = y * W + x;
    const e = idE[4 * p + 2], a = idA[4 * p + 2];
    if (e !== NO_ID) out.litExact += 1;
    if (a !== NO_ID) out.litApprox += 1;
    const at = y * exact.bytesPerRow + 4 * x;
    let step = 0;
    for (let k = 0; k < 3; k += 1) step = Math.max(step, Math.abs(exact.rgba[at + k] - approx.rgba[at + k]));
    out.rgba[`<=${RGBA_BINS.find((b) => step <= b)}`] += 1;
    if (e === a) continue;
    out.idDiffer += 1;
    if (e === NO_ID) out.approxOnly += 1;
    else if (a === NO_ID) out.exactOnly += 1;
    else if (Math.hypot(cE[4 * p] - cA[4 * p], cE[4 * p + 1] - cA[4 * p + 1]) <= 1) out.centreWithin1px += 1;
    else out.centreBeyond1px += 1;
    if ((e !== NO_ID && cE[4 * p + 3] === -1) || (a !== NO_ID && cA[4 * p + 3] === -1)) { out.cutFlips += 1; continue; }
    if ((e !== NO_ID && cE[4 * p + 3] < edgePx) || (a !== NO_ID && cA[4 * p + 3] < edgePx)) { out.edgeFlips += 1; continue; }
    const missE = e !== NO_ID && !matched(cA, idA, x, y, cE[4 * p], cE[4 * p + 1]);
    const missA = a !== NO_ID && !matched(cE, idE, x, y, cA[4 * p], cA[4 * p + 1]);
    if (missE) out.unmatchedExact += 1;
    if (missA) out.unmatchedApprox += 1;
    if ((missE || missA || out.idDiffer <= 3) && out.examples.length < examples) out.examples.push({ x, y, exactId: e, approxId: a,
      exactCentre: [cE[4 * p], cE[4 * p + 1]], approxCentre: [cA[4 * p], cA[4 * p + 1]], exactInsidePx: cE[4 * p + 3], approxInsidePx: cA[4 * p + 3] });
  }
  const tally = (idsOf) => {
    const seen = new Map();
    for (let p = 0; p < W * H; p += 1) { const id = idsOf[4 * p + 2]; if (id !== NO_ID) seen.set(id, (seen.get(id) ?? 0) + 1); }
    return seen;
  };
  const inExact = tally(idE), inApprox = tally(idA);
  const missing = (from, other) => [...from].filter(([id]) => !other.has(id)).map(([, pixelsShown]) => pixelsShown);
  const vanished = missing(inExact, inApprox), appeared = missing(inApprox, inExact);
  Object.assign(out, { atomsExact: inExact.size, atomsApprox: inApprox.size, vanished: vanished.length, appeared: appeared.length,
    largestVanishedPx: vanished.reduce((m, n) => Math.max(m, n), 0), largestAppearedPx: appeared.reduce((m, n) => Math.max(m, n), 0),
    poppedAtoms: vanished.filter((n) => n > 1).length + appeared.filter((n) => n > 1).length });
  out.boundHeld = out.unmatchedExact + out.unmatchedApprox === 0;
  return out;
}

/**
 * The image bound, by colour (any renderer's RGBA). Colours are compared in CIELAB (sRGB, D65), as CIE76 Delta E.
 *
 * - failApprox: pixels of the approximate picture with no pixel of the exact picture's 3 x 3 neighbourhood (within one
 *   device pixel, diagonals included) within DELTA_E of its colour; failExact: the same the other way round (an exact
 *   pixel nothing near it in the approximate picture reproduces: what vanished). `bound` counts both at 2, 5 and 10;
 *   the stated bound is DELTA_E = 5. Fractions are of all pixels and of covered pixels (non-background in either).
 * - popping (with `previous`, the last frame's pair): pixels whose colour changes by more than DELTA_E between
 *   consecutive approximate frames but not between consecutive exact ones (`popped`), and of those the ones with no
 *   exact change within one device pixel either (`poppedIsolated`); `frozen` is the reverse of `popped`; `changeDiffers`
 *   counts pixels whose change between the two approximate frames differs from the exact frames' change by more than
 *   DELTA_E (it does not count a change of 4.9 against one of 5.1, which `popped` does); those are keep.popMask.
 * - shares: each element's share of the covered pixels, a pixel assigned to the element whose shaded colour
 *   (the element's colour times a shade in [0.685, 1]) is nearest to it.
 * - examples: up to 12 failing pixels, each with its approximate and exact colour.
 */
export const DELTA_E = 5;
const BOUNDS = [2, 5, 10];
const SHADE_FLOOR = 0.685;
const toLinear = Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const fLab = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);

function labOf(picture) {
  const { width: W, height: H, rgba, bytesPerRow } = picture;
  const lab = new Float32Array(3 * W * H), white = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const at = y * bytesPerRow + 4 * x, p = y * W + x;
    const r = toLinear[rgba[at]], g = toLinear[rgba[at + 1]], b = toLinear[rgba[at + 2]];
    const fx = fLab((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), fy = fLab(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const fz = fLab((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    lab[3 * p] = 116 * fy - 16; lab[3 * p + 1] = 500 * (fx - fy); lab[3 * p + 2] = 200 * (fy - fz);
    white[p] = rgba[at] === 255 && rgba[at + 1] === 255 && rgba[at + 2] === 255 ? 1 : 0;
  }
  return { lab, white, W, H };
}
const deltaE = (a, i, b, j) => Math.hypot(a[3 * i] - b[3 * j], a[3 * i + 1] - b[3 * j + 1], a[3 * i + 2] - b[3 * j + 2]);
function nearestInNeighbourhood(from, to, W, H) {
  const best = new Float32Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const p = y * W + x;
    let m = Infinity;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const qx = x + dx, qy = y + dy;
      if (qx < 0 || qy < 0 || qx >= W || qy >= H) continue;
      m = Math.min(m, deltaE(from, p, to, qy * W + qx));
      if (m === 0) break;
    }
    best[p] = m;
  }
  return best;
}
function sharesOf(picture, elements) {
  const { width: W, height: H, rgba, bytesPerRow } = picture;
  const tally = Object.fromEntries(elements.map((e) => [e.symbol, 0]));
  let covered = 0;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const at = y * bytesPerRow + 4 * x;
    const c = [rgba[at] / 255, rgba[at + 1] / 255, rgba[at + 2] / 255];
    if (rgba[at] === 255 && rgba[at + 1] === 255 && rgba[at + 2] === 255) continue;
    covered += 1;
    let bestError = Infinity, best = null;
    for (const e of elements) {
      const k = e.colour, kk = k[0] * k[0] + k[1] * k[1] + k[2] * k[2];
      const s = Math.min(1, Math.max(SHADE_FLOOR, (c[0] * k[0] + c[1] * k[1] + c[2] * k[2]) / kk));
      const error = (c[0] - s * k[0]) ** 2 + (c[1] - s * k[1]) ** 2 + (c[2] - s * k[2]) ** 2;
      if (error < bestError) { bestError = error; best = e.symbol; }
    }
    tally[best] += 1;
  }
  return { covered, shares: Object.fromEntries(Object.entries(tally).map(([k, n]) => [k, covered ? +(n / covered).toFixed(5) : 0])) };
}

export function compareColours(exact, approx, { elements, previous = null } = {}) {
  const E = labOf(exact), A = labOf(approx), { W, H } = E, pixels = W * H;
  const approxBest = nearestInNeighbourhood(A.lab, E.lab, W, H), exactBest = nearestInNeighbourhood(E.lab, A.lab, W, H);
  let covered = 0;
  for (let p = 0; p < pixels; p += 1) if (!E.white[p] || !A.white[p]) covered += 1;
  const bound = {};
  for (const limit of BOUNDS) {
    let failApprox = 0, failExact = 0;
    for (let p = 0; p < pixels; p += 1) { if (approxBest[p] > limit) failApprox += 1; if (exactBest[p] > limit) failExact += 1; }
    bound[limit] = { failApprox, failExact, fracApprox: +(failApprox / pixels).toExponential(3), fracApproxCovered: +(failApprox / Math.max(covered, 1)).toExponential(3),
      fracExact: +(failExact / pixels).toExponential(3), fracExactCovered: +(failExact / Math.max(covered, 1)).toExponential(3) };
  }
  const identical = (() => { let n = 0; for (let p = 0; p < pixels; p += 1) if (deltaE(A.lab, p, E.lab, p) === 0) n += 1; return n; })();
  const examples = [];
  for (let p = 0; p < pixels && examples.length < 12; p += 1) {
    if (approxBest[p] <= DELTA_E && exactBest[p] <= DELTA_E) continue;
    const x = p % W, y = Math.floor(p / W), rgb = (picture) => Array.from(picture.rgba.subarray(y * picture.bytesPerRow + 4 * x, y * picture.bytesPerRow + 4 * x + 3));
    examples.push({ x, y, approx: rgb(approx), exact: rgb(exact), failsApprox: approxBest[p] > DELTA_E, failsExact: exactBest[p] > DELTA_E });
  }
  const out = { deltaE: DELTA_E, pixels, covered, identical, bound, failApprox: bound[DELTA_E].failApprox, failExact: bound[DELTA_E].failExact, examples,
    colourBoundHeld: bound[DELTA_E].failApprox + bound[DELTA_E].failExact === 0,
    sharesExact: sharesOf(exact, elements), sharesApprox: sharesOf(approx, elements) };
  let popMask = null;
  if (previous) {
    let popped = 0, poppedIsolated = 0, frozen = 0, changedApprox = 0, changedExact = 0;
    const changedE = new Uint8Array(pixels);
    popMask = new Uint8Array(pixels);
    let changeDiffers = 0;
    for (let p = 0; p < pixels; p += 1) changedE[p] = deltaE(E.lab, p, previous.E.lab, p) > DELTA_E ? 1 : 0;
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const p = y * W + x;
      const a = deltaE(A.lab, p, previous.A.lab, p) > DELTA_E;
      changedApprox += a ? 1 : 0; changedExact += changedE[p];
      if (changedE[p] && !a) frozen += 1;
      const d0 = A.lab[3 * p] - previous.A.lab[3 * p] - E.lab[3 * p] + previous.E.lab[3 * p];
      const d1 = A.lab[3 * p + 1] - previous.A.lab[3 * p + 1] - E.lab[3 * p + 1] + previous.E.lab[3 * p + 1];
      const d2 = A.lab[3 * p + 2] - previous.A.lab[3 * p + 2] - E.lab[3 * p + 2] + previous.E.lab[3 * p + 2];
      if (d0 * d0 + d1 * d1 + d2 * d2 > DELTA_E * DELTA_E) { popMask[p] = 1; changeDiffers += 1; }
      if (!a || changedE[p]) continue;
      popped += 1;
      let near = false;
      for (let dy = -1; dy <= 1 && !near; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const qx = x + dx, qy = y + dy;
        if (qx >= 0 && qy >= 0 && qx < W && qy < H && changedE[qy * W + qx]) { near = true; break; }
      }
      if (!near) poppedIsolated += 1;
    }
    out.popping = { changedApprox, changedExact, popped, poppedIsolated, frozen, changeDiffers, fracPopped: +(popped / pixels).toExponential(3) };
  }
  const failMask = new Uint8Array(pixels);
  for (let p = 0; p < pixels; p += 1) failMask[p] = (approxBest[p] > DELTA_E ? 1 : 0) | (exactBest[p] > DELTA_E ? 2 : 0);
  return { result: out, keep: { E, A, failMask, popMask } };
}

/** Pixels whose RGB differs between two pictures of the same size. */
export function differingPixels(a, b) {
  let n = 0;
  for (let y = 0; y < a.height; y += 1) for (let x = 0; x < a.width; x += 1) {
    const i = y * a.bytesPerRow + 4 * x, j = y * b.bytesPerRow + 4 * x;
    if (a.rgba[i] !== b.rgba[j] || a.rgba[i + 1] !== b.rgba[j + 1] || a.rgba[i + 2] !== b.rgba[j + 2]) n += 1;
  }
  return n;
}

/**
 * The motion-aware acceptance rule, for a sequence of frames (approximate against exact, consecutive).
 *
 * An error pixel is one the colour bound fails (either way: Delta E > 5 with no match within 3 x 3) or one that pops:
 * its change since the last approximate frame differs from the exact frames' change by more than Delta E 5
 * (compareColours' popMask; a change of 5.1 against one of 4.9 is not a pop). The reference edge set is every
 * pixel within `edgeRadius` px (Chebyshev) of a reference silhouette: a pixel of the exact picture, this frame or the
 * last, with a neighbour showing another atom or the background (a depth discontinuity, or two atoms in contact).
 * A frame passes when
 *   - no error pixel lies off the edge set (smooth interiors are strict: interiorMax);
 *   - error pixels on the edge set are at most edgeFracMax of the covered pixels;
 *   - no 8-connected component of error pixels exceeds componentMax pixels;
 * and the sequence passes while no `block` x `block` px cell holds an error in more than persistMax consecutive frames,
 * or switches between erring and clean more than flashMax times over the last `window` frames (a flash).
 *
 * Calibration (S4, 2192 x 1040, 24-frame sequences of md, mdclose, turn and channel; calibrate.mjs). Must pass, worst
 * seen: f16 MD frames, one-f32-step-up and -down positions, and the exact frame against itself: interior 0, edge share
 * 5.2e-4, component 2 px, persistence 6 frames, 4 switches. Must fail, and does: a missing H or Al, a C flashing every
 * other frame and an O 12 A too deep close up (interior 143 to 1948 px, components 315 to 2427 px); on the whole view
 * a missing, flashing or 12 A too deep Al and a flashing O (components 4 px, or persistence 10 to 23 frames). Not
 * caught: a missing O showing 2 px between red neighbours, which the Delta E 5 within 3 x 3 bound itself cannot see.
 * The limits sit between the two: edge share 1e-3, component 3 px, persistence 8 frames, 6 switches.
 */
export const MOTION_RULE = { edgeRadius: 1, interiorMax: 0, edgeFracMax: 1e-3, componentMax: 3, block: 4, window: 8, persistMax: 8, flashMax: 6 };

function dilate(mask, W, H, r) {
  if (r <= 0) return mask;
  const rows = new Uint8Array(W * H), out = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    let on = 0;
    for (let k = Math.max(0, x - r); k <= Math.min(W - 1, x + r) && !on; k += 1) on = mask[y * W + k];
    rows[y * W + x] = on;
  }
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    let on = 0;
    for (let k = Math.max(0, y - r); k <= Math.min(H - 1, y + r) && !on; k += 1) on = rows[k * W + x];
    out[y * W + x] = on;
  }
  return out;
}

/** Pixels within `radius` px of a silhouette of the exact picture, and each silhouette pixel's depth jump in A. */
export function referenceEdges(aux, W, H, radius) {
  const silhouette = new Uint8Array(W * H), jump = new Float32Array(W * H), span = aux.far - aux.near;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const at = y * aux.stride + x, id = aux.ids[at];
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const qx = x + dx, qy = y + dy;
      if ((!dx && !dy) || qx < 0 || qy < 0 || qx >= W || qy >= H) continue;
      const q = qy * aux.stride + qx;
      if (aux.ids[q] === id) continue;
      silhouette[y * W + x] = 1;
      jump[y * W + x] = Math.max(jump[y * W + x], Math.abs(aux.depth[q] - aux.depth[at]) * span);
    }
  }
  return { mask: dilate(silhouette, W, H, radius - 1), jump };
}

/** 8-connected components of the nonzero pixels of `mask`. */
export function components(mask, W, H) {
  const label = new Int32Array(W * H), out = [], stack = [];
  for (let start = 0; start < W * H; start += 1) {
    if (!mask[start] || label[start]) continue;
    const c = { pixels: [], x0: W, y0: H, x1: 0, y1: 0 };
    label[start] = out.length + 1; stack.push(start);
    while (stack.length) {
      const p = stack.pop(), x = p % W, y = (p - x) / W;
      c.pixels.push(p); c.x0 = Math.min(c.x0, x); c.y0 = Math.min(c.y0, y); c.x1 = Math.max(c.x1, x); c.y1 = Math.max(c.y1, y);
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const qx = x + dx, qy = y + dy, q = qy * W + qx;
        if (qx < 0 || qy < 0 || qx >= W || qy >= H || !mask[q] || label[q]) continue;
        label[q] = out.length + 1; stack.push(q);
      }
    }
    out.push(c);
  }
  return out;
}

/** Per-cell error history over a sequence: the longest run of consecutive erring frames, the count and the number of
 * switches between erring and clean in the last `window` frames. */
export class ErrorTracker {
  constructor(W, H, rule = MOTION_RULE) {
    this.rule = rule; this.W = W; this.CW = Math.ceil(W / rule.block); this.CH = Math.ceil(H / rule.block);
    this.run = new Uint16Array(this.CW * this.CH); this.history = [];
  }
  cellOf(p) { const x = p % this.W, y = (p - x) / this.W; return Math.floor(y / this.rule.block) * this.CW + Math.floor(x / this.rule.block); }
  /** How often each cell erred in the frames before this one (within the window). */
  recentAt(cell) { return this.history.reduce((n, cells) => n + cells[cell], 0); }
  push(error) {
    const cells = new Uint8Array(this.CW * this.CH);
    for (let p = 0; p < error.length; p += 1) if (error[p]) cells[this.cellOf(p)] = 1;
    let maxRun = 0, maxInWindow = 0, maxToggles = 0;
    this.history.push(cells);
    if (this.history.length > this.rule.window) this.history.shift();
    for (let c = 0; c < cells.length; c += 1) {
      this.run[c] = cells[c] ? this.run[c] + 1 : 0;
      maxRun = Math.max(maxRun, this.run[c]);
      if (!cells[c]) continue;
      maxInWindow = Math.max(maxInWindow, this.recentAt(c));
      let toggles = 0;
      for (let i = 1; i < this.history.length; i += 1) toggles += this.history[i][c] !== this.history[i - 1][c] ? 1 : 0;
      maxToggles = Math.max(maxToggles, toggles);
    }
    return { maxRun, maxInWindow, maxToggles };
  }
}

/**
 * One frame's errors against the rule. `keep` is compareColours' keep (failMask, popMask); `aux` and `previousAux` the
 * exact frames' ids and depth (readExactAux); `tracker` an ErrorTracker run over the sequence. Each error component
 * is classed: `vanish` (it reaches the interior where the exact picture shows something the approximate lacks),
 * `interior` (it reaches the interior otherwise), `flash` (on the edge set, in a cell that erred in at least half the
 * window's earlier frames), `depthTie` (on the edge set, at a silhouette over a depth jump of 0.5 A or more) or
 * `contactTie` (on the edge set, between atoms in contact). `listed` holds up to 20,000 error pixels as pairs (pixel,
 * flags: 1 the approximate pixel fails, 2 the exact one, 4 it pops, 8 it is on the edge set, 16 within one px more).
 */
export function motionMetrics(keep, aux, previousAux, W, H, tracker, rule = MOTION_RULE) {
  const pixels = W * H, error = new Uint8Array(pixels);
  for (let p = 0; p < pixels; p += 1) error[p] = keep.failMask[p] || (keep.popMask?.[p] ?? 0) ? 1 : 0;
  const edgesAt = (radius) => {
    const now = referenceEdges(aux, W, H, radius);
    if (!previousAux) return now;
    const before = referenceEdges(previousAux, W, H, radius);
    for (let p = 0; p < pixels; p += 1) { now.mask[p] |= before.mask[p]; now.jump[p] = Math.max(now.jump[p], before.jump[p]); }
    return now;
  };
  const edges = edgesAt(rule.edgeRadius), wide = edgesAt(rule.edgeRadius + 1);
  let covered = 0, errors = 0, interior = 0, interiorWide = 0, onEdge = 0;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const p = y * W + x;
    if (aux.ids[y * aux.stride + x]) covered += 1;
    if (!error[p]) continue;
    errors += 1;
    if (edges.mask[p]) onEdge += 1; else interior += 1;
    if (!wide.mask[p]) interiorWide += 1;
  }
  const classes = { vanish: 0, interior: 0, flash: 0, depthTie: 0, contactTie: 0 };
  const found = components(error, W, H).map((c) => {
    let inside = 0, exactLacks = 0, jump = 0, recent = 0;
    for (const p of c.pixels) {
      if (!edges.mask[p]) { inside += 1; if (keep.failMask[p] & 2) exactLacks += 1; }
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const q = p + dy * W + dx;
        if (q >= 0 && q < pixels) jump = Math.max(jump, edges.jump[q]);
      }
      recent = Math.max(recent, tracker.recentAt(tracker.cellOf(p)));
    }
    const kind = inside ? (exactLacks ? "vanish" : "interior") : recent >= rule.window / 2 ? "flash" : jump >= 0.5 ? "depthTie" : "contactTie";
    classes[kind] += 1;
    return { size: c.pixels.length, x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, inside, exactLacks, jumpA: +jump.toFixed(3), recent, kind };
  });
  const temporal = tracker.push(error);
  const listed = [];
  for (let p = 0; p < pixels && listed.length < 2 * 20000; p += 1) if (error[p]) listed.push(p, keep.failMask[p] | ((keep.popMask?.[p] ?? 0) << 2) | (edges.mask[p] << 3) | (wide.mask[p] << 4));
  return { covered, errors, interior, interiorWide, onEdge, edgeFrac: covered ? onEdge / covered : 0, listed,
    maxComponent: found.reduce((m, c) => Math.max(m, c.size), 0), componentCount: found.length, classes, ...temporal, found, error, edges: edges.mask };
}

/** The rule's answer for one frame's metrics (motionMetrics): pass, and every limit it broke. */
export function motionVerdict(m, rule = MOTION_RULE) {
  const broke = [];
  if (m.interior > rule.interiorMax) broke.push(`interior ${m.interior} > ${rule.interiorMax}`);
  if (m.edgeFrac > rule.edgeFracMax) broke.push(`edgeFrac ${m.edgeFrac.toExponential(2)} > ${rule.edgeFracMax}`);
  if (m.maxComponent > rule.componentMax) broke.push(`component ${m.maxComponent} > ${rule.componentMax}`);
  if (m.maxRun > rule.persistMax) broke.push(`persist ${m.maxRun} > ${rule.persistMax}`);
  if (m.maxToggles > rule.flashMax) broke.push(`flash ${m.maxToggles} > ${rule.flashMax}`);
  return { pass: broke.length === 0, broke };
}
