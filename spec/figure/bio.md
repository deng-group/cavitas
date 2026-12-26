# Figure: proteins and nucleic acids as ribbons

## Demand

- "build a protein renderer with another agent so that its bio compatible.
  consider make a bio option at relevant spot" *(user, 2026-12-26)*

Sources:

| What is taken | From |
| --- | --- |
| A ribbon guided by the peptide planes: a curve along the chain, its wide side along each plane's C=O, smoothed as a quadratic B-spline of the planes' directions | [Carson & Bugg 1986](https://doi.org/10.1016/0263-7855(86)80010-8) |
| Helices as coiled ribbons, strands as arrows towards the C-terminus, the rest as a thin coil | [Richardson 1981](https://doi.org/10.1016/S0065-3233(08)60520-3) |
| Strand points averaged 1:2:1 with their neighbours, so a pleated strand lies flat; an arrowhead 1.5 times the strand's width | [Mol*](https://doi.org/10.1093/nar/gkab314), its [polymer trace](https://github.com/molstar/molstar/tree/master/src/mol-repr/structure/visual) |
| Helices and strands from the backbone's hydrogen bonds | [Kabsch & Sander 1983](https://doi.org/10.1002/bip.360221211), checked against [DSSP 4](https://doi.org/10.1002/pro.70208) |
| What the columns of an `ATOM`, `HELIX` and `SHEET` record are | [wwPDB format 3.3](https://www.wwpdb.org/documentation/file-format-content/format33/v3.3.html) |
| What the items of `_atom_site`, `_struct_conf` and `_struct_sheet_range` are | [PDBx/mmCIF dictionary](https://mmcif.wwpdb.org/dictionaries/mmcif_pdbx_v50.dic/Index/) |
| The length of a cubic's end tangents that follow a circle | [Goldapp 1991](https://doi.org/10.1016/0167-8396(91)90007-X) |
| The chains' colours: qualitative schemes safe for colour-blind readers | [Tol](https://sronpersonalpages.nl/~pault/) |

## Behaviour

### What a file says of its atoms

A PDB or PDBx/mmCIF file's chain, residue name and number, insertion code, atom
name, alternate location, `HETATM` and B factor, and its helix and sheet
records, are kept beside its sites, the same from the app, the browser and
Python. They stand in the document's `residues`, columns of indices into short
lists of names. A file without at least two residues of a protein or a nucleic
acid has no such member, and its document is byte for byte what it was.

- Chains, residue numbers and names are the author's (`auth_*` in mmCIF, the
  label's own where a file has no author's), the ones a paper names. A PDB row
  with a blank chain takes its segment name where it has one.
- Atoms of one chain, number, insertion code, name and record kind that stand
  together in the file are one residue. An atom name that comes a second time at
  the same alternate location starts the next residue, so unnumbered solvent
  molecules stay apart.
- A helix or strand is a first and a last residue. A record naming a residue the
  file does not hold is left out.
- A run takes them from its first frame, and an XTC from its topology.

A feature reads them from `api.run.residues`
([extensions](../engine/extensions.md)).

### Bio

**Bio** is a feature like any other, `cavitas.bio`, that stands only while the
structure on screen has a chain of at least two linked residues. A crystal
never shows it: no tile, no choice, no setting, no work.

- **It is offered where atoms' drawing is chosen**: a fifth choice, Bio, beside
  Covalent, Whole, Ball and Stick in Structure, Atoms and bonds. While it is
  chosen its own settings stand under the choices. Choosing one of the other
  four puts the ribbon away and draws every atom.
- **A file with chains opens as a ribbon.** What was chosen is remembered with
  the structure, travels in a frame card and an exported page, and is set from
  Python and by an agent like any feature's setting:
  `View(..., feature_settings={"cavitas.bio": {"ribbon": False}})`,
  `view.agent.set(cavitas_bio_color="structure")`, `cavitas set
  cavitas_bio_color=structure`.
- Its page has the ribbon's eye and the same settings.
- A structure with chains is not searched for cavities as it opens; Find
  cavities searches it when asked. Nothing of the crystal it was solved in is
  drawn until it is asked for: no box, no copies past its faces. Every atom
  stands where the file has it, and the view is framed about the atoms.

| Setting | Values | Default |
| --- | --- | --- |
| `ribbon` | on or off | on |
| `color` | `chain`, `structure`, `residue`, `position`, `b-factor` | `chain` |
| `width` | Å, of helices and strands | 2.6 |
| `thickness` | Å, of every ribbon and coil | 0.5 |
| `ligands` | on or off | on |
| `waters` | on or off | off |

### The ribbon

- **A residue is of a chain** when it has a trace atom (`CA`, or `C4'` in a
  nucleotide, `P` where that is all there is) and is linked to its neighbour in
  the file: the bond from `C` to `N`, or from `O3'` to `P`, no longer than
  2.5 Å, or, where a file holds only trace atoms, no more than 4.5 Å between
  `CA` and 8 Å between nucleotides. Two residues that are not linked have no
  ribbon between them. A linked residue is of the chain whatever its name and
  record, so a modified one is not a hole.
- **Everything else is drawn as atoms** at the scene's own sizes: ligands, ions,
  sugars and single residues with `ligands`, waters with `waters`.
- Alternate locations: the chain follows the first one listed.
- **The curve passes through the trace atoms**, through a strand's 1:2:1 means.
  Between two points it is the cubic that follows a circle where the points lie
  on one, so a helix is round from every side with no number to tune.
- **The wide side** lies along each peptide plane, across the line between the
  two trace atoms. Two neighbouring planes that point apart are the same ribbon
  turned half round, which its cross-section does not show, so the ribbon turns
  the short way at every residue and nothing has to be remembered along the
  chain or from frame to frame.
- Helices and coils have a round edge, and a helix swells from the coil and
  shrinks back within its first and last residue. A strand has a square edge and
  ends in an arrowhead over its last residue.
- **A nucleic acid** is a cord along its backbone with each base as its filled
  rings on a stem.
- **A frame moves the ribbon with the atoms.** Its points are the atoms' own
  places on the card, so a played run sends nothing for it and the ribbon is
  exact on every frame. Helices and strands are those of the first frame.

### Helices and strands

The file's own records are used where it has any. Otherwise they are worked out
from the first frame's backbone after Kabsch and Sander: a hydrogen bond where
the electrostatic energy is under −0.5 kcal/mol, helices of two turns in a row
(three, four or five residues a turn, the 4-turn first), strands from ladders of
bridges with their bulges. A strand of one residue is drawn as coil.

### Colour

- `chain`: a colour a chain in the file's order, twelve colours taken round.
- `structure`: helix, strand, coil, nucleic acid.
- `residue`: nonpolar, polar, acidic and basic side chains, and the four bases.
- `position`: from the first residue of a chain to its last, blue to red.
- `b-factor`: each residue's mean, from the 5th to the 95th percentile. Offered
  only where the file has them.

The key names the colours, for chains where there are two to twelve.

### Naming a residue

The residue under the pointer is named beside it, on the ribbon, a base or an
atom: `Leu 45 · A`, its name, number with insertion code, and chain. A click
keeps the name until the next click. In a run it goes with its atom.

## Never

- Bio, or any trace of it, on a structure without chains.
- A ribbon over a gap in the chain.
- A choice of its own that says what is drawn beside the four that say it: Bio
  is one of them.
- A ribbon built in the page a frame at a time.
- Anything Bio needs that an outside feature could not use.

## Where it lives

- The columns: `rust/cavitas-core` (`Residues`), read in
  `rust/cavitas-io/src/desktop/{pdb,mmcif,residues}.rs`, written by
  `rust/cavitas-scene/src/residues.rs`; in Python `cavitas/residues.py`; in the
  page `web/src/document/residues.ts`.
- The feature: `web/src/features/bio/`: `index.ts`, `chains.ts` (what is linked),
  `secondary.ts` (helices and strands), `ribbon.ts` (the layer), `colors.ts`,
  `names.ts`.
- The strip itself is a layer's `ribbon` shape ([layers](../engine/layers.md)).

## Checks

- `rust/cavitas-io/tests/residues.rs` and `tests/test_residues.py`: the same
  entries read by both against one stored answer.
- `web/scripts/bio.test.ts`: chains, gaps, alternate locations, modified
  residues, ligands and waters; helices and strands against DSSP's own answers
  for the stored entries; colours; that a crystal has nothing of it.
- `web/scripts/layer-pieces.test.ts`: a ribbon's rows, its paths and the faces
  that close it.
- `web/scripts/bio.check.mjs`: in a browser with both renderers: a protein and a
  nucleic acid drawn, moved with a run, cut, named under the pointer; a ribbon on
  a circle against that circle's tube; Bio among the ways of drawing atoms, and
  the choice kept; a crystal without it.
- `tests/data/bio/README.md` names each stored entry and its licence.
