"""Both references consume the same independently constructed expected meshes."""
import json
import os
from pathlib import Path
from collections import defaultdict

import numpy as np
import pytest

from cavitas.field_surface import extract_surface, extract_tetrahedron, vote

VECTORS = json.loads((Path(__file__).parent / 'data/field-surface-vectors.json').read_text())


@pytest.mark.parametrize('case', VECTORS['cases'], ids=lambda c: c['name'])
def test_shared_mesh(case):
    kwargs = {k: case[k] for k in ('values', 'cell', 'level', 'labels', 'strengths') if k in case}
    if case['kind'] == 'tetrahedron':
        actual = extract_tetrahedron(fractional=case['fractional'], **kwargs)
    else:
        actual = extract_surface(shape=case['shape'], **kwargs)
    np.testing.assert_array_equal(actual['regions'], case['expected']['regions'])
    for name in ('fractional', 'positions', 'normals'):
        expected = np.asarray(case['expected'][name]).reshape(-1, 3, 3)
        np.testing.assert_allclose(actual[name], expected, atol=VECTORS['provenance']['tolerance'], rtol=0)


@pytest.mark.parametrize('case', VECTORS['votes'])
def test_shared_vote(case):
    assert vote(case['weights'], case['labels'], case['strengths']) == case['expected']


def periodic_edges(mesh):
    edges = defaultdict(lambda: [0, 0])

    def key(a, b):
        return (tuple((np.floor((a % 1)*1e9+.5).astype(np.int64) % 10**9)),
                tuple((np.floor((b % 1)*1e9+.5).astype(np.int64) % 10**9)),
                tuple(np.floor((b-a)*1e9+.5).astype(np.int64)))

    for triangle in mesh['fractional']:
        for a, b in zip(triangle, np.roll(triangle, -1, axis=0)):
            forward, reverse = key(a, b), key(b, a)
            edge = min(forward, reverse)
            edges[edge][0] += 1
            edges[edge][1] += 1 if forward < reverse else -1
    return edges


@pytest.mark.parametrize('case', [c for c in VECTORS['cases'] if c['kind'] == 'periodic'], ids=lambda c: c['name'])
def test_periodic_vector_mesh_is_closed_and_oriented(case):
    mesh = extract_surface(**{k: case[k] for k in ('values', 'shape', 'cell', 'level', 'labels', 'strengths') if k in case})
    for edge, incidence in periodic_edges(mesh).items():
        assert incidence == [2, 0], (edge, incidence)


def test_invalid_fields_are_refused_and_inputs_are_borrowed():
    values = np.array([0., 1.])
    before = values.copy()
    extract_surface(values, [2,1,1], np.eye(3), .5)
    np.testing.assert_array_equal(values, before)
    for kwargs in [dict(shape=[0,1,1]), dict(values=[0,float('nan')]), dict(labels=[0,1.5]),
                   dict(strengths=[0,-1]), dict(cell=np.zeros((3,3)))]:
        field = dict(values=values, shape=[2,1,1], cell=np.eye(3), level=.5)
        field.update(kwargs)
        with pytest.raises(ValueError):
            extract_surface(**field)


# The TypeScript fixture gate writes the march's prepared fields and canonical
# meshes here. No second Python copy of feature-owned preparation exists.
PREPARED = os.environ.get('FIELD_SURFACE_PREPARED')


@pytest.mark.skipif(not PREPARED, reason='set FIELD_SURFACE_PREPARED to the prepared-field fixture directory')
def test_every_prepared_region_fixture_matches_typescript_and_has_no_periodic_cracks():
    import gzip
    directory = Path(PREPARED)
    entries = sorted(directory.glob('*.json'))
    assert entries, 'run FIELD_SURFACE_DOCUMENTS=... pnpm exec vitest run scripts/field-surface-fixtures.test.ts first'
    for entry in entries:
        field = json.loads(entry.read_text())
        mesh = extract_surface(**{k: field[k] for k in ('values','shape','cell','level','labels','strengths')})
        assert len(mesh['regions']) == field['triangles'], entry.name
        expected = json.loads(gzip.decompress(entry.with_suffix('.mesh.json.gz').read_bytes()))
        np.testing.assert_array_equal(mesh['regions'], expected['regions'], err_msg=entry.name)
        for name in ('fractional', 'positions', 'normals'):
            np.testing.assert_allclose(mesh[name], expected[name], atol=VECTORS['provenance']['tolerance'], rtol=0, err_msg=entry.name)
        for edge, incidence in periodic_edges(mesh).items():
            assert incidence == [2, 0], (entry.name, edge, incidence)


@pytest.mark.slow
def test_vector_file_reproduces_the_independent_rational_construction():
    from field_surface_vectors import build
    assert build() == VECTORS


def test_geometry_reference_imports_no_feature_or_drawing_component():
    import ast
    source = Path(__file__).resolve().parents[1] / 'cavitas/field_surface.py'
    tree = ast.parse(source.read_text())
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            assert all(not alias.name.startswith('cavitas') for alias in node.names)
        if isinstance(node, ast.ImportFrom):
            assert not node.level and not (node.module or '').startswith('cavitas')
