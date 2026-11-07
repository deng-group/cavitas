import type { SceneDocument, Vec3 } from "../types";
import { COVALENT_RADII } from "./elements";
import { shortest } from "../viewer/step";
import { periodic } from "./measure";
import { sitesOf } from "../document/sites";
import { bondsOf } from "../document/bonds";

/**
 * The Find box: a few words that name atoms, read the way a search box is.
 *
 * VMD, PyMOL and OVITO each have a selection language, and each has to be
 * learnt before it is any use (`element O and within 3 of index 12`, `name O
 * and (resn HOH around 3)`). This keeps what those have in common and drops
 * the keywords a reader would have to remember:
 *
 *     O  Zn          an element, by its symbol
 *     12  3-10       an index (0-based, the file's order), or a range of them
 *     guest  framework  all  selected
 *     O, 12  or  O 12   either of them
 *     O and guest       both
 *     not H             everything but
 *     within 3 of 12    within 3 Å of atom 12, through the nearest image
 *     bonded to 12      atom 12's bonded neighbours, not atom 12
 *
 * One rule of precedence: `and`, `not`, `within … of` and `bonded to` bind
 * before the comma or the space. Parentheses group.
 */

export interface FindContext {
  document: SceneDocument;
  /** Where each site stands in the frame the scene rests on; asked only by `within`. */
  positions(): readonly Vec3[];
  /** The sites selected now, for `selected`. */
  selected: readonly number[];
}

export type FindResult = { sites: number[] } | { error: string };

type Token =
  | { kind: "word"; text: string }
  | { kind: "number"; text: string; value: number }
  | { kind: "range"; text: string; from: number; to: number }
  | { kind: "("; text: string }
  | { kind: ")"; text: string }
  | { kind: ","; text: string };

type Node =
  | { kind: "all" }
  | { kind: "none" }
  | { kind: "guest" }
  | { kind: "framework" }
  | { kind: "selected" }
  | { kind: "element"; symbol: string }
  | { kind: "index"; from: number; to: number }
  | { kind: "not"; of: Node }
  | { kind: "and"; terms: Node[] }
  | { kind: "or"; terms: Node[] }
  | { kind: "within"; radius: number; of: Node }
  | { kind: "bonded"; of: Node };

class QueryError extends Error {}

const WORDS: Record<string, Node["kind"]> = {
  all: "all",
  none: "none",
  guest: "guest",
  guests: "guest",
  framework: "framework",
  selected: "selected",
};

/** Words that join or qualify the others, which can never start a term. */
const JOINERS = new Set(["and", "or", "of", "to"]);

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /\s*(?:(\d+)\s*-\s*(\d+)|(\d+(?:\.\d+)?|\.\d+)|([A-Za-z_]+)|([(),])|(\S))/y;
  let match: RegExpExecArray | null;
  while (pattern.lastIndex < text.length && (match = pattern.exec(text))) {
    const [whole, from, to, number, word, mark, other] = match;
    if (from !== undefined) tokens.push({ kind: "range", text: whole.trim(), from: Number(from), to: Number(to) });
    else if (number !== undefined) tokens.push({ kind: "number", text: number, value: Number(number) });
    else if (word !== undefined) tokens.push({ kind: "word", text: word });
    else if (mark !== undefined) tokens.push({ kind: mark as "(" | ")" | ",", text: mark });
    else if (other !== undefined) throw new QueryError(`"${other}" is not part of a query`);
  }
  return tokens;
}

/** A symbol in its proper case, or null when no element is spelt so. */
function elementOf(word: string): string | null {
  const proper = word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  return proper in COVALENT_RADII ? proper : null;
}

function parse(tokens: Token[]): Node {
  let at = 0;
  const peek = (): Token | undefined => tokens[at];
  const isWord = (token: Token | undefined, text: string): boolean =>
    token?.kind === "word" && token.text.toLowerCase() === text;
  const after = (): string => {
    const token = tokens[at - 1];
    return token ? ` after "${token.text}"` : "";
  };

  // Everything side by side, or between commas, is one of several.
  const list = (): Node => {
    const terms = [both()];
    for (;;) {
      const next = peek();
      if (next?.kind === "," || isWord(next, "or")) {
        at += 1;
        terms.push(both());
      } else if (next && next.kind !== ")" && !(next.kind === "word" && JOINERS.has(next.text.toLowerCase()))) {
        terms.push(both());
      } else break;
    }
    return terms.length === 1 ? terms[0] : { kind: "or", terms };
  };

  const both = (): Node => {
    const terms = [unary()];
    while (isWord(peek(), "and")) {
      at += 1;
      terms.push(unary());
    }
    return terms.length === 1 ? terms[0] : { kind: "and", terms };
  };

  const unary = (): Node => {
    const token = peek();
    if (!token) throw new QueryError(`something to find is missing${after()}`);
    if (isWord(token, "not")) {
      at += 1;
      return { kind: "not", of: unary() };
    }
    if (isWord(token, "within")) {
      at += 1;
      const radius = peek();
      if (radius?.kind !== "number") throw new QueryError(`a distance in Å is missing after "within"`);
      at += 1;
      if (!isWord(peek(), "of")) throw new QueryError(`"of" is missing after "within ${radius.text}"`);
      at += 1;
      return { kind: "within", radius: radius.value, of: unary() };
    }
    if (isWord(token, "bonded")) {
      at += 1;
      if (!isWord(peek(), "to")) throw new QueryError(`"to" is missing after "bonded"`);
      at += 1;
      return { kind: "bonded", of: unary() };
    }
    return primary();
  };

  const primary = (): Node => {
    const token = tokens[at];
    at += 1;
    switch (token.kind) {
      case "(": {
        const inside = list();
        if (peek()?.kind !== ")") throw new QueryError(`a ")" is missing`);
        at += 1;
        return inside;
      }
      case ")":
        throw new QueryError(`a ")" has no "(" before it`);
      case ",":
        throw new QueryError(`a "," has nothing before it`);
      case "number":
        if (!Number.isInteger(token.value)) throw new QueryError(`"${token.text}" is not an atom's index`);
        return { kind: "index", from: token.value, to: token.value };
      case "range":
        if (token.to < token.from) throw new QueryError(`"${token.text}" runs backwards`);
        return { kind: "index", from: token.from, to: token.to };
      case "word": {
        const lower = token.text.toLowerCase();
        const named = WORDS[lower];
        if (named) return { kind: named } as Node;
        if (JOINERS.has(lower)) throw new QueryError(`"${token.text}" needs something before it`);
        const symbol = elementOf(token.text);
        if (symbol) return { kind: "element", symbol };
        throw new QueryError(`"${token.text}" is not an element or a word I know`);
      }
    }
  };

  if (!tokens.length) throw new QueryError("nothing to find");
  const node = list();
  if (at < tokens.length) {
    const token = tokens[at];
    throw new QueryError(token.kind === ")" ? `a ")" has no "(" before it` : `"${token.text}" needs something before it`);
  }
  return node;
}

const neighboursOf = new WeakMap<SceneDocument, number[][]>();

/** Each site's bonded neighbours, inside the cell and across its faces, built once per document. */
export function neighbours(document: SceneDocument): number[][] {
  let found = neighboursOf.get(document);
  if (!found) {
    found = Array.from({ length: sitesOf(document).length }, () => []);
    const bonds = bondsOf(document);
    for (let bond = 0; bond < bonds.length; bond += 1) {
      found[bonds.start(bond)]?.push(bonds.end(bond));
      found[bonds.end(bond)]?.push(bonds.start(bond));
    }
    neighboursOf.set(document, found);
  }
  return found;
}

function evaluate(node: Node, context: FindContext): Uint8Array {
  const { document } = context;
  const count = sitesOf(document).length;
  const mask = new Uint8Array(count);
  switch (node.kind) {
    case "all":
      return mask.fill(1);
    case "none":
      return mask;
    case "guest":
      for (const site of document.guestIndices) if (site < count) mask[site] = 1;
      return mask;
    case "framework": {
      mask.fill(1);
      for (const site of document.guestIndices) if (site < count) mask[site] = 0;
      return mask;
    }
    case "selected":
      for (const site of context.selected) if (site < count) mask[site] = 1;
      return mask;
    case "element":
      sitesOf(document).symbols().forEach((symbol, index) => {
        if (symbol === node.symbol) mask[index] = 1;
      });
      return mask;
    case "index": {
      if (node.to >= count) {
        const past = node.from === node.to ? `index ${node.to}` : `${node.from}-${node.to}`;
        throw new QueryError(`${past} is past the last atom (${count - 1})`);
      }
      return mask.fill(1, node.from, node.to + 1);
    }
    case "not": {
      const inner = evaluate(node.of, context);
      for (let site = 0; site < count; site += 1) mask[site] = inner[site] ? 0 : 1;
      return mask;
    }
    case "and": {
      mask.fill(1);
      for (const term of node.terms) {
        const inner = evaluate(term, context);
        for (let site = 0; site < count; site += 1) mask[site] &= inner[site];
      }
      return mask;
    }
    case "or": {
      for (const term of node.terms) {
        const inner = evaluate(term, context);
        for (let site = 0; site < count; site += 1) mask[site] |= inner[site];
      }
      return mask;
    }
    case "bonded": {
      const from = evaluate(node.of, context);
      const bonded = neighbours(document);
      for (let site = 0; site < count; site += 1) {
        if (from[site]) for (const other of bonded[site]) mask[other] = 1;
      }
      for (let site = 0; site < count; site += 1) if (from[site]) mask[site] = 0;
      return mask;
    }
    case "within":
      return within(evaluate(node.of, context), node.radius, context);
  }
}

/**
 * Every site within `radius` of a marked one, through the nearest image.
 *
 * The sites are filed into bins at least `radius` wide across each pair of
 * faces, so each marked site is compared with the bins around its own rather
 * than with every site: a structure of a million atoms is answered in about
 * the time it takes to file them.
 */
function within(from: Uint8Array, radius: number, context: FindContext): Uint8Array {
  const { document } = context;
  const count = sitesOf(document).length;
  const mask = new Uint8Array(count);
  const centres: number[] = [];
  for (let site = 0; site < count; site += 1) if (from[site]) centres.push(site);
  if (!centres.length) return mask;
  const positions = context.positions();
  const reach = radius * radius;
  const lattice = document.lattice;

  if (!periodic(lattice)) {
    for (let site = 0; site < count; site += 1) {
      const [x, y, z] = positions[site];
      for (const centre of centres) {
        const [cx, cy, cz] = positions[centre];
        if ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2 <= reach) {
          mask[site] = 1;
          break;
        }
      }
    }
    return mask;
  }

  const { matrix, inverse } = lattice;
  // How wide the cell is across each pair of faces, which bounds how many bins fit.
  const widths = [0, 1, 2].map((axis) => {
    const [u, v] = [matrix[(axis + 1) % 3], matrix[(axis + 2) % 3]];
    const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
    return lattice.volume / area;
  });
  const bins = widths.map((width) => Math.max(1, Math.min(64, Math.floor(width / Math.max(radius, 1e-6))))) as Vec3;
  const binOf = (point: Vec3): Vec3 =>
    [0, 1, 2].map((column) => {
      const fraction = point[0] * inverse[0][column] + point[1] * inverse[1][column] + point[2] * inverse[2][column];
      const wrapped = fraction - Math.floor(fraction);
      return Math.min(bins[column] - 1, Math.floor(wrapped * bins[column]));
    }) as Vec3;
  const filed = new Map<number, number[]>();
  const key = (a: number, b: number, c: number) => (a * bins[1] + b) * bins[2] + c;
  for (let site = 0; site < count; site += 1) {
    const [a, b, c] = binOf(positions[site]);
    const list = filed.get(key(a, b, c));
    if (list) list.push(site);
    else filed.set(key(a, b, c), [site]);
  }
  // The bins either side along each axis, or every bin when fewer than three fit.
  const around = (bin: number, total: number): number[] =>
    total < 3 ? Array.from({ length: total }, (_, at) => at) : [(bin + total - 1) % total, bin, (bin + 1) % total];

  for (const centre of centres) {
    const here = positions[centre];
    const [a, b, c] = binOf(here);
    for (const i of around(a, bins[0])) for (const j of around(b, bins[1])) for (const k of around(c, bins[2])) {
      for (const site of filed.get(key(i, j, k)) ?? []) {
        if (mask[site]) continue;
        const way = shortest(matrix, inverse, here, positions[site]);
        if (way[0] * way[0] + way[1] * way[1] + way[2] * way[2] <= reach) mask[site] = 1;
      }
    }
  }
  return mask;
}

/** The sites a query names, in the file's order, or what it could not read. */
export function findAtoms(text: string, context: FindContext): FindResult {
  try {
    const mask = evaluate(parse(tokenize(text)), context);
    const sites: number[] = [];
    for (let site = 0; site < mask.length; site += 1) if (mask[site]) sites.push(site);
    return { sites };
  } catch (error) {
    if (error instanceof QueryError) return { error: error.message };
    throw error;
  }
}
