# Proteins and nucleic acids for the tests

Entries of the [Protein Data Bank](https://www.rcsb.org), whose files are in the public domain
([CC0 1.0](https://www.wwpdb.org/about/usage-policies)). Each is cut to its cell, helices, strands, models and atoms.

| File | Entry | What it is here for |
| --- | --- | --- |
| `1crn.pdb`, `1crn.cif` | [1CRN](https://doi.org/10.2210/pdb1CRN/pdb), crambin | One chain with helices and strands, in both formats |
| `1ejg.pdb` | [1EJG](https://doi.org/10.2210/pdb1EJG/pdb), crambin at 0.54 Å | Alternate locations, places that hold either of two residues, hydrogens |
| `2ptn.pdb` | [2PTN](https://doi.org/10.2210/pdb2PTN/pdb), trypsin | Insertion codes, gaps in the numbers, strands, an ion, waters |
| `1l2y.pdb` | [1L2Y](https://doi.org/10.2210/pdb1L2Y/pdb), Trp-cage, its first 3 models | A run of models without a cell |
| `1bna.pdb` | [1BNA](https://doi.org/10.2210/pdb1BNA/pdb), a DNA dodecamer | Two strands, no recorded elements |
| `1ehz.pdb` | [1EHZ](https://doi.org/10.2210/pdb1EHZ/pdb), a transfer RNA | Modified nucleotides among the others, ions |

`dssp.json` is the secondary structure the [DSSP databank](https://pdb-redo.eu/dssp) gives these entries, whose files are
[free of copyright restrictions](https://pdb-redo.eu/dssp/license); DSSP is
[Hekkelman et al. 2025](https://doi.org/10.1002/pro.70208) and
[Kabsch & Sander 1983](https://doi.org/10.1002/bip.360221211). `generate.py` writes it, `expected.json` and `page.json`.
