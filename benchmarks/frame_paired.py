"""Alternate old/new on each frame to limit bias from other work on this Mac."""
import argparse
import json
import pickle
import time
from pathlib import Path
from collections import defaultdict
import numpy as np
import ase.io
from cavitas.cavity.engine import Map, geometry
from benchmarks.frame_metrics import Metrics


def main():
    parser=argparse.ArgumentParser(__doc__)
    parser.add_argument('path')
    parser.add_argument('--out',required=True)
    parser.add_argument('--threads',type=int,default=1)
    parser.add_argument('--limit',type=int)
    parser.add_argument('--oracle',help='frame_search pickle from the full Python oracle')
    args=parser.parse_args()
    images=ase.io.read(args.path,':')
    if args.limit:
        images=images[:args.limit]
    oracle = None
    oracle_differences = dict(centre=0., radius=0., node=0., height=0.)
    if args.oracle:
        with open(args.oracle, 'rb') as stream:
            oracle = pickle.load(stream)
        assert len(oracle) >= len(images)
    metrics=Metrics()
    factory=geometry.frame_engine
    totals={mode:defaultdict(float) for mode in ('old','new')}
    counts={mode:defaultdict(int) for mode in totals}
    walls=defaultdict(float)
    differences=dict(centre=0.,radius=0.,node=0.,height=0.,region_voxels=0)
    sizes=[]
    for index,atoms in enumerate(images):
        answers={}
        for mode in (('old','new') if index%2==0 else ('new','old')):
            geometry.frame_engine=(lambda kernel:None) if mode=='old' else factory
            metrics.seconds.clear(); metrics.counts.clear()
            start=time.perf_counter()
            space=Map(atoms.cell.array,atoms.get_scaled_positions(wrap=True),atoms.numbers,workers=args.threads)
            found=space.cavities(.25,spacing=.5)
            walls[mode]+=time.perf_counter()-start
            answers[mode]=(space,found)
            for key,value in metrics.seconds.items(): totals[mode][key]+=value
            for key,value in metrics.counts.items(): counts[mode][key]+=value
        a,fa=answers['old']; b,fb=answers['new']
        assert [r['label'] for r in fa.table]==[r['label'] for r in fb.table]
        np.testing.assert_array_equal(fa.labels,fb.labels)
        for name,x,y in [('node',a.node_frac@a.cell,b.node_frac@b.cell),('height',a.node_height,b.node_height),
                         ('centre',[r['widest_cartesian_A'] for r in fa.table],[r['widest_cartesian_A'] for r in fb.table]),
                         ('radius',[r['widest_clearance_A'] for r in fa.table],[r['widest_clearance_A'] for r in fb.table])]:
            diff=float(np.max(np.abs(np.asarray(x)-np.asarray(y)),initial=0.))
            assert diff<=1e-9,(index,name,diff)
            differences[name]=max(differences[name],diff)
        if oracle is not None:
            from benchmarks.frame_compare import compare
            current = dict(table=fb.table, labels=fb.labels, nodes=b.node_frac @ b.cell,
                           heights=b.node_height, windows=fb.windows)
            checked = compare([oracle[index]], [current])
            for key, value in checked['largest_A'].items():
                oracle_differences[key] = max(oracle_differences[key], value)
        sizes.append(dict(nodes=len(a.node_height),cavities=len(fa.table),grid_points=fa.labels.size,
                          periodic_atoms=len(a.clearance.radii)))
        print(index,dict(walls),flush=True)
    report=dict(path=args.path,frames=len(images),threads=args.threads,gpu=False,wall=dict(walls),
                stages={k:dict(v) for k,v in totals.items()},counts={k:dict(v) for k,v in counts.items()},
                differences=differences,oracle_differences_A=oracle_differences if oracle else None,sizes=sizes)
    Path(args.out).write_text(json.dumps(report,indent=2))
    print(json.dumps(report,indent=2),flush=True)

if __name__=='__main__':
    main()
