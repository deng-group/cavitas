"""Write what the tests of chains and residues share, from the entries beside this file: run it after a reader changes.

``expected.json`` holds, for every entry, what the Rust and the Python reader both have to answer, as digests of a line a
site and a line a helix or strand (``columns``). ``page.json`` holds the scene's ``residues`` and coordinates of some of
them as a page gets them, with the secondary structure DSSP gives each residue (``dssp.json``, written by ``--dssp`` from
https://pdb-redo.eu/dssp), for the tests of the viewer.
"""

from __future__ import annotations

import base64
import hashlib
import json
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).parent
PAGE = ("1crn.pdb", "1ejg.pdb", "2ptn.pdb", "1l2y.pdb", "1bna.pdb")


def lines(residues) -> str:
    """Every column as text: a line a site, then a line a recorded helix and strand."""
    written = []
    for site, residue in enumerate(residues.of):
        written.append("|".join((
            residues.chains[residues.chain[residue]], str(residues.number[residue]), residues.insertion.get(int(residue), ""),
            residues.names[residues.name[residue]], "HETATM" if residues.hetero[residue] else "ATOM", str(int(residue)),
            residues.atoms[residues.atom[site]], residues.alternate.get(site, ""), f"{0 if residues.b is None else residues.b[site]:.2f}")))
    for kind, ranges in (("H", residues.helices), ("E", residues.strands)):
        for first, last in ranges:
            written.append(f"{kind}|{first}|{last}")
    return "\n".join(written) + "\n"


def expected() -> dict:
    from cavitas.residues import read_biomolecule

    entries = {}
    for path in sorted([*HERE.glob("*.pdb"), *HERE.glob("*.cif")]):
        structure, frames = read_biomolecule(path)
        residues = structure.residues
        entries[path.name] = {
            "sites": len(structure), "models": len(frames), "residues": len(residues), "chains": residues.chains,
            "helices": len(residues.helices), "strands": len(residues.strands), "periodic": bool(structure.lattice.pbc[0]),
            "columns": hashlib.sha256(lines(residues).encode()).hexdigest(),
            "symbols": hashlib.sha256(" ".join(structure.symbols).encode()).hexdigest(),
        }
    return entries


def page() -> dict:
    from cavitas.residues import read_biomolecule

    dssp = json.loads((HERE / "dssp.json").read_text())
    entries = {}
    for name in PAGE:
        structure, frames = read_biomolecule(HERE / name)
        entries[name] = {
            "residues": structure.residues.document(), "symbols": " ".join(structure.symbols),
            "positions": base64.b64encode(frames[0].astype("<f4").tobytes()).decode(), "dssp": dssp.get(name.split(".")[0], {}),
        }
    return entries


def fetched(entry: str) -> dict[str, str]:
    """DSSP's class of each residue, by chain, number and insertion code."""
    with urllib.request.urlopen(f"https://pdb-redo.eu/dssp/db/{entry}/legacy", timeout=60) as reply:
        text = reply.read().decode()
    rows = text[text.index("  #  RESIDUE"):].splitlines()[1:]
    classes = {}
    for row in rows:
        if row[13] != "!":
            classes[row[11] + row[5:10].strip() + row[10].strip()] = row[16].strip()
    return classes


def main() -> None:
    if "--dssp" in sys.argv:
        entries = {}
        for name in PAGE[:-1]:
            entries[name.split(".")[0]] = fetched(name.split(".")[0])
        (HERE / "dssp.json").write_text(json.dumps(entries, separators=(",", ":")) + "\n")
    (HERE / "expected.json").write_text(json.dumps(expected(), indent=1) + "\n")
    (HERE / "page.json").write_text(json.dumps(page(), separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
