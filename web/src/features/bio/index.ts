/** Bio: proteins and nucleic acids drawn as ribbons. A feature like any other, which stands only where a file has chains (`spec/figure/bio.md`). */
import type { Feature, Hit, LayerDescription } from "../../feature/public";
import { chainsOf } from "./chains";
import { coloringOf, SCHEMES, type Scheme } from "./colors";
import { residueName, siteUnder } from "./names";
import { drawnOf, ribbonLayer } from "./ribbon";
import { elementsOf } from "./secondary";

export const bio: Feature = {
  id: "cavitas.bio",
  name: "Bio",
  engineApi: ">=0.2 <0.3",
  // Two strands wound round one another.
  icon: "M7 3c0 6 10 6 10 12v6M17 3c0 6-10 6-10 12v6M8.5 6h7M8.5 18h7",
  fits: (run) => run.residues !== null,
  async activate(api) {
    const { run } = api, residues = run.residues!;
    const schemes = (Object.keys(SCHEMES) as Scheme[]).filter((scheme) => scheme !== "b-factor" || residues.b);
    const settings = api.settings({
      ribbon: { type: "boolean", default: true, label: "Ribbon", drawing: { title: "Bio", note: "Chains as ribbons; ligands and ions as atoms." } },
      color: { type: "string", default: "chain", enum: schemes, labels: schemes.map((scheme) => SCHEMES[scheme]), label: "Colour" },
      width: { type: "number", default: 2.6, minimum: 0.5, maximum: 6, step: 0.1, label: "Width · Å" },
      thickness: { type: "number", default: 0.5, minimum: 0.1, maximum: 2, step: 0.05, label: "Thickness · Å" },
      ligands: { type: "boolean", default: true, label: "Ligands and ions" },
      waters: { type: "boolean", default: false, label: "Waters" },
    });
    const positions = await run.positions(0), chains = chainsOf(residues, positions), elements = elementsOf(residues, chains, positions);
    const drawn = drawnOf(residues, chains, elements);
    const describe = () => ribbonLayer(api.shapes, drawn, {
      width: settings.width.value, thickness: settings.thickness.value, ligands: settings.ligands.value, waters: settings.waters.value,
    }, coloringOf(settings.color.value as Scheme, residues, chains, elements), settings.ribbon);
    let ribbon: LayerDescription | null = null;
    const drawAgain = api.layers.follow("ribbon", () => ({ shapes: ribbon ??= describe() }));
    api.on("setting", ({ name }) => {
      if (name === "ribbon") return;
      ribbon = null;
      drawAgain();
    });

    let pinned: Hit | null = null, named = -1, label: LayerDescription | null = null;
    const nameAgain = api.layers.follow("name", () => label && { shapes: label, passing: true });
    const name = (hit: Hit | null) => {
      const site = siteUnder(hit, chains, drawn.bases), residue = site < 0 ? -1 : residues.residueOf[site];
      if (residue === named) return;
      named = residue;
      if (residue < 0) { label = null; return nameAgain(); }
      // In a run the name goes with its atom.
      const at = run.frames > 1 ? { site, image: hit!.kind === "atom" ? hit!.image : [0, 0, 0] as [number, number, number] } : { cartesian: hit!.point };
      label = api.shapes.labels([at], [residueName(residues, residue)], { size: 13, leader: true, periodicity: "none" });
      nameAgain();
    };
    api.on("hover", (hit) => name(hit ?? pinned));
    api.on("click", (hit) => { pinned = hit; name(hit); });
  },
};
