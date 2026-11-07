"""Sub-voxel maxima and saddles of the periodic clearance watershed.

An isolated maximum touches four atom surfaces; a window saddle touches three.
Their coordinates solve the corresponding distance-minus-radius equations. The
lift (x, y, z, r, |x|²-r²) enumerates candidate contact sets for every clearance
between zero and an upper bound, rather than selecting a probe-dependent diagram.
Candidates are checked against every radius class and their contact convex hull.
This refines the same clearance field; atoms/spheres never represent a cavity.
"""
import itertools
from dataclasses import dataclass

import numpy as np
from scipy.optimize import minimize
from scipy.spatial import ConvexHull, Delaunay, QhullError, cKDTree

from .network_geometry import lattice_images


@dataclass
class WatershedNetwork:
    peaks: np.ndarray
    tops: np.ndarray
    pairs: np.ndarray
    windows: np.ndarray
    saddles: np.ndarray
    offsets: np.ndarray
    cell: np.ndarray
    orbits: object = None


def contact_candidates(field, upper):
    margin = upper + field.radii.max()
    fraction = field.images @ field.inverse
    padding = margin * np.linalg.norm(field.inverse, axis=0)
    keep = ((fraction >= -padding) & (fraction <= 1 + padding)).all(1)
    points, radii = field.images[keep], field.radii[keep]
    scale = np.linalg.norm(field.reduced, axis=1).max()
    p, r = points / scale, radii / scale
    height = np.sum(p * p, axis=1) - r * r
    try:
        ordinary = ConvexHull(np.column_stack((p, height)))
        tetrahedra = [ordinary.simplices[ordinary.equations[:, 3] < 0]]
    except QhullError:
        if np.ptp(r) <= 1e-12:
            tetrahedra = [Delaunay(p).simplices]
        else:
            ordinary = ConvexHull(np.column_stack((p, height)), qhull_options="QJ QR1")
            tetrahedra = [ordinary.simplices[ordinary.equations[:, 3] < 0]]
    if np.ptp(r) > 1e-12:
        lifted = np.column_stack((p, r, height))
        hull = ConvexHull(lifted)
        with np.errstate(divide="ignore", invalid="ignore"):
            radius = hull.equations[:, 3] / (-2 * hull.equations[:, 4]) * scale
        valid = (hull.equations[:, 4] < -1e-12) & (radius >= 0) & (radius <= upper)
        events = hull.simplices[valid]
        tetrahedra += [events[:, q] for q in itertools.combinations(range(5), 4)]
    tetrahedra = np.unique(np.sort(np.concatenate(tetrahedra), axis=1), axis=0)
    triangles = np.unique(np.sort(np.concatenate(
        [tetrahedra[:, q] for q in itertools.combinations(range(4), 3)]), axis=1), axis=0)
    return points, radii, tetrahedra, triangles


def tangent_features(points, radii, contacts):
    p, r = points[contacts], radii[contacts]
    q = p[:, 1:] - p[:, :1]
    dimension = q.shape[1]
    if dimension == 2:
        first = q[:, 0] / np.linalg.norm(q[:, 0], axis=1)[:, None]
        second = q[:, 1] - np.sum(q[:, 1] * first, axis=1)[:, None] * first
        length = np.linalg.norm(second, axis=1)
        good = length > 1e-8
        p, r, q, first, second, length = (a[good] for a in (p, r, q, first, second, length))
        basis = np.stack((first, second / length[:, None]), axis=1)
        matrix = np.einsum("nki,nji->nkj", q, basis)
    else:
        good = np.abs(np.linalg.det(q)) > 1e-8
        p, r, q = (a[good] for a in (p, r, q))
        matrix = q
    rhs = (np.sum(q * q, axis=-1) - r[:, 1:]**2 + r[:, :1]**2) / 2
    a = np.linalg.solve(matrix, rhs[..., None])[..., 0]
    b = np.linalg.solve(matrix, (r[:, :1] - r[:, 1:])[..., None])[..., 0]
    aa = np.sum(b * b, axis=1) - 1
    bb = 2 * (np.sum(a * b, axis=1) - r[:, 0])
    cc = np.sum(a * a, axis=1) - r[:, 0]**2
    discriminant = bb * bb - 4 * aa * cc
    found = []
    for sign in (-1, 1):
        with np.errstate(divide="ignore", invalid="ignore"):
            radius = (-bb + sign * np.sqrt(np.maximum(discriminant, 0))) / (2 * aa)
            radius = np.where(abs(aa) < 1e-12, -cc / bb, radius)
        local = a + b * radius[:, None]
        barycentric = np.linalg.solve(matrix.swapaxes(1, 2), local[..., None])[..., 0]
        valid = ((discriminant >= 0) & (radius >= 0) & np.isfinite(radius) &
                 (barycentric.min(1) >= -1e-7) & (barycentric.sum(1) <= 1 + 1e-7))
        delta = np.einsum("ni,nij->nj", local, basis) if dimension == 2 else local
        normal = np.cross(basis[:, 0], basis[:, 1]) if dimension == 2 else np.zeros_like(delta)
        found.append((p[:, 0][valid] + delta[valid], radius[valid], normal[valid]))
    return tuple(np.concatenate([part[k] for part in found]) for k in range(3))


def critical_points(field, upper):
    points, radii, tetrahedra, triangles = contact_candidates(field, upper)
    results = []
    for contacts in (tetrahedra, triangles):
        xyz, height, normal = tangent_features(points, radii, contacts)
        fraction = xyz @ field.inverse
        central = ((fraction >= -1e-8) & (fraction < 1 - 1e-8)).all(1) & (height <= upper)
        xyz, height, normal, fraction = (a[central] for a in (xyz, height, normal, fraction))
        empty = abs(field(xyz) - height) < 1e-6
        xyz, height, normal, fraction = (a[empty] for a in (xyz, height, normal, fraction))
        if contacts.shape[1] == 3:
            _, passes = saddle_starts(field, xyz, height, normal)
            xyz, height, normal, fraction = (a[passes] for a in (xyz, height, normal, fraction))
        _, unique = np.unique(np.round(np.column_stack((fraction, height)), 7), axis=0, return_index=True)
        xyz, height, normal = (a[unique] for a in (xyz, height, normal))
        if contacts.shape[1] == 4:
            maxima = []
            for point, radius in zip(xyz, height):
                atoms, atom_radii = field.neighbours(point, radius + field.radii.max() + .001)
                active = abs(np.linalg.norm(atoms - point, axis=1) - atom_radii - radius) < 1e-6
                hull = ConvexHull(atoms[active] - point)
                maxima.append(hull.equations[:, 3].max() < -1e-7)
            xyz, height, normal = (a[np.asarray(maxima, dtype=bool)] for a in (xyz, height, normal))
        results.append((xyz, height, normal))
    return results


def ascend(field, starts, trust=.5):
    """Local max-min surface optimization, keeping unwrapped paths across cell faces."""
    endpoints = []
    for start in starts:
        x = np.asarray(start).copy()
        for _ in range(64):
            top = float(field([x])[0])
            local_trust = trust
            atoms, radii = field.neighbours(x, top + 2 * np.sqrt(3) * trust + field.radii.max())

            def constraints(z):
                return np.linalg.norm(z[:3] - atoms, axis=1) - radii - z[3]

            def jacobian(z):
                delta = z[:3] - atoms
                return np.column_stack((delta / np.linalg.norm(delta, axis=1)[:, None], -np.ones(len(atoms))))

            for _ in range(12):
                result = minimize(lambda z: -z[3], np.r_[x, top], jac=lambda z: np.array([0., 0., 0., -1.]),
                                  constraints=[dict(type="ineq", fun=constraints, jac=jacobian)],
                                  bounds=[(v - local_trust, v + local_trust) for v in x] + [(None, None)],
                                  method="SLSQP", options=dict(ftol=1e-12, maxiter=60))
                delta = result.x[:3] - x
                norm = np.dot(delta, delta)
                along = np.clip((atoms - x) @ delta / max(norm, 1e-30), 0, 1)
                minimum = np.min(np.linalg.norm(x + along[:, None] * delta - atoms, axis=1) - radii)
                if minimum >= top - 1e-8:
                    break
                local_trust *= .5
            else:
                raise RuntimeError("Could not certify a clearance ascent segment")
            done = np.max(abs(result.x[:3] - x)) < local_trust * .95
            x = result.x[:3]
            if done:
                break
        endpoints.append(x)
    return np.asarray(endpoints).reshape(-1, 3)


def saddle_starts(field, points, heights, normals, *, both=True):
    """Stay inside the first exact atom-surface intersection on each normal ray."""
    starts, valid = [], []
    for point, height, normal in zip(points, heights, normals):
        atoms, radii = field.neighbours(point, height + field.radii.max() + .2)
        delta = point - atoms
        constant = np.sum(delta * delta, axis=1) - (height + radii)**2
        pair, steps = [], []
        for sign in (1, -1):
            b = delta @ (sign * normal)
            discriminant = b * b - constant
            crossing = (b < -1e-8) & (discriminant > 1e-12)
            entries = -b[crossing] - np.sqrt(np.maximum(discriminant[crossing], 0))
            step = min(.1, max(0., float(entries.min())) / 4) if len(entries) else .1
            pair.append(point + sign * step * normal)
            steps.append(step)
        starts.append(pair)
        valid.append((min(steps) if both else max(steps)) > 1e-7)
    starts = np.asarray(starts).reshape(-1, 2, 3)
    return starts, np.asarray(valid, dtype=bool)


def trace_peaks(field, starts, peaks):
    if not len(starts):
        return np.empty(0, int), np.empty((0, 3))
    peak_images, reduced = lattice_images(peaks, field.cell)
    peak_tree = cKDTree(peak_images)
    inverse = np.linalg.inv(reduced)
    endpoints = ascend(field, starts)
    for _ in range(6):
        wrapped = (endpoints @ inverse % 1) @ reduced
        distance, nearest = peak_tree.query(wrapped)
        bad = distance > 5e-4
        # SLSQP can stop short on a very flat maximum. Accept its known exact
        # peak only when the entire connecting segment stays above the endpoint
        # clearance. This checks atom surfaces analytically, never a grid or an
        # enlarged nearest-peak tolerance.
        for at in np.flatnonzero(bad):
            target = peak_images[nearest[at]] + endpoints[at] - wrapped[at]
            delta = target - endpoints[at]
            height = float(field([endpoints[at]])[0])
            atoms, radii = field.neighbours(endpoints[at], height + field.radii.max() + distance[at] + .001)
            along = np.clip((atoms - endpoints[at]) @ delta / np.dot(delta, delta), 0, 1)
            minimum = np.min(np.linalg.norm(endpoints[at] + along[:, None] * delta - atoms, axis=1) - radii)
            if minimum >= height - 1e-8 and float(field([target])[0]) >= height:
                endpoints[at] = target
                bad[at] = False
        if not bad.any():
            break
        local = endpoints[bad]
        normals = []
        for point in local:
            radius = float(field([point])[0])
            atoms, radii = field.neighbours(point, radius + field.radii.max() + .2)
            ids = np.argsort(np.linalg.norm(atoms - point, axis=1) - radii)[:3]
            contacts = atoms[ids]
            if len(contacts) < 3:
                # Supplied marker positions can lie exactly on a two-contact
                # saddle. Escape in a direction perpendicular to its contacts.
                normal = np.linalg.svd(contacts - point, full_matrices=True)[2][-1]
            else:
                normal = np.cross(contacts[1] - contacts[0], contacts[2] - contacts[0])
            normals.append(normal)
        normal = np.asarray(normals)
        normal /= np.linalg.norm(normal, axis=1)[:, None]
        height = field(local)
        # A legacy sphere may stop just off a coplanar contact saddle: only
        # one normal ray then ascends. Assignment needs one certified ascent;
        # network construction still requires both sides of every true saddle.
        starts, valid = saddle_starts(field, local, height, normal, both=False)
        if not valid.all():
            raise RuntimeError("Saddle ascent stalled outside a refined critical maximum")
        trial = ascend(field, np.concatenate((starts[:, 0], starts[:, 1])))
        trial_distance, _ = peak_tree.query((trial @ inverse % 1) @ reduced)
        n = len(local)
        chosen = np.where(trial_distance[:n] <= trial_distance[n:], np.arange(n), np.arange(n) + n)
        endpoints[bad] = trial[chosen]
    else:
        raise RuntimeError("Clearance saddle ascent did not reach a maximum")
    return nearest % len(peaks), endpoints


def build_network(field, free, minimum_probe):
    step = field.cell / np.array(free.shape)[:, None]
    corners = np.array(list(itertools.product((-.5, .5), repeat=3))) @ step
    upper = float(free.max() + np.linalg.norm(corners, axis=1).max() + 1e-8)
    upper = max(upper, getattr(field, "grid_upper_bound", upper))
    (peaks, tops, _), (saddles, heights, normals) = critical_points(field, upper)
    keep = heights >= minimum_probe
    saddles, heights, normals = saddles[keep], heights[keep], normals[keep]
    starts, valid = saddle_starts(field, saddles, heights, normals)
    saddles, heights, normals, starts = (a[valid] for a in (saddles, heights, normals, starts))
    count = len(saddles)
    nearest, endpoints = trace_peaks(field, np.concatenate((starts[:, 0], starts[:, 1])), peaks)
    inverse = field.inverse
    wrapped_peaks = (peaks @ inverse % 1) @ field.reduced
    shifts = np.rint((endpoints - wrapped_peaks[nearest]) @ inverse).astype(int)
    pairs = np.column_stack((nearest[:count], nearest[count:]))
    offsets = shifts[count:] - shifts[:count]
    return WatershedNetwork(peaks, tops, pairs, heights, saddles, offsets, field.reduced)


def merge_network(network, probe, narrowing=.4, return_interval=False):
    if narrowing < 0:
        raise ValueError('narrowing must be nonnegative')
    parent = np.arange(len(network.tops))
    tops = network.tops.copy()
    lower, upper = 0., np.inf

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return int(i)

    orbit_ids = np.arange(len(network.windows)) if network.orbits is None else network.orbits
    groups = [np.flatnonzero(orbit_ids == orbit) for orbit in np.unique(orbit_ids)]
    groups.sort(key=lambda group: (-round(float(network.windows[group].max()), 10), int(group.min())))
    for group in groups:
        if np.any(network.windows[group] < probe):
            continue
        pairs = np.array([(find(a), find(b)) for a, b in network.pairs[group]])
        separate = pairs[:, 0] != pairs[:, 1]
        if not separate.any():
            continue
        pairs = pairs[separate]
        threshold = float(np.max(np.minimum(tops[pairs[:, 0]], tops[pairs[:, 1]])
                                 - network.windows[group][separate]))
        if narrowing < threshold:
            upper = min(upper, threshold)
            continue
        lower = max(lower, threshold)
        for a, b in pairs:
            a, b = find(a), find(b)
            if a != b:
                a, b = min(a, b), max(a, b)
                parent[b] = a
                tops[a] = max(tops[a], tops[b])
    roots = np.array([find(i) for i in range(len(parent))])
    active = network.tops >= probe
    present = np.unique(roots[active])
    lookup = np.zeros(len(parent), dtype=np.int32)
    lookup[active] = np.searchsorted(present, roots[active]) + 1
    return (lookup, (lower, upper)) if return_interval else lookup


def network_components(network, probe, lookup=None):
    """Periodic percolation on refined passages, using the existing offset-loop test."""
    n = len(network.peaks)
    parent, offset = np.arange(n), np.zeros((n, 3), dtype=int)
    loops = []

    def find(i):
        if parent[i] != i:
            previous = parent[i]
            parent[i] = find(previous)
            offset[i] += offset[previous]
        return int(parent[i])

    for (a, b), height, step in zip(network.pairs, network.windows, network.offsets):
        if height < probe or (lookup is not None and lookup[a] != lookup[b]):
            continue
        ra, rb = find(a), find(b)
        delta = offset[a] + step - offset[b]
        if ra == rb:
            if np.any(delta):
                loops.append(ra)
        else:
            parent[rb], offset[rb] = ra, delta
    roots = np.array([find(i) for i in range(n)])
    looped = {find(i) for i in loops}
    return roots, np.array([root in looped for root in roots])
