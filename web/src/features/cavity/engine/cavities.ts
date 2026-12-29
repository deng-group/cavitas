/** The widest points and windows of a network, cut into cavities by a probe: the same rules as `cavitas/cavity/engine/map.py` and `view.py`. */
import { Network } from "./network";
import type { Cell, Crystal } from "./crystal";

export interface CutOptions {
  /** The clearance a guest's centre needs, in angstrom. */
  probe: number;
  /** A space is its own cavity when its widest clearance exceeds the window out of it by at least this fraction of its rise above the probe. */
  depth?: number;
  /** Windows at least this wide always join the spaces on either side. */
  separation?: number;
}
export const DEPTH = 1 / 3, NOISE = 0.05;
const SAME = 1e-5;

export interface Cavity {
  /** The widest point, in fractions of the cell, and its clearance: the radius of the sphere drawn. */
  fractional: [number, number, number];
  radius: number;
  kind: "channel" | "pocket";
  /** How many directions a channel runs in. */
  dimensions: number;
}

/** Values closer together than `gap` made equal, so symmetric copies compare as equal. */
function settle(values: Float64Array, gap = SAME): Float64Array {
  const order = Array.from(values.keys()).sort((i, j) => values[i]! - values[j]!), out = new Float64Array(values.length);
  for (let i = 0; i < order.length;) {
    let j = i + 1, sum = values[order[i]!]!;
    while (j < order.length && values[order[j]!]! - values[order[j - 1]!]! <= gap) sum += values[order[j++]!]!;
    for (let k = i; k < j; k++) out[order[k]!] = sum / (j - i);
    i = j;
  }
  return out;
}

export interface Windows { a: Int32Array; b: Int32Array; offset: Int32Array; width: Float64Array; where: Float64Array; count: number }

/** Rank of the lattice steps found round closed loops. */
class Loops {
  private readonly basis: number[][] = [];
  add(step: readonly number[]): void {
    let v = [...step];
    for (const row of this.basis) { const lead = row.findIndex((x) => x !== 0), f = v[lead]! / row[lead]!; v = v.map((x, i) => x - f * row[i]!); }
    if (this.basis.length < 3 && v.some((x) => Math.abs(x) > 1e-9)) this.basis.push(v.map((x) => (Math.abs(x) > 1e-9 ? x : 0)));
  }
  take(other: Loops): void { for (const row of other.basis) this.add(row); }
  get rank(): number { return this.basis.length; }
}

export class CavityMap {
  readonly network = new Network();
  /** Widest points: positions in fractions of the cell, clearance, and each vertex's. */
  nodes = 0;
  nodeFrac: Float64Array = new Float64Array(0);
  nodeHeight: Float64Array = new Float64Array(0);
  nodeOf: Int32Array = new Int32Array(0);
  windows: Windows = { a: new Int32Array(0), b: new Int32Array(0), offset: new Int32Array(0), width: new Float64Array(0), where: new Float64Array(0), count: 0 };

  /** Map a frame. `fractional` holds three numbers an atom, `radii` one, in angstrom. */
  read(cell: Cell, fractional: Float64Array, radii: Float64Array): this {
    const net = this.network;
    const wrapped = fractional.map((x) => x - Math.floor(x));
    net.build(cell, wrapped, radii);
    const n = net.vertices, e = net.edges, r = net.radius.values, from = net.from.values, to = net.to.values, off = net.offset.values, narrow = net.narrow.values, p = net.centre.values, inv = net.crystal.inverse;
    // Every vertex steps to the widest neighbour it reaches without narrowing, until none is wider.
    const top = new Int32Array(n).map((_, i) => i), shift = new Int32Array(3 * n);
    for (;;) {
      const up = new Int32Array(n).fill(-1), step = new Int32Array(3 * n);
      for (let i = 0; i < e; i++) for (const back of [false, true]) {
        const v = back ? to[i]! : from[i]!, w = back ? from[i]! : to[i]!, a = top[v]!, b = top[w]!, sign = back ? -1 : 1;
        if (a === b || !(r[b]! > r[a]! || (r[b] === r[a] && b < a)) || narrow[i]! < r[a]! - SAME) continue;
        const now = up[a]!;
        if (now >= 0 && (r[now]! > r[b]! || (r[now] === r[b] && now <= b))) continue;
        up[a] = b;
        for (let k = 0; k < 3; k++) step[3 * a + k] = sign * off[3 * i + k]! + shift[3 * w + k]! - shift[3 * v + k]!;
      }
      let moved = false;
      for (let a = 0; a < n; a++) {
        if (top[a] !== a || up[a]! < 0) continue;
        moved = true;
      }
      if (!moved) break;
      for (let v = 0; v < n; v++) for (let a = top[v]!, b = up[a]!; b >= 0; a = b, b = up[a]!) { for (let k = 0; k < 3; k++) shift[3 * v + k]! += step[3 * a + k]!; top[v] = b; }
    }
    const number = new Int32Array(n).fill(-1), tops: number[] = [];
    for (let v = 0; v < n; v++) if (r[v]! > 0 && number[top[v]!]! < 0) { number[top[v]!] = tops.length; tops.push(top[v]!); }
    this.nodes = tops.length;
    this.nodeOf = new Int32Array(n);
    for (let v = 0; v < n; v++) this.nodeOf[v] = number[top[v]!]!;
    // The atoms go back to where they really are, and each widest point is made equally far from every surface it touched.
    net.crystal.set(cell, wrapped, radii);
    const heights = new Float64Array(tops.length), home = new Int32Array(3 * tops.length);
    this.nodeFrac = new Float64Array(3 * tops.length);
    const at = new Float64Array(3);
    for (const [i, v] of tops.entries()) {
      at[0] = p[3 * v]!; at[1] = p[3 * v + 1]!; at[2] = p[3 * v + 2]!;
      heights[i] = undisplaced(net.crystal, at, r[v]!);
      for (let k = 0; k < 3; k++) {
        const f = at[0]! * inv[k]! + at[1]! * inv[3 + k]! + at[2]! * inv[6 + k]!, inside = Math.round((f - Math.floor(f)) * 1e9) / 1e9 % 1;
        this.nodeFrac[3 * i + k] = inside;
        home[3 * i + k] = Math.round(f - inside);
      }
    }
    this.nodeHeight = settle(heights);
    // Between two nodes, and each way across the lattice, the widest passage is the window.
    const best = new Map<string, number>(), sign: number[] = [], offsets: number[] = [];
    const wide = settle(narrow.slice(0, e));
    const d = [0, 0, 0];
    for (let i = 0; i < e; i++) {
      sign.push(1); offsets.push(0, 0, 0);
      if (!(wide[i]! > 0)) continue;
      const v = from[i]!, w = to[i]!;
      let a = number[top[v]!]!, b = number[top[w]!]!;
      for (let k = 0; k < 3; k++) d[k] = off[3 * i + k]! + shift[3 * w + k]! + home[3 * b + k]! - shift[3 * v + k]! - home[3 * a + k]!;
      const lead = d.find((x) => x !== 0) ?? 0;
      if (a === b && lead === 0) continue;
      if (a > b || (a === b && lead < 0)) { [a, b] = [b, a]; for (let k = 0; k < 3; k++) d[k] = -d[k]!; sign[i] = -1; }
      for (let k = 0; k < 3; k++) offsets[3 * i + k] = d[k]!;
      const key = `${a},${b},${d[0]},${d[1]},${d[2]}`, held = best.get(key);
      if (held === undefined || wide[i]! > wide[held]!) best.set(key, i);
    }
    const kept = [...best.values()], q = net.where.values;
    this.windows = { a: new Int32Array(kept.length), b: new Int32Array(kept.length), offset: new Int32Array(3 * kept.length), width: new Float64Array(kept.length), where: new Float64Array(3 * kept.length), count: kept.length };
    for (const [j, i] of kept.entries()) {
      const a = number[top[from[i]!]!]!, b = number[top[to[i]!]!]!, turned = sign[i] === -1;
      this.windows.a[j] = turned ? b : a; this.windows.b[j] = turned ? a : b; this.windows.width[j] = wide[i]!;
      for (let k = 0; k < 3; k++) { this.windows.offset[3 * j + k] = offsets[3 * i + k]!; this.windows.where[3 * j + k] = q[3 * i + k]!; }
    }
    return this;
  }

  /** Cut the map into cavities. `ofNode` names the cavity each widest point belongs to, or -1; `between` holds shallow bulges shared by the cavities beside them. */
  cut({ probe, depth = DEPTH, separation = Infinity }: CutOptions): Cut {
    const { nodes, nodeHeight: h, windows: w } = this;
    const between = new Map<number, { top: number; sides: Map<number, number> }>();
    const spaces = this.merge(Array.from({ length: w.count }, (_, e) => e), probe, depth, separation, NOISE, between);
    const root = this.withinAGuest(spaces.root, probe);
    // A bulge whose neighbours ended up as one cavity belongs to it; one still between two is shared by them and is no cavity.
    const shared = new Map<number, number[]>();
    const same = root.slice();
    for (const [low, { top, sides }] of between) {
      let widest = -Infinity, still = spaces.root[low] === low;
      for (let i = 0; i < nodes; i++) if (spaces.root[i] === low) { widest = Math.max(widest, h[i]!); still &&= root[i] === low; }
      if (!still || widest !== top || top < probe) continue;
      const beside = [...new Set([...sides.keys()].filter((s) => h[s]! >= probe || widestOf(root, h, root[s]!) >= probe).map((s) => root[s]!).filter((s) => s !== low))];
      if (beside.length === 1) { for (let i = 0; i < nodes; i++) if (root[i] === low) same[i] = beside[0]!; }
      else if (beside.length > 1) shared.set(low, beside);
    }
    for (const [low, beside] of [...shared]) if (beside.some((s) => shared.has(s))) shared.delete(low);
    root.set(same);
    const tops = new Float64Array(nodes).fill(-Infinity), widest = new Int32Array(nodes).fill(-1), spaceTop = new Float64Array(nodes).fill(-Infinity);
    for (let i = 0; i < nodes; i++) {
      spaceTop[spaces.root[i]!] = Math.max(spaceTop[spaces.root[i]!]!, h[i]!);
      const r = root[i]!;
      if (h[i]! < probe || shared.has(r)) continue;
      const held = widest[r]!;
      if (held < 0 || h[i]! > tops[r]! + 1e-6 || (h[i]! >= tops[r]! - 1e-6 && this.before(i, held))) { widest[r] = i; tops[r] = Math.max(tops[r]!, h[i]!); }
    }
    // Only windows a guest can cross, and that join the spaces on either side, make a channel.
    const crossing: number[] = [];
    for (let e = 0; e < w.count; e++) {
      const a = w.a[e]!, b = w.b[e]!, sa = spaces.root[a]!, sb = spaces.root[b]!, width = w.width[e]!;
      if (width >= probe && h[a]! >= probe && h[b]! >= probe && root[a] === root[b] && (sa !== sb || width >= separation || spaceTop[sa]! - width < depth * (spaceTop[sa]! - probe))) crossing.push(e);
    }
    const passage = this.merge(crossing, -Infinity, Infinity, -Infinity, 0);
    const rank = new Int32Array(nodes);
    for (let i = 0; i < nodes; i++) if (h[i]! >= probe) rank[root[i]!] = Math.max(rank[root[i]!]!, passage.rank[passage.root[i]!]!);
    const roots = [...widest.keys()].filter((r) => widest[r]! >= 0).sort((a, b) => h[widest[b]!]! - h[widest[a]!]! || (this.before(widest[a]!, widest[b]!) ? -1 : 1));
    const index = new Map(roots.map((r, i) => [r, i]));
    const cavities = roots.map((r): Cavity => {
      const i = widest[r]!, f = this.nodeFrac;
      return { fractional: [f[3 * i]!, f[3 * i + 1]!, f[3 * i + 2]!], radius: h[i]!, kind: rank[r]! > 0 ? "channel" : "pocket", dimensions: rank[r]! };
    });
    const ofNode = new Int32Array(nodes).map((_, i) => (h[i]! >= probe ? index.get(root[i]!) ?? -1 : -1));
    return { probe, cavities, ofNode, between: new Map([...shared].map(([low, beside]) => [low, beside.map((s) => index.get(s)!)])), sharedNode: new Int32Array(nodes).map((_, i) => (shared.has(root[i]!) ? root[i]! : -1)) };
  }

  /** Which of two equally wide points a cavity stands at: the first by position, so rounding does not choose. */
  private before(i: number, j: number): boolean {
    for (let k = 0; k < 3; k++) { const d = (Math.round(this.nodeFrac[3 * i + k]! * 1e3) % 1e3) - (Math.round(this.nodeFrac[3 * j + k]! * 1e3) % 1e3); if (d) return d < 0; }
    return i < j;
  }

  /** Join nodes across windows from the widest down. A bulge tied to two wider spaces that would not join each other joins neither and goes to `between`. */
  private merge(edges: number[], floor: number, depth: number, separation: number, noise: number, between?: Map<number, { top: number; sides: Map<number, number> }>): { root: Int32Array; rank: Int32Array } {
    const { nodes, nodeHeight, nodeFrac: f, windows: w } = this, c = this.network.crystal.cell;
    const parent = new Int32Array(nodes).map((_, i) => i), shift = new Int32Array(3 * nodes), top = nodeHeight.slice(), loops = new Map<number, Loops>();
    const spans = new Float64Array(w.count);
    for (const e of edges) {
      const d = [0, 1, 2].map((k) => f[3 * w.b[e]! + k]! + w.offset[3 * e + k]! - f[3 * w.a[e]! + k]!);
      spans[e] = Math.hypot(d[0]! * c[0]! + d[1]! * c[3]! + d[2]! * c[6]!, d[0]! * c[1]! + d[1]! * c[4]! + d[2]! * c[7]!, d[0]! * c[2]! + d[1]! * c[5]! + d[2]! * c[8]!);
    }
    const span = settle(spans);
    const order = [...edges].sort((i, j) => w.width[j]! - w.width[i]! || span[i]! - span[j]! || i - j);
    const find = (i: number): number => {
      let r = i;
      while (parent[r] !== r) r = parent[r]!;
      // Shorten the way there, carrying the lattice steps.
      const path: number[] = [];
      for (let j = i; j !== r; j = parent[j]!) path.push(j);
      for (let k = path.length - 2; k >= 0; k--) { const j = path[k]!, next = path[k + 1]!; for (let q = 0; q < 3; q++) shift[3 * j + q]! += shift[3 * next + q]!; parent[j] = r; }
      return r;
    };
    const mayJoin = (width: number, lower: number): boolean => width >= separation || lower - width < noise || lower < floor || (width >= floor && lower - width < depth * (lower - floor));
    const loopsOf = (r: number): Loops => { let held = loops.get(r); if (!held) loops.set(r, held = new Loops()); return held; };
    for (let i = 0; i < order.length;) {
      let j = i + 1;
      while (j < order.length && w.width[order[j]!] === w.width[order[i]!] && span[order[j]!] === span[order[i]!]) j++;
      const width = w.width[order[i]!]!, contested = new Set<number>();
      if (j - i > 1 && width < separation) {
        const partners = new Map<number, Map<number, number>>();
        for (let k = i; k < j; k++) {
          const e = order[k]!, a = find(w.a[e]!), b = find(w.b[e]!);
          if (a === b || top[a] === top[b] || !mayJoin(width, Math.min(top[a]!, top[b]!))) continue;
          const low = top[a]! < top[b]! ? a : b, high = low === a ? b : a, sides = partners.get(low) ?? new Map<number, number>();
          if (!sides.has(high)) sides.set(high, e);
          partners.set(low, sides);
        }
        for (const [low, sides] of partners) {
          if (sides.size < 2) continue;
          const second = [...sides.keys()].map((s) => top[s]!).sort((a, b) => b - a)[1]!;
          if (mayJoin(width, second)) continue; // they are one space with the bulge between them
          contested.add(low);
          if (between && !between.has(low)) between.set(low, { top: top[low]!, sides });
        }
      }
      for (let k = i; k < j; k++) {
        const e = order[k]!, a = w.a[e]!, b = w.b[e]!, ra = find(a), rb = find(b), step = [0, 1, 2].map((q) => shift[3 * a + q]! + w.offset[3 * e + q]! - shift[3 * b + q]!);
        if (ra === rb) { if (step.some((x) => x !== 0)) loopsOf(ra).add(step); continue; }
        if (contested.has(ra) || contested.has(rb) || !mayJoin(width, Math.min(top[ra]!, top[rb]!))) continue;
        parent[rb] = ra;
        for (let q = 0; q < 3; q++) shift[3 * rb + q] = step[q]!;
        top[ra] = Math.max(top[ra]!, top[rb]!);
        const held = loops.get(rb);
        if (held) { loopsOf(ra).take(held); loops.delete(rb); }
      }
      i = j;
    }
    const root = new Int32Array(nodes), rank = new Int32Array(nodes);
    for (let i = 0; i < nodes; i++) root[i] = find(i);
    for (const [r, held] of loops) rank[r] = held.rank;
    return { root, rank };
  }

  /** Join cavities a guest can pass between whose widest points are nearer than two probe radii: two centres cannot both sit there. */
  private withinAGuest(root: Int32Array, probe: number): Int32Array {
    const { nodes, nodeHeight: h, nodeFrac: f, windows: w } = this, c = this.network.crystal.cell, tie = 1e-3;
    const top = new Map<number, number>(), widest = new Map<number, number[]>();
    for (let i = 0; i < nodes; i++) if (h[i]! >= probe) top.set(root[i]!, Math.max(top.get(root[i]!) ?? -Infinity, h[i]!));
    for (let i = 0; i < nodes; i++) if (h[i]! >= probe && h[i]! >= top.get(root[i]!)! - tie) widest.set(root[i]!, [...(widest.get(root[i]!) ?? []), i]);
    const near = new Map<number, [number, number][]>(), seen = new Set<string>();
    for (let e = 0; e < w.count; e++) {
      const x = root[w.a[e]!]!, y = root[w.b[e]!]!, key = x < y ? `${x},${y}` : `${y},${x}`;
      if (x === y || w.width[e]! < probe || h[w.a[e]!]! < probe || h[w.b[e]!]! < probe || seen.has(key)) continue;
      seen.add(key);
      let least = Infinity;
      for (const i of widest.get(x)!) for (const j of widest.get(y)!) for (let s = 0; s < 27; s++) {
        const a = f[3 * j]! + (s % 3) - 1 - f[3 * i]!, b = f[3 * j + 1]! + (Math.floor(s / 3) % 3) - 1 - f[3 * i + 1]!, g = f[3 * j + 2]! + Math.floor(s / 9) - 1 - f[3 * i + 2]!;
        least = Math.min(least, Math.hypot(a * c[0]! + b * c[3]! + g * c[6]!, a * c[1]! + b * c[4]! + g * c[7]!, a * c[2]! + b * c[5]! + g * c[8]!));
      }
      if (least < 2 * probe) { near.set(x, [...(near.get(x) ?? []), [least, y]]); near.set(y, [...(near.get(y) ?? []), [least, x]]); }
    }
    if (!near.size) return root.slice();
    const lead = new Map([...top.keys()].map((r) => [r, r])), find = (r: number): number => { while (lead.get(r) !== r) r = lead.get(r)!; return r; };
    const link = (a: number, b: number) => { const x = find(a), y = find(b); if (x !== y) { if (top.get(x)! >= top.get(y)!) lead.set(y, x); else lead.set(x, y); } };
    for (const [r, options] of near) {
      for (const [, other] of options) if (Math.abs(top.get(other)! - top.get(r)!) <= tie) link(r, other);
      const wider = options.filter(([, other]) => top.get(other)! > top.get(r)! + tie).sort((a, b) => a[0] - b[0]);
      if (wider.length && (wider.length === 1 || wider[1]![0] - wider[0]![0] > tie)) link(r, wider[0]![1]);
    }
    return root.map((r) => (lead.has(r) ? find(r) : r));
  }
}

export interface Cut {
  probe: number;
  cavities: Cavity[];
  ofNode: Int32Array;
  /** Per shared bulge (its root node), the cavities it lies between. */
  between: Map<number, number[]>;
  sharedNode: Int32Array;
}

const widestOf = (root: Int32Array, h: Float64Array, r: number): number => { let top = -Infinity; for (let i = 0; i < root.length; i++) if (root[i] === r) top = Math.max(top, h[i]!); return top; };

/** Move a widest point to where it is equally far from every surface it touches; its clearance. */
function undisplaced(crystal: Crystal, at: Float64Array, height: number): number {
  crystal.near(at[0]!, at[1]!, at[2]!, 1);
  const c = crystal.cell, atoms: number[] = [], reach = height + crystal.largest + 1e-3;
  for (let k = 32; ; k *= 2) {
    crystal.near(at[0]!, at[1]!, at[2]!, k);
    let beyond = 0;
    const ox = crystal.ha * c[0]! + crystal.hb * c[3]! + crystal.hc * c[6]!, oy = crystal.ha * c[1]! + crystal.hb * c[4]! + crystal.hc * c[7]!, oz = crystal.ha * c[2]! + crystal.hb * c[5]! + crystal.hc * c[8]!;
    atoms.length = 0;
    for (let n = 0; n < crystal.count; n++) {
      const i = crystal.found[n]!, x = crystal.x[i]! + ox, y = crystal.y[i]! + oy, z = crystal.z[i]! + oz, d = Math.hypot(x - at[0]!, y - at[1]!, z - at[2]!);
      if (d > reach) beyond++;
      else if (d - crystal.r[i]! < height + 1e-4) atoms.push(x, y, z, crystal.r[i]!);
    }
    if (beyond >= 1 && crystal.count - beyond < k || k > crystal.copies) break;
  }
  let [x, y, z, h] = [at[0]!, at[1]!, at[2]!, height];
  for (let round = 0; round < 4; round++) {
    // Least squares for the step that equalises the distances, held by a trace of damping where atoms lie in a plane.
    const A = new Float64Array(20);
    for (let i = 0; i < atoms.length; i += 4) {
      const dx = x - atoms[i]!, dy = y - atoms[i + 1]!, dz = z - atoms[i + 2]!, d = Math.hypot(dx, dy, dz), row = [dx / d, dy / d, dz / d, -1, h + atoms[i + 3]! - d];
      for (let p = 0; p < 4; p++) for (let q = 0; q < 5; q++) A[5 * p + q]! += row[p]! * row[q]!;
    }
    for (let p = 0; p < 4; p++) A[6 * p]! += 1e-10;
    for (let p = 0; p < 4; p++) for (let q = 0; q < 4; q++) if (q !== p) { const s = A[5 * q + p]! / A[6 * p]!; for (let k = p; k < 5; k++) A[5 * q + k]! -= s * A[5 * p + k]!; }
    x += A[4]! / A[0]!; y += A[9]! / A[6]!; z += A[14]! / A[12]!; h += A[19]! / A[18]!;
  }
  if (Math.hypot(x - at[0]!, y - at[1]!, z - at[2]!) < 0.01) { at[0] = x; at[1] = y; at[2] = z; }
  return crystal.nearest(at[0]!, at[1]!, at[2]!);
}
