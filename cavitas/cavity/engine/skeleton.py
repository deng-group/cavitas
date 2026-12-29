"""The exact skeleton of the empty space: every empty sphere touching four atoms, and the paths between them that touch three.

Clearance is the distance to the nearest atom surface. Its Voronoi diagram for spheres of different sizes (the Voronoi S-network, or Apollonius diagram) holds every widest point at a vertex and every narrowest passage on an edge. Each edge is followed from a vertex in closed form: the centres of spheres touching three atoms lie on one conic, and the first atom to touch the growing sphere is its far end. A first guess comes from near atoms; an atom found inside the guessed sphere is met earlier, so it replaces the guess until none is left; then every atom that could touch a sphere on the way is tried as well (`on_the_way`), so none that comes near and leaves again is missed. No step size, no neighbour limit, no walking.

Atoms are displaced by about `JITTER`, and the cell's corners too, since the copies of one atom move together, so that no five surfaces are ever equally near; clearance moves by about that much, and every number a map gives is taken from the undisplaced atoms.
"""

from math import dist

import numpy as np
from scipy.spatial import cKDTree

from .geometry import SHIFTS
from .stopping import checkpoint

JITTER = 1e-6
FIRST_GUESS = 24
START_PLACES = 32
SAME_PLACE = 1e-4
"""Two centres on the same four atoms nearer than this are one vertex reached along two edges."""
EMPTY = 1e-10
"""How far inside a sphere another surface may reach before the sphere counts as not empty: rounding, far below JITTER."""
ROOM = 1e-7
"""Added to a bound on where an atom can matter, so that rounding never leaves one out."""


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

    def within(self, points, reach):
        """Every atom whose surface comes within `reach` of each point, as point number, atom and lattice shift."""
        needed = reach.max(initial=0.0) + self.radii.max()
        if needed > self.margin:
            self.spread(needed + 0.5)
        home = np.floor(points @ self.inverse)
        inside = points - home @ self.cell
        rows, copies = [np.empty(0, int)], [np.empty(0, int)]
        for radius, members, tree in self.groups:
            found = tree.query_ball_point(inside, np.maximum(reach + radius, 0), workers=self._threads(points), return_sorted=False)
            counts = np.fromiter(map(len, found), int, len(found))
            rows.append(np.repeat(np.arange(len(points)), counts))
            copies.append(members[np.concatenate([np.empty(0, int), *found]).astype(int)])
        row, copy = np.concatenate(rows), np.concatenate(copies)
        return row, self.atom[copy], self.shift[copy] + home.astype(int)[row]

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


def passes_widest(start, turn):
    """Whether the way along a closed conic goes through its widest sphere, which is where the angle is zero."""
    return np.abs(np.mod(start + 0.5 * turn + np.pi, 2 * np.pi) - np.pi) <= 0.5 * np.abs(turn)


def on_the_way(crystal, origin, held_radius, conic, begin, end, start, turn, seen):
    """Every atom that could touch a sphere on the way from one empty sphere to another, as edge number, atom and lattice shift.

    `origin` and `held_radius` are an atom the sphere touches all the way, `begin`, `end` are centres and radii, `start` the position on the conic (`position_on`) and `turn` how far the way goes from it; every atom whose centre is nearer to the beginning than `seen` has been tried already.
    Along an open conic that crosses the plane of its three atoms the radius is convex in the height, and the centre strays from the straight line between the ends by less than the radius falls below its own straight line. So a sphere on the way lies inside the ball interpolated between the two ends, and an atom touches one only if it reaches into such a ball: a quadratic in the place along the line. On the other two kinds of conic every sphere lies in a ball around the middle of the way, and the atoms that reach into it are all kept."""
    (centre, rho), (far, far_rho) = begin, end
    line, rise = far - centre, far_rho - rho
    length = np.linalg.norm(line, axis=1)
    middle = centre + line * (0.5 * (1 + rise / np.maximum(length, 1e-12)))[:, None]
    around = 0.5 * (length + rho + far_rho)
    p0, p1, normal, a, b, c = conic
    apart = (a >= 0) & (b * b < 4 * a * c)
    around[apart] += 2 * np.abs(rise[apart])
    loose = apart | (a < 0)
    closed = np.flatnonzero(a < 0)
    if len(closed):
        a, b, c = (x[closed] for x in conic[3:])
        centre_rho, half = -b / (2 * a), np.sqrt(np.maximum(b * b - 4 * a * c, 0)) / (2 * -a)
        angle = start[closed] + 0.5 * turn[closed]
        widest = passes_widest(start[closed], turn[closed])
        middle_rho = centre_rho + half * np.cos(angle)
        middle[closed] = (origin[closed] + p0[closed] + p1[closed] * middle_rho[:, None]
                          + normal[closed] * (np.sqrt(-a) * half * np.sin(angle))[:, None])
        most = np.where(widest, centre_rho + half, np.maximum(rho[closed], far_rho[closed]))
        # How far a centre strays from the middle one: by the length of the way, and never farther than two spheres touching one atom can be apart.
        around[closed] = most + np.minimum(np.linalg.norm(p1[closed], axis=1) * half * np.minimum(0.5 * np.abs(turn[closed]), 2.0),
                                           most + middle_rho + 2 * held_radius[closed])
    unseen = np.flatnonzero(np.linalg.norm(middle - centre, axis=1) + around + crystal.radii.max() + ROOM > seen)
    row, atom, shift = crystal.within(middle[unseen], around[unseen] + ROOM)
    row = unseen[row]
    away = crystal.at(atom, shift) - centre[row]
    size = rho[row] + crystal.radii[atom]
    square = (length ** 2 - rise ** 2)[row]
    slope = (away * line[row]).sum(1) + size * rise[row]
    with np.errstate(all="ignore"):
        place = np.where(square > 0, np.clip(slope / square, 0, 1), 0.5)
    inside = (square * place - 2 * slope) * place + (away * away).sum(1) - size ** 2 < -EMPTY
    kept = np.flatnonzero(inside | loose[row])
    return row[kept], atom[kept], shift[kept]


def travel(crystal, conic, held, held_shift, behind, behind_shift, centre, rho, way):
    """Move an empty sphere at `centre` with radius `rho` along a curve on which it goes on touching the atoms `held`, until it touches one more. `way` is +1 or -1, towards larger or smaller `position_on`; `behind` is the atom it also touches at the start, -1 for none.

    Returns the atom and shift met (-1 where rounding made it impossible), the centre and radius there, the position on the conic at the start and how far it went."""
    n = len(held)
    rows = np.arange(n)
    origin, r0 = crystal.at(held[:, 0], held_shift[:, 0]), crystal.radii[held[:, 0]]
    closed = conic[3] < 0
    start = position_on(conic, rho, ((centre - origin) * conic[2]).sum(1))
    lowest = -crystal.radii[held].min(1)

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
        for corner in range(held.shape[1]):
            usable &= ~same(atom, shift, held[edges, corner][:, None], held_shift[edges, corner][:, None])[..., None]
        # The start itself is where the atom behind touches: that one place is not ahead, whatever rounding says.
        own = same(atom, shift, behind[edges][:, None], behind_shift[edges][:, None])
        distance = np.where(usable, np.where(ring, np.minimum(ahead, 2 * np.pi - ahead), np.abs(ahead)), np.inf)
        nearer = distance[..., 0] <= distance[..., 1]
        usable[..., 0] &= ~(own & nearer)
        usable[..., 1] &= ~(own & ~nearer)
        ahead = np.where(usable & (ahead > 0), ahead, np.inf).reshape(len(edges), 2 * atom.shape[1])
        pick = ahead.argmin(1)
        at = np.arange(len(edges))
        return (ahead[at, pick], atom[at, pick // 2], shift[at, pick // 2],
                rho_.reshape(ahead.shape)[at, pick], height_.reshape(ahead.shape)[at, pick])

    met, met_shift = np.full(n, -1), np.zeros((n, 3), int)
    reach, new_rho, new_height = np.full(n, np.inf), np.full(n, np.nan), np.full(n, np.nan)

    def keep(edges, found):
        reach[edges], met[edges], met_shift[edges], new_rho[edges], new_height[edges] = found

    waiting, k, seen = rows, min(FIRST_GUESS, crystal.tree.n), np.zeros(n)
    while len(waiting):
        atom, shift = crystal.near(centre[waiting], k)
        seen[waiting] = np.linalg.norm(crystal.at(atom[:, -1], shift[:, -1]) - centre[waiting], axis=1)
        found = first(waiting, atom, shift)
        ok = np.isfinite(found[0])
        keep(waiting[ok], [x[ok] for x in found])
        waiting = waiting[~ok]
        if k == crystal.tree.n:
            break
        k = min(4 * k, crystal.tree.n)

    def shorten(edges, places, radii):
        """Where a sphere on the way is not empty, the atom inside it is met earlier. Returns the edges whose sphere is empty and those brought nearer."""
        clear, atom, shift = crystal.nearest(places)
        blocked = clear < radii - EMPTY
        found = first(edges[blocked], atom[blocked][:, None], shift[blocked][:, None])
        earlier = found[0] < reach[edges[blocked]]
        # No earlier place: the start was not a vertex to within rounding. The edge is given up, and counted by the caller.
        met[edges[blocked][~earlier]] = -1
        keep(edges[blocked][earlier], [x[earlier] for x in found])
        return edges[~blocked], edges[blocked][earlier]

    a, b, c = conic[3:]
    with np.errstate(all="ignore"):
        root = np.sqrt(np.maximum(b * b - 4 * a * c, 0))
        far, near = (-b - root) / (2 * a), (-b + root) / (2 * a)
    active = np.flatnonzero(met >= 0)
    end = np.full((n, 3), np.nan)
    while len(active):
        checkpoint()
        end[active] = (origin[active] + conic[0][active] + conic[1][active] * new_rho[active, None]
                       + conic[2][active] * new_height[active, None])
        settled, active = shorten(active, end[active], new_rho[active])
        # The widest sphere of a closed way is looked at too: it bounds how far off an atom can matter.
        round_ = closed[settled] & passes_widest(start[settled], way[settled] * reach[settled])
        widest = settled[round_]
        kept, nearer = shorten(widest, origin[widest] + conic[0][widest] + conic[1][widest] * far[widest, None], far[widest])
        settled, active = np.concatenate([settled[~round_], kept]), np.concatenate([active, nearer])
        # An edge whose end is empty may still have an atom that touches on the way and leaves again.
        row, atom, shift = on_the_way(crystal, origin[settled], r0[settled], [x[settled] for x in conic], (centre[settled], rho[settled]),
                                      (end[settled], new_rho[settled]), start[settled], way[settled] * reach[settled], seen[settled])
        other = ~same(atom[:, None], shift[:, None], held[settled[row]], held_shift[settled[row]]).any(1)
        row, atom, shift = row[other], atom[other], shift[other]
        found = first(settled[row], atom[:, None], shift[:, None])
        order = np.lexsort((found[0], row))
        order = order[np.diff(row[order], prepend=-1) != 0]
        order = order[found[0][order] < reach[settled[row[order]]]]
        keep(settled[row[order]], [x[order] for x in found])
        active = np.concatenate([active, settled[row[order]]])
    return met, met_shift, end, new_rho, start, reach


def follow(crystal, atoms, shifts, fourth, centre, rho):
    """Follow edges to their far ends. `atoms`, `shifts` (n, 4) are the vertex each starts from, at `centre` with radius `rho`; the edge touches the three atoms other than column `fourth` and leaves it behind.

    Returns the atom and shift met at the far end, its centre and radius, and the narrowest radius on the way and where it is."""
    rows = np.arange(len(atoms))
    others = np.array([[1, 2, 3], [0, 2, 3], [0, 1, 3], [0, 1, 2]])[fourth]
    held, held_shift = atoms[rows[:, None], others], shifts[rows[:, None], others]
    corners = crystal.at(held, held_shift)
    origin = corners[:, 0]
    behind, behind_shift = atoms[rows, fourth], shifts[rows, fourth]
    conic = conics(corners, crystal.radii[held])
    along, grow = tangent(conic, rho, ((centre - origin) * conic[2]).sum(1))
    leaving = ((centre - crystal.at(behind, behind_shift)) * along).sum(1) / np.maximum(rho + crystal.radii[behind], 1e-12)
    way = np.where(leaving >= grow, 1.0, -1.0)
    met, met_shift, end, new_rho, start, reach = travel(crystal, conic, held, held_shift, behind, behind_shift, centre, rho, way)
    a, b, c = conic[3:]
    closed = a < 0
    with np.errstate(all="ignore"):
        root = np.sqrt(np.maximum(b * b - 4 * a * c, 0))
        one, two = (-b - root) / (2 * a), (-b + root) / (2 * a)
        plane = np.where(np.abs(a) < 1e-14, -c / b, np.where(closed, np.minimum(one, two), np.maximum(one, two)))
        crossed = np.where(closed, np.mod(way * (np.pi - start), 2 * np.pi) < reach, start * (start + way * reach) < 0)
    bottleneck = np.minimum(rho, new_rho)
    in_plane = crossed & (plane < bottleneck)
    bottleneck = np.where(in_plane, plane, bottleneck)
    where = np.where(in_plane[:, None], origin + conic[0] + conic[1] * bottleneck[:, None],
                     np.where((rho <= new_rho)[:, None], centre, end))
    return met, met_shift, end, new_rho, bottleneck, where


def rise(crystal, points):
    """A vertex above each point: the sphere there grows away from the atom that sets it until it touches a second, away from both until it touches a third, and along the edge of the three to a fourth."""
    rho, first, first_shift = crystal.nearest(points)
    origin, r0 = crystal.at(first, first_shift), crystal.radii[first]
    away = points - origin
    away[np.linalg.norm(away, axis=1) < 1e-9] = [1.0, 0.0, 0.0]
    away /= np.linalg.norm(away, axis=1)[:, None]

    def touches(atom, shift):
        """The radius at which the sphere growing away from the first atom touches another."""
        apart, radius = origin[:, None] - crystal.at(atom, shift), crystal.radii[atom]
        along = (apart * away[:, None]).sum(-1)
        closing = 2 * (radius - r0[:, None] - along)
        gap = (apart * apart).sum(-1) + 2 * along * r0[:, None] + r0[:, None] ** 2 - radius ** 2
        with np.errstate(all="ignore"):
            size = gap / closing
        return np.where((closing > 0) & (size > np.maximum(rho[:, None] - EMPTY, -radius)), size, np.inf)

    # Copies of the first atom itself always stand in the way somewhere, so there is a first guess.
    atom, shift = np.repeat(first[:, None], len(SHIFTS), 1), first_shift[:, None] + SHIFTS
    size = touches(atom, shift)
    rows, pick = np.arange(len(points)), size.argmin(1)
    second, second_shift, wide = atom[rows, pick], shift[rows, pick], size[rows, pick]
    while True:
        clear, atom, shift = crystal.nearest(origin + away * (r0 + wide)[:, None])
        size = touches(atom[:, None], shift[:, None])[:, 0]
        nearer = (clear < wide - EMPTY) & (size < wide)
        if not nearer.any():
            break
        second[nearer], second_shift[nearer], wide[nearer] = atom[nearer], shift[nearer], size[nearer]

    centre = origin + away * (r0 + wide)[:, None]
    line = crystal.at(second, second_shift) - origin
    length = np.linalg.norm(line, axis=1)
    line /= length[:, None]
    level, slope = 0.5 * (length + (r0 ** 2 - crystal.radii[second] ** 2) / length), (r0 - crystal.radii[second]) / length
    side = centre - origin
    side -= (side * line).sum(1)[:, None] * line
    flat = np.linalg.norm(side, axis=1) < 1e-9
    side[flat] = np.cross(line[flat], np.eye(3)[np.abs(line[flat]).argmin(1)])
    side /= np.linalg.norm(side, axis=1)[:, None]
    conic = (line * level[:, None], line * slope[:, None], side, 1 - slope ** 2, 2 * (r0 - level * slope), r0 ** 2 - level ** 2)
    held, held_shift = np.stack([first, second], 1), np.stack([first_shift, second_shift], 1)
    nobody, nowhere = np.full(len(points), -1), np.zeros((len(points), 3), int)
    for _ in range(2):
        met, met_shift, centre, rho = travel(crystal, conic, held, held_shift, nobody[:len(held)], nowhere[:len(held)], centre, wide,
                                             np.ones(len(held)) if held.shape[1] == 2 else np.where(grow >= 0, 1.0, -1.0))[:4]
        kept = met >= 0
        held = np.column_stack([held, met])[kept]
        held_shift = np.concatenate([held_shift, met_shift[:, None]], 1)[kept]
        centre, wide = centre[kept], rho[kept]
        if held.shape[1] == 3:
            corners = crystal.at(held, held_shift)
            conic = conics(corners, crystal.radii[held])
            grow = tangent(conic, wide, ((centre - corners[:, 0]) * conic[2]).sum(1))[1]
    return held, held_shift, centre, wide


def canonical(crystal, atoms, shifts, centres):
    """A name for the atoms of each vertex that no lattice translation changes: the atoms in order and their shifts taken from the first. Also that order, the first shift, and the centre taken from the first atom."""
    order = np.lexsort((shifts[..., 2], shifts[..., 1], shifts[..., 0], atoms), axis=1)
    atoms = np.take_along_axis(atoms, order, 1)
    shifts = np.take_along_axis(shifts, order[..., None], 1)
    first = shifts[:, 0]
    relative = shifts - first[:, None]
    return np.column_stack([atoms, relative[:, 1:].reshape(len(atoms), 9)]), order, first, centres - crystal.at(atoms[:, 0], first)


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
        key, order, first, seat = canonical(crystal, atoms, shifts, centres)
        names = np.ascontiguousarray(key).view(np.dtype((np.void, key.dtype.itemsize * key.shape[1]))).reshape(-1)
        vertex, fresh, known = np.empty(len(names), int), [], len(self.centres)
        for row, (name, place) in enumerate(zip(names.tolist(), seat.tolist())):
            # Two spheres can touch the same four atoms: they are told apart by where they are.
            spheres = self.names.setdefault(name, [])
            for number, there in spheres:
                if dist(place, there) < SAME_PLACE:
                    vertex[row] = number
                    break
            else:
                vertex[row] = known + len(fresh)
                spheres.append((known + len(fresh), place))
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
    # No place is farther than half a step's diagonal from a start, and clearance changes by no more than the distance.
    apart = np.linalg.norm(np.array([[1, 1, 1], [1, 1, -1], [1, -1, 1], [-1, 1, 1]]) / counts @ cell, axis=1).max() / 2
    margin, best = 6.0, None
    for attempt in range(tries):
        shake = np.random.default_rng(attempt)
        displaced = frac + shake.uniform(-JITTER, JITTER, frac.shape) @ np.linalg.inv(cell)
        crystal = Crystal(cell + shake.uniform(-JITTER, JITTER, (3, 3)), displaced, radii, margin, workers)
        while True:
            network = Network(crystal)
            clear = crystal.nearest(starts)[0]
            if clear.max() + apart + radii.max() > margin:
                margin = clear.max() + apart + radii.max()
                crystal.spread(margin)
                clear = crystal.nearest(starts)[0]
            waiting = starts[np.argsort(-clear, kind="stable")][:max(1, int((clear > 0).sum()))]
            # The widest places reach the whole network; a place none of its spheres covers may belong to a part not reached yet.
            while len(waiting) and network.radii.max(initial=0.0) + radii.max() <= margin:
                network.explore(rise(crystal, waiting[:START_PLACES]))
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
    straight = best.crystal.inverse @ cell
    edges = best.edges()
    if edges:
        edges[4] = edges[4] @ straight
    return (best.centres @ straight, best.radii, edges, best.given_up), margin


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
