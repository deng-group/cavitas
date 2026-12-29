"""The exact skeleton of the empty space: every empty sphere touching four atoms, and the paths between them that touch three.

Clearance is the distance to the nearest atom surface. Its Voronoi diagram for spheres of different sizes (the Voronoi S-network, or Apollonius diagram) holds every widest point at a vertex and every narrowest passage on an edge. Each edge is followed from a vertex in closed form: the centres of spheres touching three atoms lie on one conic, and the first atom to touch the growing sphere is its far end. A first guess comes from near atoms; an atom found inside the guessed sphere is met earlier, so it replaces the guess until none is left. No step size, no neighbour limit, no walking.

Atoms are displaced by about `JITTER` so that no five surfaces are ever equally near; clearance moves by no more than that, and every number returned is taken from the undisplaced atoms.
"""

from itertools import combinations

import numpy as np
from scipy.spatial import cKDTree

from .geometry import SHIFTS
from .stopping import checkpoint

JITTER = 1e-6
FIRST_GUESS = 24
START_PLACES = 16
ALIKE = 1e-3
FLAT = 1e-2
EMPTY = 1e-10
"""How far inside a sphere another surface may reach before the sphere counts as not empty: rounding, far below JITTER."""


class Crystal:
    """The atoms of a periodic cell as (atom, lattice shift) pairs, and exact nearest-surface queries at any point.

    Queries are wrapped into the home cell, so copies are kept only as far out as the widest empty sphere needs."""

    def __init__(self, cell, frac, radii, margin=6.0, workers=1):
        self.cell, self.inverse, self.frac, self.radii = cell, np.linalg.inv(cell), frac, radii
        self.workers = workers
        self.spread(margin)

    def spread(self, margin):
        """Keep the copies within `margin` of the cell, one tree per radius: the nearest surface is the least of the nearest centres less their radii."""
        self.margin = margin
        reach = margin * np.linalg.norm(self.inverse, axis=0)
        steps = [np.arange(-int(np.ceil(r)) - 1, int(np.ceil(r)) + 2) for r in reach]
        self.shift, self.atom = [], []
        for shift in np.stack(np.meshgrid(*steps, indexing="ij"), -1).reshape(-1, 3):
            moved = self.frac + shift
            near = np.flatnonzero(np.all((moved >= -reach) & (moved <= 1 + reach), axis=1))
            self.atom.append(near)
            self.shift.append(np.broadcast_to(shift, (len(near), 3)))
        self.atom, self.shift = np.concatenate(self.atom), np.concatenate(self.shift)
        self.positions = self.at(self.atom, self.shift)
        self.tree = cKDTree(self.positions)
        self.groups = []
        copy_radii = self.radii[self.atom]
        for radius in np.unique(copy_radii):
            members = np.flatnonzero(copy_radii == radius)
            self.groups.append((radius, members, cKDTree(self.positions[members])))

    def at(self, atom, shift):
        return (self.frac[atom] + shift) @ self.cell

    def _threads(self, points):
        return self.workers if len(points) > 256 else 1

    def nearest(self, points):
        """Clearance of each point, and the atom and lattice shift of the surface that sets it."""
        home = np.floor(points @ self.inverse)
        inside = points - home @ self.cell
        height, copy = np.full(len(points), np.inf), np.zeros(len(points), int)
        for radius, members, tree in self.groups:
            distance, index = tree.query(inside, workers=self._threads(points))
            nearer = distance - radius < height
            height[nearer], copy[nearer] = distance[nearer] - radius, members[index[nearer]]
        return height, self.atom[copy], self.shift[copy] + home.astype(int)

    def near(self, points, k):
        """The `k` nearest atom centres to each point, as atoms and lattice shifts."""
        home = np.floor(points @ self.inverse)
        copy = self.tree.query(points - home @ self.cell, k=k, workers=self._threads(points))[1]
        return self.atom[copy], self.shift[copy] + home.astype(int)[:, None]


def conics(corners, radii):
    """The line of centres touching three atoms: in-plane point p0 + p1 rho, unit normal, and height^2 over the plane as a, b, c of a rho^2 + b rho + c, all relative to the first atom."""
    e1, e2 = corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]
    normal = np.cross(e1, e2)
    normal /= np.linalg.norm(normal, axis=1)[:, None]
    r0, d1, d2 = radii[:, 0], radii[:, 1] - radii[:, 0], radii[:, 2] - radii[:, 0]
    g11, g12, g22 = (e1 * e1).sum(1), (e1 * e2).sum(1), (e2 * e2).sum(1)
    det = g11 * g22 - g12 * g12
    k1 = 0.5 * (g11 - radii[:, 1] ** 2 + r0 ** 2)
    k2 = 0.5 * (g22 - radii[:, 2] ** 2 + r0 ** 2)
    p0 = ((g22 * k1 - g12 * k2) / det)[:, None] * e1 + ((g11 * k2 - g12 * k1) / det)[:, None] * e2
    p1 = ((g12 * d2 - g22 * d1) / det)[:, None] * e1 + ((g12 * d1 - g11 * d2) / det)[:, None] * e2
    a = 1 - (p1 * p1).sum(1)
    b = 2 * (r0 - (p0 * p1).sum(1))
    c = r0 ** 2 - (p0 * p0).sum(1)
    return p0, p1, normal, a, b, c


def touching(origin, conic, r0, atom, radius):
    """Both places on each conic where the sphere also touches one more atom: radius rho and height, nan where there is none."""
    p0, p1, normal, a, b, c = conic
    e = atom - origin
    up = (e * normal).sum(-1)
    k = 0.5 * ((e * e).sum(-1) - radius ** 2 + r0 ** 2) - (p0 * e).sum(-1)
    m = (r0 - radius) - (p1 * e).sum(-1)
    # up * height = k + m rho, and height^2 = a rho^2 + b rho + c. Solved for the unknown whose coefficient is the larger, so an atom in the plane of the three (up near 0) loses no digits.
    def roots(qa, qb, qc):
        q = -0.5 * (qb + np.where(qb >= 0, 1.0, -1.0) * np.sqrt(qb * qb - 4 * qa * qc))
        return np.stack([q / qa, qc / q], -1)

    with np.errstate(all="ignore"):
        rho = roots(m * m - a * up * up, 2 * k * m - b * up * up, k * k - c * up * up)
        height = (k[..., None] + m[..., None] * rho) / up[..., None]
        height2 = roots(a * up * up - m * m, up * (b * m - 2 * a * k), a * k * k - b * m * k + c * m * m)
        rho2 = (up[..., None] * height2 - k[..., None]) / m[..., None]
    flat = (np.abs(m) > np.abs(up))[..., None]
    rho, height = np.where(flat, rho2, rho), np.where(flat, height2, height)
    return rho, height


def position_on(conic, rho, height):
    """Where a point sits along its conic: its height on an open one, the angle on a closed one."""
    a, b, c = conic[3:]
    shape = (slice(None),) + (None,) * (rho.ndim - 1)
    a, b, c = a[shape], b[shape], c[shape]
    with np.errstate(all="ignore"):
        middle = -b / (2 * a)
        angle = np.arctan2(height / np.sqrt(np.abs(a)), rho - middle)
    return np.where(a < 0, angle, height)


def tangent(conic, rho, height):
    """d centre, d rho along increasing position."""
    p0, p1, normal, a, b, c = conic
    closed = a < 0
    with np.errstate(all="ignore"):
        middle = -b / (2 * a)
        rise = np.where(closed, -height / np.sqrt(np.abs(a)), 2 * height / (2 * a * rho + b))
        lift = np.where(closed, np.sqrt(np.abs(a)) * (rho - middle), 1.0)
    return p1 * rise[:, None] + normal * lift[:, None], rise


def follow(crystal, atoms, shifts, fourth, centre, rho):
    """Follow edges to their far ends. `atoms`, `shifts` (n, 4) are the vertex each starts from, at `centre` with radius `rho`; the edge touches the three atoms other than column `fourth` and leaves it behind.

    Returns the atom and shift met at the far end, its centre and radius, and the narrowest radius on the way."""
    n = len(atoms)
    rows = np.arange(n)
    others = np.array([[1, 2, 3], [0, 2, 3], [0, 1, 3], [0, 1, 2]])[fourth]
    triple, triple_shift = atoms[rows[:, None], others], shifts[rows[:, None], others]
    corners, corner_radii = crystal.at(triple, triple_shift), crystal.radii[triple]
    origin, r0 = corners[:, 0], corner_radii[:, 0]
    behind, behind_shift = atoms[rows, fourth], shifts[rows, fourth]
    conic = conics(corners, corner_radii)
    closed = conic[3] < 0
    height = ((centre - origin) * conic[2]).sum(1)
    start = position_on(conic, rho, height)
    along, grow = tangent(conic, rho, height)
    leaving = ((centre - crystal.at(behind, behind_shift)) * along).sum(1) / np.maximum(rho + crystal.radii[behind], 1e-12)
    way = np.where(leaving >= grow, 1.0, -1.0)
    lowest = -corner_radii.min(1)

    def same(atom, shift, other, other_shift):
        return (atom == other) & (shift == other_shift).all(-1)

    def first(edges, atom, shift):
        """The earliest place ahead on each edge where one of its row of atoms is touched."""
        part = [x[edges] for x in conic]
        wide = [x[:, None] for x in part]
        radius = crystal.radii[atom]
        rho_, height_ = touching(origin[edges][:, None], wide, r0[edges][:, None], crystal.at(atom, shift), radius)
        ahead = way[edges][:, None, None] * (position_on(part, rho_, height_) - start[edges][:, None, None])
        ring = closed[edges][:, None, None]
        ahead = np.where(ring, np.mod(ahead, 2 * np.pi), ahead)
        usable = np.isfinite(ahead) & (rho_ > np.maximum(lowest[edges][:, None], -radius)[..., None])
        for corner in range(3):
            usable &= ~same(atom, shift, triple[edges, corner][:, None], triple_shift[edges, corner][:, None])[..., None]
        # The start itself is where the atom behind touches: that one place is not ahead, whatever rounding says.
        own = same(atom, shift, behind[edges][:, None], behind_shift[edges][:, None])
        distance = np.where(usable, np.where(ring, np.minimum(ahead, 2 * np.pi - ahead), np.abs(ahead)), np.inf)
        nearer = distance[..., 0] <= distance[..., 1]
        usable[..., 0] &= ~(own & nearer)
        usable[..., 1] &= ~(own & ~nearer)
        ahead = np.where(usable & (ahead > 0), ahead, np.inf).reshape(len(edges), -1)
        pick = ahead.argmin(1)
        at = np.arange(len(edges))
        return (ahead[at, pick], atom[at, pick // 2], shift[at, pick // 2],
                rho_.reshape(len(edges), -1)[at, pick], height_.reshape(len(edges), -1)[at, pick])

    met, met_shift = np.full(n, -1), np.zeros((n, 3), int)
    reach, new_rho, new_height = np.full(n, np.inf), np.full(n, np.nan), np.full(n, np.nan)

    def keep(edges, found):
        reach[edges], met[edges], met_shift[edges], new_rho[edges], new_height[edges] = found

    waiting, k = rows, min(FIRST_GUESS, crystal.tree.n)
    while len(waiting):
        found = first(waiting, *crystal.near(centre[waiting], k))
        ok = np.isfinite(found[0])
        keep(waiting[ok], [x[ok] for x in found])
        waiting = waiting[~ok]
        if k == crystal.tree.n:
            break
        k = min(4 * k, crystal.tree.n)
    active = np.flatnonzero(met >= 0)
    end = np.full((n, 3), np.nan)
    while len(active):
        checkpoint()
        end[active] = (origin[active] + conic[0][active] + conic[1][active] * new_rho[active, None]
                       + conic[2][active] * new_height[active, None])
        clear, atom, shift = crystal.nearest(end[active])
        blocked = clear < new_rho[active] - EMPTY
        edges = active[blocked]
        if not len(edges):
            break
        found = first(edges, atom[blocked][:, None], shift[blocked][:, None])
        earlier = found[0] < reach[edges]
        # No earlier place: the start was not a vertex to within rounding. The edge is given up, and counted by the caller.
        met[edges[~earlier]] = -1
        active = edges[earlier]
        keep(active, [x[earlier] for x in found])
    a, b, c = conic[3:]
    with np.errstate(all="ignore"):
        root = np.sqrt(np.maximum(b * b - 4 * a * c, 0))
        plane = np.where(np.abs(a) < 1e-14, -c / b, np.stack([(-b - root) / (2 * a), (-b + root) / (2 * a)], -1).max(-1))
        plane = np.where(closed, np.minimum((-b - root) / (2 * a), (-b + root) / (2 * a)), plane)
        crossed = np.where(closed, np.mod(way * (np.pi - start), 2 * np.pi) < reach, start * (start + way * reach) < 0)
    bottleneck = np.minimum(rho, new_rho)
    in_plane = crossed & (plane < bottleneck)
    bottleneck = np.where(in_plane, plane, bottleneck)
    where = np.where(in_plane[:, None], origin + conic[0] + conic[1] * bottleneck[:, None],
                     np.where((rho <= new_rho)[:, None], centre, end))
    return met, met_shift, end, new_rho, bottleneck, where


def four_atom_spheres(corners, radii):
    """Both spheres touching four atoms: centres (n, 2, 3) and radii (n, 2), the smaller first, nan where there is none."""
    x0, r0 = corners[:, 0], radii[:, 0]
    matrix = corners[:, 1:] - x0[:, None]
    cross = np.cross(matrix[:, [1, 2, 0]], matrix[:, [2, 0, 1]])
    det = (matrix[:, 0] * cross[:, 0]).sum(1)
    solvable = np.abs(det) > 1e-12
    cross /= np.where(solvable, det, 1.0)[:, None, None]
    rhs = 0.5 * ((matrix ** 2).sum(-1) - radii[:, 1:] ** 2 + r0[:, None] ** 2)
    u = np.einsum("nk,nkj->nj", rhs, cross)
    v = np.einsum("nk,nkj->nj", r0[:, None] - radii[:, 1:], cross)
    a, b, c = (v * v).sum(1) - 1, 2 * ((u * v).sum(1) - r0), (u * u).sum(1) - r0 ** 2
    with np.errstate(all="ignore"):
        q = -0.5 * (b + np.where(b >= 0, 1.0, -1.0) * np.sqrt(b * b - 4 * a * c))
        rho = np.sort(np.stack([q / a, c / q], -1), axis=1)
    rho[~solvable] = np.nan
    return x0[:, None] + u[:, None] + v[:, None] * rho[..., None], rho


def canonical(crystal, atoms, shifts, centres, rho):
    """A name for each vertex that no lattice translation changes: its atoms in order, shifts taken from the first, and which of the two spheres touching them it is. Also the ordered atoms and that first shift.

    The two are told apart by size, or, when they are of one size, mirrored in a plane the atoms nearly share, by their side of it."""
    order = np.lexsort((shifts[..., 2], shifts[..., 1], shifts[..., 0], atoms), axis=1)
    atoms = np.take_along_axis(atoms, order, 1)
    shifts = np.take_along_axis(shifts, order[..., None], 1)
    first = shifts[:, 0]
    relative = shifts - first[:, None]
    corners = crystal.at(atoms, shifts)
    both = four_atom_spheres(corners, crystal.radii[atoms])[1]
    single = ~np.isfinite(both).all(1)
    larger = np.abs(both[:, 1] - rho) < np.abs(both[:, 0] - rho)
    normal = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    above = ((centres - corners[:, 0]) * normal).sum(1) > 0
    # Four atoms nearly in a plane leave the two sizes to rounding, and their spheres are mirror images: the side decides.
    planar = np.abs(((corners[:, 3] - corners[:, 0]) * normal).sum(1)) <= FLAT
    alike = planar | (~single & (np.nan_to_num(both[:, 1] - both[:, 0]) <= ALIKE))
    which = np.where(alike, 2 + above, np.where(single, 0, larger))
    return np.column_stack([atoms, relative[:, 1:].reshape(len(atoms), 9), which]), order, first


class Network:
    """The vertices and edges reached so far. `explore` enters more starting vertices and follows every edge from them; what is already known is not followed again."""

    def __init__(self, crystal):
        self.crystal, self.names = crystal, {}
        self.atoms, self.shifts = np.empty((0, 4), int), np.empty((0, 4, 3), int)
        self.centres, self.radii = np.empty((0, 3)), np.empty(0)
        self.explored = np.empty((0, 4), bool)
        self.found, self.given_up = [], 0

    def enter(self, atoms, shifts, centres, radii):
        """Number of each vertex and the lattice offset from the stored copy to this one; new ones are stored in the home cell."""
        crystal = self.crystal
        key, order, first = canonical(crystal, atoms, shifts, centres, radii)
        names = np.ascontiguousarray(key).view(np.dtype((np.void, key.dtype.itemsize * key.shape[1]))).reshape(-1)
        vertex, fresh, known = np.empty(len(names), int), [], len(self.centres)
        for row, name in enumerate(names.tolist()):
            number = vertex[row] = self.names.setdefault(name, len(self.names))
            if number == known + len(fresh):
                fresh.append(row)
        if fresh:
            home = np.floor(centres[fresh] @ crystal.inverse).astype(int)
            rows = np.array(fresh)[:, None]
            self.atoms = np.concatenate([self.atoms, atoms[rows, order[fresh]]])
            self.shifts = np.concatenate([self.shifts, shifts[rows, order[fresh]] - home[:, None]])
            self.centres = np.concatenate([self.centres, centres[fresh] - home @ crystal.cell])
            self.radii = np.concatenate([self.radii, radii[fresh]])
            self.explored = np.concatenate([self.explored, np.zeros((len(fresh), 4), bool)])
        return vertex, first - self.shifts[vertex, 0], order

    def explore(self, seeds):
        done = len(self.centres)
        self.enter(*seeds)
        while done < len(self.centres):
            vertex, fourth = np.nonzero(~self.explored[done:])
            vertex = vertex + done
            done = len(self.centres)
            met, met_shift, end, rho, narrow, where = follow(
                self.crystal, self.atoms[vertex], self.shifts[vertex], fourth, self.centres[vertex], self.radii[vertex])
            reached = met >= 0
            self.given_up += int((~reached).sum())
            vertex, fourth = vertex[reached], fourth[reached]
            there, there_shift = self.atoms[vertex].copy(), self.shifts[vertex].copy()
            rows = np.arange(len(vertex))
            there[rows, fourth], there_shift[rows, fourth] = met[reached], met_shift[reached]
            other, offset, order = self.enter(there, there_shift, end[reached], rho[reached])
            self.explored[other, (order == fourth[:, None]).argmax(1)] = True
            self.found.append((vertex, other, offset, narrow[reached], where[reached]))

    def edges(self):
        """From, to, lattice offset, narrowest radius, and where."""
        return [np.concatenate(x) for x in zip(*self.found)] if self.found else []


def seed_vertices(crystal, points, near=12):
    """Vertices to start from: every empty sphere touching four of the `near` atoms whose surfaces are nearest to each point."""
    atom, shift = crystal.near(points, min(4 * near, crystal.tree.n))
    surface = np.linalg.norm(points[:, None] - crystal.at(atom, shift), axis=2) - crystal.radii[atom]
    order = np.argsort(surface, axis=1)[:, :near]
    atom, shift = np.take_along_axis(atom, order, 1), np.take_along_axis(shift, order[..., None], 1)
    fours = np.array(list(combinations(range(atom.shape[1]), 4)))
    atoms, shifts = atom[:, fours].reshape(-1, 4), shift[:, fours].reshape(-1, 4, 3)
    centres, radii = four_atom_spheres(crystal.at(atoms, shifts), crystal.radii[atoms])
    found = []
    for column in (0, 1):
        rows = np.flatnonzero(np.isfinite(radii[:, column]) & (radii[:, column] > 0))
        rows = rows[np.abs(crystal.nearest(centres[rows, column])[0] - radii[rows, column]) < 0.1 * EMPTY]
        found.append((atoms[rows], shifts[rows], centres[rows, column], radii[rows, column]))
    return [np.concatenate(x) for x in zip(*found)]


def covered(crystal, points, centres, radii):
    """Whether each point lies inside one of the empty spheres or their lattice copies."""
    inside = np.zeros(len(points), bool)
    if not len(points) or not len(radii):
        return inside
    reach = radii[:, None] * np.linalg.norm(crystal.inverse, axis=0)
    frac = centres @ crystal.inverse
    spheres = []
    for shift in SHIFTS:
        near = np.all((frac + shift >= -reach) & (frac + shift <= 1 + reach), axis=1)
        spheres.append(np.column_stack([(frac[near] + shift) @ crystal.cell, radii[near]]))
    spheres = np.concatenate(spheres)
    tree = cKDTree(points)
    for found in tree.query_ball_point(spheres[:, :3], spheres[:, 3], workers=crystal.workers, return_sorted=False):
        inside[found] = True
    return inside


def skeleton(cell, frac, radii, workers=1, tries=6):
    """The whole network of a crystal, and how far out atom copies were needed. Tries another displacement when rounding made an edge impossible to follow."""
    counts = np.maximum(1, np.round(np.linalg.norm(cell, axis=1) / 3.0)).astype(int)
    starts = (np.stack(np.meshgrid(*[np.arange(k) for k in counts], indexing="ij"), -1).reshape(-1, 3) + 0.37) / counts @ cell
    margin, best = 6.0, None
    for attempt in range(tries):
        displaced = frac + np.random.default_rng(attempt).uniform(-JITTER, JITTER, frac.shape) @ np.linalg.inv(cell)
        crystal = Crystal(cell, displaced, radii, margin, workers)
        while True:
            network = Network(crystal)
            clear = crystal.nearest(starts)[0]
            waiting = starts[np.argsort(-clear, kind="stable")][:max(1, int((clear > 0).sum()))]
            # The widest places reach the whole network; a place none of its spheres covers may belong to a part not reached yet.
            while len(waiting) and network.radii.max(initial=0.0) + radii.max() <= margin:
                network.explore(seed_vertices(crystal, waiting[:START_PLACES]))
                waiting = waiting[START_PLACES:]
                waiting = waiting[~covered(crystal, waiting, network.centres, network.radii)]
            needed = network.radii.max(initial=0.0) + radii.max()
            if needed <= margin:
                break
            # The widest sphere reaches past the copies kept, so a nearer atom may have been missed.
            margin = needed + 0.5
            crystal.spread(margin)
        if best is None or network.given_up < best.given_up:
            best = network
        if best.given_up == 0 and len(best.radii):
            break
    return (best.centres, best.radii, best.edges(), best.given_up), margin


def basins(radii, edges, tolerance):
    """The widest point above each vertex, and the lattice offset to it: every vertex steps to a neighbour it can reach without narrowing by more than `tolerance`, until none is wider."""
    n = len(radii)
    start, end, offset, narrow = edges[:4]
    a, b = np.r_[start, end], np.r_[end, start]
    step, narrow = np.r_[offset, -offset], np.r_[narrow, narrow]
    higher = (radii[b] > radii[a]) | ((radii[b] == radii[a]) & (b < a))
    usable = np.flatnonzero(higher & (narrow >= radii[a] - tolerance))
    usable = usable[np.lexsort((b[usable], radii[b[usable]], a[usable]))]
    last = np.r_[a[usable][1:] != a[usable][:-1], True] if len(usable) else np.empty(0, bool)
    pick = usable[last]
    up, shift = np.arange(n), np.zeros((n, 3), int)
    up[a[pick]], shift[a[pick]] = b[pick], step[pick]
    while True:
        further = up[up]
        if np.array_equal(further, up):
            return up, shift
        shift = shift + shift[up]
        up = further


def settle(values, gap):
    """Values closer together than `gap` made equal, so symmetric copies compare as equal whatever the displacement did."""
    order = np.argsort(values, kind="stable")
    group = np.cumsum(np.r_[0, np.diff(values[order]) > gap]) if len(values) else np.empty(0, int)
    mean = np.bincount(group, values[order]) / np.maximum(np.bincount(group), 1)
    settled = np.empty(len(values))
    settled[order] = mean[group]
    return settled
