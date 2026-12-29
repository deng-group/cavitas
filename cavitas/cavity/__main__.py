"""python -m cavitas.cavity STRUCTURE [STRUCTURE ...] --probe P [--depth D] [--separation S] [--grid 0.3]
[--frames :] [--processes N] [--out DIR]

Every frame of every structure file is searched in its own process. With --out, cavities.jsonl holds one line per
frame and labels.npz the grid labels of each, keyed by the line's index."""

import argparse
import json
from dataclasses import asdict
from pathlib import Path

import numpy as np
from ase.io import read

from .engine import ase_frames, batch


def main():
    parser = argparse.ArgumentParser(prog="python -m cavitas.cavity", description=__doc__)
    parser.add_argument("structures", nargs="+")
    parser.add_argument("--probe", type=float, required=True, help="smallest clearance a guest centre needs, A")
    parser.add_argument("--depth", type=float, help="a space whose way out lies this fraction of its rise above the probe below its widest point is a cavity "
                                                     "(default: the policy's, 1/3)")
    parser.add_argument("--separation", type=float, help="windows at least this wide join spaces, A (default: off)")
    parser.add_argument("--grid", type=float, default=0.3, help="grid spacing for labels and volumes, A")
    parser.add_argument("--frames", default=":", help="frames of each file, as an ASE index (default: all)")
    parser.add_argument("--processes", type=int, help="processes at once (default: available cores, at most 16)")
    parser.add_argument("--out", help="folder for cavities.jsonl and labels.npz")
    args = parser.parse_args()

    sources, images = [], []
    for structure in args.structures:
        frames = read(structure, index=args.frames)
        for number, atoms in enumerate(frames if isinstance(frames, list) else [frames]):
            sources.append((str(Path(structure).resolve()), number))
            images.append(atoms)
    found_all = batch(ase_frames(images), args.probe, args.depth, args.separation, args.grid,
                      processes=args.processes)

    lines, labels = [], {}
    for index, ((structure, number), found) in enumerate(zip(sources, found_all)):
        print(f"{structure}  frame {number}")
        if isinstance(found, Exception):
            print(f"  failed: {type(found).__name__}: {found}")
            lines.append({"structure": structure, "frame": number, "error": f"{type(found).__name__}: {found}"})
            continue
        print(f"  {found.space_group}  probe {found.probe} A  depth {found.depth:.3f}  separation "
              f"{found.separation or 'off'}  {found.seconds:.2f} s  symmetry conflicts {found.symmetry_conflicts}")
        for kind, value in found.close_calls:
            print(f"  close call: {kind} {value:.3f}")
        print(f"  {'label':<6}{'id':<5}{'kind':<9}{'dims':>5}{'region A3':>11}{'centre A3':>11}{'widest A':>10}{'mult':>6}  "
              "widest (fractional)")
        for row in found.table:
            print(f"  {row['label']:<6}{row['id']:<5}{row['kind']:<9}{row['periodic_dimensions']:>5}"
                  f"{row['volume_A3']:>11.1f}{row['centre_volume_A3']:>11.1f}{row['widest_clearance_A']:>10.3f}{row['multiplicity']:>6}  "
                  f"{row['widest_fractional']}")
        for window in found.windows:
            print(f"  window {' - '.join(window['cavities']):<12}{window['clearance_A']:.3f} A  at {window['fractional']}")
        summary = {k: v for k, v in asdict(found).items() if k != "labels"}
        lines.append({"structure": structure, "frame": number, **summary})
        labels[str(index)] = found.labels
    if args.out:
        out = Path(args.out)
        out.mkdir(parents=True, exist_ok=True)
        (out / "cavities.jsonl").write_text("".join(json.dumps(line) + "\n" for line in lines))
        np.savez_compressed(out / "labels.npz", **labels)

if __name__ == "__main__":
    main()
