/** Descriptions written by an older engine, converted when they are read. Contract: spec/engine/layers.md, Description and version. */
import { refuse } from "./resources";

export const ENGINE_API = "0.2.0";
type Written = Record<string, unknown>;
/** What each older line of the API changes to reach the next; the result carries the version it reached. */
const CONVERSIONS: Record<string, (value: Written) => Written> = {
  "0.1": value => ({ ...value, engineApi: "0.2.0" }),
};
const parts = (version: string): number[] => version.split(".").map(Number);
const newer = (version: string, than: string): boolean => {
  const [a, b] = [parts(version), parts(than)], at = a.findIndex((value, index) => value !== b[index]);
  return at >= 0 && a[at] > b[at];
};

/** `value` as this engine writes it; one from a newer engine is refused by both versions. Anything unversioned is left for the schema. */
export function migrate(value: unknown): unknown {
  let written = value as Written;
  while (typeof written?.engineApi === "string" && /^\d+\.\d+\.\d+$/.test(written.engineApi) && written.engineApi !== ENGINE_API) {
    const version = written.engineApi, convert = CONVERSIONS[parts(version).slice(0, 2).join(".")];
    if (newer(version, ENGINE_API)) refuse("engineApi", `version ${ENGINE_API} or older; this layer was written by version ${version}`);
    if (!convert) refuse("engineApi", `version ${ENGINE_API}, or one it can convert; this layer was written by version ${version}`);
    written = convert(written);
  }
  return written;
}
