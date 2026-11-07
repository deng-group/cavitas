"""Strict scientific comparison of saved frame_search snapshots (never permits a changed region voxel)."""
import argparse
import json
import pickle
import numpy as np
from scipy.spatial import cKDTree


def compare(old, new):
    assert len(old) == len(new)
    maxima = dict(centre=0., radius=0., node=0., height=0.)
    cavities = voxels = 0
    for i, (a,b) in enumerate(zip(old,new)):
        assert [r['label'] for r in a['table']] == [r['label'] for r in b['table']], (i,'labels')
        np.testing.assert_array_equal(a['labels'], b['labels'], err_msg=f'frame {i} regions')
        cavities += len(a['table'])
        voxels += a['labels'].size
        for key,field in [('centre','widest_cartesian_A'),('radius','widest_clearance_A')]:
            diff = np.max(np.abs(np.array([r[field] for r in a['table']])-np.array([r[field] for r in b['table']])), initial=0.)
            maxima[key] = max(maxima[key],float(diff))
            assert diff <= 1e-9, (i,key,diff)
        assert a['nodes'].shape == b['nodes'].shape, (i,'nodes')
        # Python's set-enumerated triangles and native sorted triangles number internal nodes differently.
        # Match nodes one-to-one geometrically; public labels and every region voxel above remain ordered.
        distances, index = cKDTree(a['nodes']).query(b['nodes'])
        assert len(np.unique(index)) == len(index), (i,'node matching is not one-to-one')
        for key,diff in [('node',distances.max(initial=0.)),
                         ('height',np.abs(a['heights'][index]-b['heights']).max(initial=0.))]:
            maxima[key] = max(maxima[key],float(diff))
            assert diff <= 1e-9, (i,key,diff)
    return dict(frames=len(old),cavities=cavities,region_voxels=voxels,different_region_voxels=0,largest_A=maxima)


if __name__ == '__main__':
    parser=argparse.ArgumentParser(__doc__)
    parser.add_argument('old')
    parser.add_argument('new')
    args=parser.parse_args()
    with open(args.old,'rb') as stream: old=pickle.load(stream)
    with open(args.new,'rb') as stream: new=pickle.load(stream)
    print(json.dumps(compare(old,new),indent=2))
