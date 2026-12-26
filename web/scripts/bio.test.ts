/** Bio (`spec/figure/bio.md`): chains, helices and strands, colours and the layer it draws, on the entries of `tests/data/bio`; and that a crystal has nothing of it. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { residuesOf, type Residues } from "../src/document/residues";
import { bindLayer } from "../src/engine/layers/binding";
import * as shapes from "../src/engine/layers/shapes";
import { addFeature, isRunning, removeFeature, useFeatures } from "../src/feature/registry";
import { useContributed, writeContributed } from "../src/feature/settings";
import type { Hit } from "../src/feature/types";
import { applyKeywords } from "../src/lib/keywords";
import { bio } from "../src/features/bio";
import { chainsOf } from "../src/features/bio/chains";
import { coloringOf } from "../src/features/bio/colors";
import { residueName, siteUnder } from "../src/features/bio/names";
import { drawnOf, hiddenSites, ribbonLayer, sections } from "../src/features/bio/ribbon";
import { COIL, elementsOf, HELIX, STRAND } from "../src/features/bio/secondary";
import { layersFor, savedLayers } from "../src/state/layers";
import { disposeRuntime, type Runtime } from "../src/state/runtime";
import { useScene } from "../src/state/store";
import type { SceneDocument } from "../src/types";
import { scene, viewer } from "./feature.fixture";

const under = vi.hoisted(() => ({ hit: null as Hit | null }));
vi.mock("../src/viewer/hit", () => ({ hitAt: async () => under.hit }));
Object.assign(window, { innerWidth: 1200, innerHeight: 800 });
vi.stubGlobal("requestAnimationFrame", (run: () => void) => setTimeout(run, 0));

interface Entry { residues: NonNullable<SceneDocument["residues"]>; symbols: string; positions: string; dssp: Record<string, string> }
const entries = JSON.parse(readFileSync(join(__dirname, "../../tests/data/bio/page.json"), "utf8")) as Record<string, Entry>;
const read = (name: string) => {
  const { residues: packed, positions, symbols, dssp } = entries[name], bytes = Uint8Array.from(atob(positions), (letter) => letter.charCodeAt(0));
  const residues = residuesOf({ residues: packed })!, at = new Float32Array(bytes.buffer), chains = chainsOf(residues, at);
  return { residues, positions: at, symbols: symbols.split(" "), dssp, chains, elements: elementsOf(residues, chains, at) };
};
const named = (residues: Residues, residue: number): string => `${residues.chains[residues.chainOf[residue]]}${residues.number[residue]}${residues.insertions.get(residue) ?? ""}`;
const LOOK = { width: 2.6, thickness: 0.5, ligands: true, waters: false };

const made: Runtime[] = [];
afterEach(() => { for (const runtime of made.splice(0)) disposeRuntime(runtime); under.hit = null; });
const settle = () => new Promise((done) => setTimeout(done, 20));
function open(name: string): Runtime {
  const { symbols, positions } = read(name);
  const sites = symbols.map((symbol, at) => { const cartesian = Array.from(positions.subarray(at * 3, at * 3 + 3)) as [number, number, number]; return { symbol, cartesian, fractional: cartesian }; });
  const runtime = viewer({ ...scene(100), sites, residues: entries[name].residues });
  made.push(runtime);
  return runtime;
}

describe("chains", () => {
  it("links every residue of a whole chain, one path a chain", () => {
    const crambin = read("1crn.pdb").chains, dna = read("1bna.pdb");
    expect([crambin.residues.length, ...crambin.paths]).toEqual([46, 0, 46]);
    expect([...dna.chains.paths]).toEqual([0, 12, 24]);
    expect(dna.chains.nucleic.every(Boolean)).toBe(true);
    // The first nucleotide of a strand has no phosphate, and is a link all the same.
    expect(dna.residues.names[dna.residues.nameOf[dna.chains.residues[0]]]).toBe("DC");
  });
  it("breaks where residues are missing, and only there", () => {
    const { residues, positions } = read("1crn.pdb"), moved = positions.slice();
    const gap = Array.from(residues.residueOf).findIndex((residue) => residue === 20);
    for (let site = gap; site < residues.residueOf.length; site += 1) moved[site * 3] += 5;
    const { paths, residues: links } = chainsOf(residues, moved);
    expect([...paths]).toEqual([0, 20, 46]);
    expect(links.length).toBe(46);
  });
  it("takes numbers with insertion codes and jumps in them for the unbroken chain they are", () => {
    const { chains, residues } = read("2ptn.pdb");
    expect([...chains.paths]).toEqual([0, 223]);
    expect(chains.residues.some((residue) => residues.insertions.has(residue))).toBe(true);
  });
  it("follows the first of two residues in one place and the first alternate location, and draws neither second as a ligand", () => {
    const { chains, residues, positions } = read("1ejg.pdb");
    expect([residues.count, chains.residues.length]).toEqual([48, 46]);
    expect(chains.linked.every(Boolean)).toBe(true);
    const twice = [...residues.alternates].filter(([site, name]) => name === "B" && residues.atoms[residues.atomOf[site]] === "CA").map(([site]) => site);
    expect(twice.length).toBeGreaterThan(0);
    for (const site of twice) expect(chains.traces).not.toContain(site);
    expect(positions.length / 3).toBe(residues.residueOf.length);
  });
  it("hides what the ribbons stand for and the waters, and keeps the ion", () => {
    const { residues, chains, symbols } = read("2ptn.pdb");
    const seen = (look: Partial<typeof LOOK>) => { const hidden = new Set(hiddenSites(residues, chains, { ...LOOK, ...look })); return symbols.filter((_, site) => !hidden.has(site)); };
    expect(seen({})).toEqual(["Ca"]);
    expect(seen({ ligands: false })).toEqual([]);
    expect(seen({ waters: true }).filter((symbol) => symbol === "O")).toHaveLength(82);
  });
});

describe("helices and strands", () => {
  it.each(["1crn.pdb", "1ejg.pdb", "2ptn.pdb", "1l2y.pdb"])("%s: every residue is what DSSP calls it", (name) => {
    const { residues, positions, chains, dssp } = read(name), bare = { ...residues, helices: [], strands: [] };
    const { kind } = elementsOf(bare, chains, positions);
    const own = Array.from(chains.residues, (residue, point) => `${named(residues, residue)} ${"-HE"[kind[point]]}`);
    expect(own).toEqual(Array.from(chains.residues, (residue) => { const key = named(residues, residue), said = dssp[key]; return `${key} ${"HGI".includes(said || "-") ? "H" : said === "E" ? "E" : "-"}`; }));
  });
  it("are the file's own where it records them", () => {
    const { residues, elements, chains } = read("1crn.pdb");
    const of = (which: number) => Array.from(chains.residues).filter((_, point) => elements.kind[point] === which).map((residue) => residues.number[residue]);
    expect(of(HELIX)).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 23, 24, 25, 26, 27, 28, 29, 30]);
    expect(of(STRAND)).toEqual([1, 2, 3, 4, 32, 33, 34, 35]);
    expect(of(COIL)).toHaveLength(17);
  });
});

describe("the ribbon", () => {
  it("swells into a helix and out of it, and ends a strand in an arrowhead", () => {
    const { chains, elements } = read("1crn.pdb"), { widths, square, smooth } = sections(chains, elements, LOOK), at = (point: number) => [...widths.subarray(point * 2, point * 2 + 2)].map((width) => Number(width.toFixed(3)));
    expect([at(5), at(6), at(7), at(17), at(18)]).toEqual([[0.5, 0.5], [0.5, 2.6], [2.6, 2.6], [2.6, 0.5], [0.5, 0.5]]);
    expect([at(0), at(1), at(2), at(3)]).toEqual([[2.6, 2.6], [2.6, 2.6], [3.9, 0.5], [0.5, 0.5]]);
    expect([...square.subarray(0, 4)]).toEqual([1, 1, 1, 0]);
    expect([...smooth.subarray(0, 5)]).toEqual([1, 1, 1, 1, 0]);
  });
  it.each(["1crn.pdb", "1ejg.pdb", "2ptn.pdb", "1l2y.pdb", "1bna.pdb"])("%s: a layer the engine takes in every colour", async (name) => {
    const { residues, chains, elements } = read(name), drawn = drawnOf(residues, chains, elements);
    for (const scheme of ["chain", "structure", "residue", "position", ...(residues.b ? ["b-factor"] as const : [])] as const) {
      const layer = ribbonLayer(shapes, drawn, LOOK, coloringOf(scheme, residues, chains, elements), { setting: "ribbon" });
      const bound = await bindLayer(layer, { sites: residues.residueOf.length, frames: 1, setting: () => true });
      const kinds = bound.frames[0]!.primitives.map(({ primitive }) => primitive);
      expect(kinds).toEqual(name === "1bna.pdb" ? ["ribbon", "mesh", "lines"] : ["ribbon"]);
    }
  });
  it("colours by chain, by place along each chain and by class", () => {
    const { residues, chains, elements } = read("1bna.pdb");
    expect(coloringOf("chain", residues, chains, elements).palette!.map(({ label }) => label)).toEqual(["A", "B"]);
    const { values } = coloringOf("position", residues, chains, elements);
    expect([0, 11, 12, 23].map((point) => values[chains.residues[point]])).toEqual([0, 1, 0, 1]);
    expect(coloringOf("residue", residues, chains, elements).palette!.map(({ label }) => label)).toEqual(["A", "C", "G", "T, U"]);
    expect(coloringOf("structure", residues, chains, elements).palette!.map(({ label }) => label)).toEqual(["Nucleic acid"]);
  });
  it("names the residue of a stretch, a base, a stem and an atom", () => {
    const dna = read("1bna.pdb"), { bases } = drawnOf(dna.residues, dna.chains, dna.elements), at = [0, 0, 0] as [number, number, number];
    const name = (hit: Hit) => residueName(dna.residues, dna.residues.residueOf[siteUnder(hit, dna.chains, bases)]);
    expect(name({ kind: "piece", layer: "ribbon", shape: "ribbon", number: 13, point: at })).toBe("DG 14 · B");
    expect(name({ kind: "piece", layer: "ribbon", shape: "mesh", number: 0, point: at })).toBe("DC 1 · A");
    expect(name({ kind: "piece", layer: "ribbon", shape: "lines", number: 0, point: at })).toBe("DC 1 · A");
    expect(name({ kind: "atom", site: 0, image: [0, 0, 0], point: at })).toBe("DC 1 · A");
    expect(siteUnder({ kind: "piece", layer: "other", shape: "ribbon", number: 0, point: at }, dna.chains, bases)).toBe(-1);
    const trypsin = read("2ptn.pdb"), inserted = [...trypsin.residues.insertions][0][0];
    expect(residueName(trypsin.residues, inserted)).toMatch(/^[A-Z][a-z]{2} \d+A · A$/);
  });
});

describe("the feature", () => {
  it("has nothing in a crystal, and stands where chains are", async () => {
    const crystal = viewer(scene(10));
    made.push(crystal);
    await addFeature(crystal, bio);
    expect(useFeatures.of(crystal).getState().features).toEqual([]);
    expect([useContributed.of(crystal).getState().settings.size, layersFor(crystal).entries.size]).toEqual([0, 0]);
    expect(isRunning(crystal, bio.id)).toBe(true);
    // A structure with chains put in its place brings it, and the crystal back takes it away whole.
    const protein = useScene.of(open("1crn.pdb")).getState().document, before = useScene.of(crystal).getState().document;
    useScene.of(crystal).getState().setDocument(protein);
    await settle();
    expect(useFeatures.of(crystal).getState().features.map(({ name }) => name)).toEqual(["Bio"]);
    expect([...layersFor(crystal).entries.keys()]).toEqual(["cavitas.bio:ribbon"]);
    useScene.of(crystal).getState().setDocument(before);
    await settle();
    expect(useFeatures.of(crystal).getState().features).toEqual([]);
    expect([useContributed.of(crystal).getState().settings.size, layersFor(crystal).entries.size]).toEqual([0, 0]);
  });
  it("opens as a ribbon, follows its settings, and writes them and not its layer with the scene", async () => {
    const runtime = open("2ptn.pdb"), layers = layersFor(runtime);
    await addFeature(runtime, bio);
    const width = () => (layers.entries.get("cavitas.bio:ribbon")!.frames[0]!.primitives[0].widths as Float32Array).reduce((most, own) => Math.max(most, own), 0);
    expect(width()).toBeCloseTo(3.9);
    expect(writeContributed(runtime, "cavitas.bio.width", 4)).toBeNull();
    await settle();
    expect(width()).toBeCloseTo(6);
    // An agent names it by its keyword, and hears what it may be.
    expect(applyKeywords(runtime, { cavitas_bio_color: "rainbow" })).toEqual({ error: expect.stringContaining('cavitas_bio_color takes "chain" | "structure" | "residue" | "position" | "b-factor"'), fix: expect.any(String) });
    expect(applyKeywords(runtime, { cavitas_bio_ribbon: false })).toEqual({ applied: ["cavitas_bio_ribbon"] });
    await new Promise((done) => setTimeout(done, 300));
    expect(useScene.of(runtime).getState().document.featureSettings).toEqual({ "cavitas.bio": { width: 4, ribbon: false } });
    expect([savedLayers(runtime), useScene.of(runtime).getState().document.layers]).toEqual([undefined, undefined]);
    await removeFeature(runtime, bio.id);
    expect(layers.entries.size).toBe(0);
  });
  it("opens where a scene left it, and says which of its settings do not fit", async () => {
    const runtime = open("1crn.pdb"), told: Error[] = [];
    runtime.boot.__CAVITAS_ERROR__ = (error: Error) => told.push(error);
    useScene.of(runtime).setState(({ document }) => ({ document: { ...document, featureSettings: { "cavitas.bio": { color: "structure", width: 99 } } } }));
    await addFeature(runtime, bio);
    const settings = useContributed.of(runtime).getState().settings;
    expect([settings.get("cavitas.bio.color")!.value, settings.get("cavitas.bio.width")!.value]).toEqual(["structure", 2.6]);
    expect(told.map(({ message }) => message)).toEqual(["cavitas: Bio (cavitas.bio) failed in its settings: width takes a number from 0.5 to 6, not 99"]);
  });
});
