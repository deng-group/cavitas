"""Independent exact-arithmetic half-space oracle; writes the shared vectors.

No extractor imports. Enumerate vertices by solving four simultaneous affine
constraints, not marching edges or clipping. Run from the repository root.
"""
from fractions import Fraction as F
from itertools import combinations, permutations, product
from math import floor, sqrt
from pathlib import Path
import json


def rational(x):
    return F(str(x))


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def minus(a, b):
    return tuple(x - y for x, y in zip(a, b))


def cross(a, b):
    return (a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0])


def solve(rows, rhs):
    matrix = [list(map(rational, row)) + [rational(v)] for row, v in zip(rows, rhs)]
    for i in range(len(matrix)):
        pivot = next((j for j in range(i, len(matrix)) if matrix[j][i]), None)
        if pivot is None:
            return None
        matrix[i], matrix[pivot] = matrix[pivot], matrix[i]
        divisor = matrix[i][i]
        matrix[i] = [x / divisor for x in matrix[i]]
        for j in range(len(matrix)):
            if j != i:
                scale = matrix[j][i]
                matrix[j] = [x - scale*y for x, y in zip(matrix[j], matrix[i])]
    return tuple(row[-1] for row in matrix)


def coordinate(weights, points):
    return tuple(dot(weights, column) for column in zip(*points))


def key(p):
    return tuple(floor(x * 10**12 + F(1, 2)) for x in p)


def hull(vertices, points, normal):
    # Exact 2-D convex hull in a nonsingular coordinate projection, no angles.
    axis = next(i for i, x in enumerate(normal) if x)
    axes = [i for i in range(3) if i != axis]
    ordered = sorted(vertices, key=lambda w: tuple(coordinate(w, points)[i] for i in axes))

    def turn(a, b, c):
        a, b, c = [coordinate(w, points) for w in (a, b, c)]
        return (b[axes[0]]-a[axes[0]])*(c[axes[1]]-a[axes[1]]) - (b[axes[1]]-a[axes[1]])*(c[axes[0]]-a[axes[0]])

    halves = []
    for seq in (ordered, ordered[::-1]):
        half = []
        for p in seq:
            while len(half) >= 2 and turn(*half[-2:], p) <= 0:
                half.pop()
            half.append(p)
        halves.append(half[:-1])
    result = halves[0] + halves[1]
    if len(result) < 3:
        return []
    a, b, c = [coordinate(w, points) for w in result[:3]]
    if dot(cross(minus(b, a), minus(c, a)), normal) < 0:
        result.reverse()
    return result


def between(w, a, b):
    axis = next(i for i in range(4) if b[i] != a[i])
    t = (w[axis] - a[axis]) / (b[axis] - a[axis])
    return t if 0 < t < 1 and all(w[i] == a[i] + t*(b[i]-a[i]) for i in range(4)) else None


def oracle_tetra(case):
    values = tuple(map(rational, case['values']))
    level = rational(case['level'])
    if all(v >= level for v in values) or all(v < level for v in values):
        return []
    fractional = [tuple(map(rational, p)) for p in case['fractional']]
    cell = [tuple(map(rational, row)) for row in case['cell']]
    positions = [coordinate(p, cell) for p in fractional]
    gradient = solve([minus(p, positions[0]) for p in positions[1:]], [v-values[0] for v in values[1:]])
    normal = tuple(-x for x in gradient)
    length = sqrt(float(dot(normal, normal)))
    unit = [float(x)/length for x in normal]
    labels = case.get('labels', [0]*4)
    ids = list(dict.fromkeys(label for label in labels if label))
    strengths = [max(rational(x), F(1, 255)) for x in case.get('strengths', [1]*4)]
    scores = [tuple(strengths[i] if labels[i] == label else F(0) for i in range(4)) for label in ids]
    basis = [tuple(F(i == j) for i in range(4)) for j in range(4)]
    patches = []
    for owner in range(len(ids)) if ids else [None]:
        constraints = basis + ([minus(scores[owner], s) for j, s in enumerate(scores) if j != owner] if ids else [])
        vertices = set()
        for a, b in combinations(constraints, 2):
            w = solve([(1,)*4, values, a, b], [1, level, 0, 0])
            if w is not None and all(dot(w, h) >= 0 for h in constraints):
                vertices.add(w)
        polygon = hull(vertices, positions, normal)
        if not polygon:
            continue
        centre = tuple(sum(w[i] for w in polygon)/len(polygon) for i in range(4))
        if ids:
            # Positive-area ties belong only to the first corner label.
            winner = max(range(len(ids)), key=lambda j: dot(centre, scores[j]))
            if winner != owner:
                continue
        patches.append((polygon, ids[owner] if ids else 0))
    all_vertices = set(w for p, _ in patches for w in p)
    result = []
    for polygon, label in patches:
        refined = []
        for a, b in zip(polygon, polygon[1:]+polygon[:1]):
            inserts = [(between(w, a, b), w) for w in all_vertices]
            refined.extend([a] + [w for t, w in sorted((t, w) for t, w in inserts if t is not None)])
        least = min(range(len(refined)), key=lambda i: key(coordinate(refined[i], fractional)))
        p = refined[least:]+refined[:least]
        while len(p) >= 3:
            found = False
            for step in range(len(p)):
                i = (step+1) % len(p)
                before, after = (i-1) % len(p), (i+1) % len(p)
                a, b, c = [coordinate(p[j], positions) for j in (before, i, after)]
                if dot(cross(minus(b, a), minus(c, a)), normal) <= 0:
                    continue
                if any(between(w, p[before], p[after]) is not None for j, w in enumerate(p) if j not in (before, i, after)):
                    continue
                weights = [p[j] for j in (before, i, after)]
                result.append(([coordinate(w, fractional) for w in weights], [coordinate(w, positions) for w in weights], unit, label))
                p.pop(i)
                found = True
                break
            if not found:
                break
    return result


def canonical(triangles):
    result = []
    for fractional, positions, normal, label in triangles:
        least = min(range(3), key=lambda i: key(fractional[i]))
        result.append((fractional[least:]+fractional[:least], positions[least:]+positions[:least], normal, label))
    result.sort(key=lambda t: (tuple(x for p in t[0] for x in key(p)), t[3]))
    return dict(fractional=[[[float(x) for x in p] for p in t[0]] for t in result],
                positions=[[[float(x) for x in p] for p in t[1]] for t in result],
                normals=[[t[2]]*3 for t in result], regions=[t[3] for t in result])


def oracle_grid(case):
    triangles = []
    shape = case['shape']
    for base in product(*(range(n) for n in shape)):
        for axes in permutations(range(3)):
            b, c = list(base), list(base)
            b[axes[0]] += 1
            c[axes[0]] += 1
            c[axes[1]] += 1
            corners = [base, b, c, [x+1 for x in base]]
            indices = [((p[0] % shape[0])*shape[1]+p[1] % shape[1])*shape[2]+p[2] % shape[2] for p in corners]
            tetra = dict(cell=case['cell'], level=case['level'], fractional=[[(F(q)+F(1,2))/n for q, n in zip(p, shape)] for p in corners],
                         values=[case['values'][i] for i in indices])
            for name in ('labels', 'strengths'):
                if name in case:
                    tetra[name] = [case[name][i] for i in indices]
            triangles.extend(oracle_tetra(tetra))
    return triangles


def build():
    identity = [[1,0,0],[0,1,0],[0,0,1]]
    acute = [[3,0,0],[2.9,.3,0],[2.7,.2,.4]]
    cases = []
    for axes in permutations(range(3)):
        b, c = [0,0,0], [0,0,0]
        b[axes[0]] = 1
        c[axes[0]] = c[axes[1]] = 1
        for mask in range(16):
            cases.append(dict(name=f"sign-{''.join(map(str, axes))}-{mask:04b}", kind='tetrahedron',
                              fractional=[[0,0,0],b,c,[1,1,1]], cell=identity, level=0,
                              values=[1 if mask & (1 << i) else -1 for i in range(4)]))
    for i, values in enumerate(product((-1,0,1), repeat=4)):
        cases.append(dict(name=f'equality-{i}', kind='tetrahedron', fractional=[[0,0,0],[1,0,0],[1,1,0],[1,1,1]],
                          cell=identity, level=0, values=list(values)))
    for name, labels, strengths in [('four-way',[7,3,9,2],[1,1,1,1]), ('repeated',[7,3,7,3],[1,.25,.5,1]),
                                   ('floor',[7,0,3,9],[0,0,0,0]), ('weighted',[2,5,8,0],[.25,1,.5,1]),
                                   ('coincident',[9,4,4,4],[1,1,1,1]), ('none',[0,0,0,0],[1,1,1,1])]:
        for mask in range(1,15):
            cases.append(dict(name=f'vote-{name}-{mask:04b}', kind='tetrahedron',
                              fractional=[[0,0,0],[1,0,0],[1,1,0],[1,1,1]], cell=acute,
                              level=0, values=[1 if mask & (1 << i) else -1 for i in range(4)], labels=labels, strengths=strengths))
    for axis in range(3):
        for cell, suffix in [(identity,'orthogonal'), (acute,'acute')]:
            cases.append(dict(name=f'face-{axis}-{suffix}', kind='periodic', shape=[2,2,2], cell=cell, level=.5,
                              values=[p[axis] for p in product(range(2), repeat=3)]))
    for name, predicate in [('edge-xy',lambda p:p[0] and p[1]), ('edge-yz',lambda p:p[1] and p[2]),
                            ('edge-xz',lambda p:p[0] and p[2]), ('corner',lambda p:all(p))]:
        cases.append(dict(name=name, kind='periodic', shape=[2,2,2], cell=acute, level=.25,
                          values=[int(predicate(p)) for p in product(range(2), repeat=3)],
                          labels=[1+(sum(p)%3) for p in product(range(2), repeat=3)], strengths=[1,.25,.5,0,1,.5,.25,1]))
    for value in [0,1]:
        cases.append(dict(name=f'constant-{value}', kind='periodic', shape=[1,1,1], cell=acute, level=.5, values=[value]))
    cases.append(dict(name='left-handed', kind='periodic', shape=[2,1,1], cell=[identity[1],identity[0],identity[2]], level=.5, values=[0,1]))
    cases.append(dict(name='odd-shape', kind='periodic', shape=[3,2,1], cell=acute, level=.375, values=[0,0,1,1,0,0], labels=[0,1,1,2,2,0]))
    for case in cases:
        case['expected'] = canonical(oracle_tetra(case) if case['kind']=='tetrahedron' else oracle_grid(case))
    votes = []
    for labels, strengths, weights in [([9,2,0,0],[1]*4,[.5,.5,0,0]), ([2,9,0,0],[1]*4,[.5,.5,0,0]),
                                      ([0,9,2,0],[0]*4,[.5,.25,.25,0]), ([9,2,9,2],[1]*4,[.25]*4),
                                      ([9,2,3,4],[1]*4,[.25]*4), ([0]*4,[1]*4,[.25]*4),
                                      ([9,2,0,0],[.25,1,1,1],[.8,.2,0,0]), ([9,2,0,0],[1]*4,[0,0,1,0])]:
        scores = {}
        for w, label, strength in zip(weights,labels,strengths):
            if label:
                scores[label] = scores.get(label,F(0)) + rational(w)*max(rational(strength),F(1,255))
        winner = max(scores,key=scores.get) if scores else 0
        votes.append(dict(weights=weights, labels=labels, strengths=strengths, expected=winner))
    return dict(provenance=dict(method='Independent rational half-space intersection: enumerate pairs of active constraints with sum(weights)=1 and scalar dot weights=level, solve by Fraction Gaussian elimination, keep feasible vertices, exact convex hull, canonical ear triangulation. No imports of either extractor.',
                                source='tests/field_surface_vectors.py', regeneration='python tests/field_surface_vectors.py',
                                ordering='Round fractional comparison keys to 12 decimals (half towards +infinity), outward winding, least-vertex rotation, first admissible ear starting at vertex 1, global fractional then region sort.',
                                tolerance=2e-10, march_scalar_tolerance=2e-6), cases=cases, votes=votes)


if __name__ == '__main__':
    data = build()
    target = Path(__file__).parent / 'data/field-surface-vectors.json'
    # One case per line keeps the exact construction inspectable without bulk whitespace.
    target.write_text('{\n"provenance": '+json.dumps(data['provenance'])+',\n"cases": [\n'+',\n'.join(json.dumps(c, separators=(',',':')) for c in data['cases'])+'\n],\n"votes": '+json.dumps(data['votes'])+'\n}\n')
    print(f"Wrote {len(data['cases'])} meshes and {len(data['votes'])} votes")
