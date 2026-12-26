/** The version of the feature interface, which is the layer descriptions' own, and the ranges a feature may ask of it. */
import { ENGINE_API } from "../engine/layers/migrate";

export { ENGINE_API };

type Version = [number, number, number];

const PART = /^(\^|~|>=|<=|>|<|=)?v?(\d+|[x*])(?:\.(\d+|[x*]))?(?:\.(\d+|[x*]))?$/;

const compare = (a: Version, b: Version): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** The versions one comparator takes in, as `[least, first past]`; null for text that is no comparator. */
function span(text: string): [Version | null, Version | null] | null {
  const found = PART.exec(text);
  if (!found) return null;
  const operator = found[1] ?? "";
  const given = found.slice(2).filter((part) => part !== undefined && /^\d+$/.test(part)).map(Number);
  const least: Version = [given[0] ?? 0, given[1] ?? 0, given[2] ?? 0];
  const past = (place: number): Version | null => {
    if (place < 0) return null;
    return least.map((part, at) => (at < place ? part : at === place ? part + 1 : 0)) as Version;
  };
  const whole = past(given.length - 1);
  switch (operator) {
    case ">=": return [least, null];
    case ">": return [whole, null];
    case "<": return [null, least];
    case "<=": return [null, whole];
    case "~": return [least, past(Math.min(1, given.length - 1))];
    case "^": {
      const first = given.findIndex((part) => part > 0);
      return [least, past(first < 0 ? given.length - 1 : first)];
    }
    default: return [least, whole];
  }
}

/** Whether `version` lies in a semver range such as `>=0.2 <0.3`, `^0.2` or `0.2.x || 0.3`; null for a range that cannot be read. */
export function satisfies(range: string, version: string = ENGINE_API): boolean | null {
  const at = version.split(".").map(Number) as Version;
  let any = false;
  for (const choice of range.split("||")) {
    const words = choice.replace(/([<>=~^])\s+/g, "$1").trim().split(/\s+/);
    let every = true;
    for (const word of words) {
      const allowed = span(word);
      if (!allowed) return null;
      const [least, past] = allowed;
      if ((least && compare(at, least) < 0) || (past && compare(at, past) >= 0)) every = false;
    }
    any ||= every;
  }
  return any;
}
