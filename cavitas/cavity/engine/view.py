"""Cutting a map into cavities with a probe radius, a depth threshold and a separation radius."""

import itertools
import string
import time
from collections import Counter
from dataclasses import dataclass, field

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

from .geometry import SHIFTS
from .skeleton import settle
from .stopping import checkpoint


def merge_widest_first(map_, edges, depth, separation, floor=-np.inf, noise=0.0, depths=None, between=None):
    """Join nodes across windows from the widest down; between equal windows, the shorter one first, so a bulge
    between two copies of one cavity goes to the nearer copy. A bulge tied to two wider groups by windows equal in
    width and length (a mirror between them), which would not join each other across them, joins neither, so symmetric
    copies come out alike: it is entered in
    `between` as {its root: (its widest clearance, {each group it lies between: the window to it})}, to be shared. A window of at least
    `separation` joins whatever it ties.

    Two groups join when the window is at least `separation`; when the lower group's widest clearance exceeds the
    window by less than `noise`; or, across a window of at least `floor` (one a guest centre can cross), when that
    excess is less than the fraction `depth` of the lower group's rise above `floor`: a bulge, not a space of its
    own, whatever the probe and the size of the space. A group that never reaches `floor` (no guest centre fits in
    it) joins across any window. Returns each node's group root and per root the number of
    independent cell offsets around closed loops (0 pocket, 1-3 channel dimensions). The depth of every pair of
    groups that met across a window of at least `floor`, as that fraction, is appended to `depths`."""
    a, b, offset, window = edges
    n = len(map_.node_height)
    parent = list(range(n))
    shift = [(0, 0, 0)] * n
    top = map_.node_height.tolist()
    loops = {}

    def find(i):
        path = []
        while parent[i] != i:
            path.append(i)
            i = parent[i]
        total = (0, 0, 0)
        for j in reversed(path):
            total = tuple(x + y for x, y in zip(total, shift[j]))
            shift[j], parent[j] = total, i
        return i

    span = np.linalg.norm((map_.node_frac[b] + offset - map_.node_frac[a]) @ map_.cell, axis=1)
    key = np.column_stack([-np.round(window, 6), np.round(settle(span, 1e-5), 6)])
    order = np.lexsort(key.T[::-1])
    starts = np.flatnonzero(np.r_[True, np.any(np.diff(key[order], axis=0) != 0, 1)])

    def joins(e, ri, rj):
        return may_join(window[e], min(top[ri], top[rj]))

    def may_join(width, lower_top):
        lower = lower_top - width
        if width >= separation or lower < noise or lower_top < floor:
            return True
        return width >= floor and lower < depth * (lower_top - floor)

    for tied in np.split(order, starts[1:]):
        checkpoint()
        partners = {}
        for e in tied:
            ri, rj = find(int(a[e])), find(int(b[e]))
            if ri != rj and window[e] < separation and joins(e, ri, rj) and top[ri] != top[rj]:
                low, high = (ri, rj) if top[ri] < top[rj] else (rj, ri)
                partners.setdefault(low, {}).setdefault(high, int(e))
        # Groups that would join across this very window are one space with the bulge between them.
        contested = {low for low, high in partners.items() if len(high) > 1
                     and not may_join(window[tied[0]], sorted(top[h] for h in high)[-2])}
        if between is not None:
            for low in contested:
                between.setdefault(low, (top[low], partners[low]))
        for e in tied:
            i, j = int(a[e]), int(b[e])
            ri, rj = find(i), find(j)
            delta = tuple(int(x + o - y) for x, o, y in zip(shift[i], offset[e], shift[j]))
            if ri == rj:
                if any(delta):
                    loops.setdefault(ri, []).append(delta)
                continue
            if depths is not None and window[e] >= floor and min(top[ri], top[rj]) > floor:
                depths.append((min(top[ri], top[rj]) - window[e]) / (min(top[ri], top[rj]) - floor))
            if (ri in contested or rj in contested) or not joins(e, ri, rj):
                continue
            parent[rj], shift[rj] = ri, delta
            top[ri] = max(top[ri], top[rj])
            loops.setdefault(ri, []).extend(loops.pop(rj, []))
    roots = np.array([find(i) for i in range(n)], int)
    rank = {r: int(np.linalg.matrix_rank(np.array(loops[r]))) if loops.get(r) else 0 for r in set(roots.tolist())}
    return roots, rank


def join_within_a_guest(map_, root, nodes, reach, probe, tie=1e-3):
    """Join cavities a guest centre can pass between whose widest points are nearer than two probe radii: two guest
    centres cannot both sit there, so it is one space. A cavity joins every such neighbour as wide as itself
    (copies of one channel) and the nearest wider one; with two wider ones equally near (a mirror between them) it
    stays on its own. All decisions are taken on the cavities as they are and applied together, and distances are
    measured from every point within `tie` of a cavity's widest, so symmetric copies come out alike. Returns the new
    roots and every distance compared with the limit."""
    heights = map_.node_height
    tops = {}
    for node in nodes:
        r = int(root[node])
        tops[r] = max(tops.get(r, -np.inf), heights[node])
    widest = {}
    for node in nodes:
        r = int(root[node])
        if heights[node] >= tops[r] - tie:
            widest.setdefault(r, []).append(int(node))
    between = np.flatnonzero(reach & (root[map_.edge_a] != root[map_.edge_b]))
    pairs = {tuple(sorted(p)) for p in zip(root[map_.edge_a[between]].tolist(), root[map_.edge_b[between]].tolist())}

    def distance(x, y):
        gap = (map_.node_frac[widest[y]][None, :, None] + SHIFTS[None, None]
               - map_.node_frac[widest[x]][:, None, None]) @ map_.cell
        return float(np.linalg.norm(gap, axis=-1).min())

    near = {}
    compared = []
    for x, y in pairs:
        d = distance(x, y)
        compared.append(d)
        if d < 2 * probe:
            near.setdefault(x, []).append((d, y))
            near.setdefault(y, []).append((d, x))
    links = []
    for r, options in near.items():
        links += [(r, c) for _, c in options if abs(tops[c] - tops[r]) <= tie]
        wider = sorted((d, c) for d, c in options if tops[c] > tops[r] + tie)
        if wider and (len(wider) == 1 or wider[1][0] - wider[0][0] > tie):
            links.append((r, wider[0][1]))
    index = {r: i for i, r in enumerate(tops)}
    graph = coo_matrix((np.ones(len(links)), ([index[a] for a, _ in links], [index[b] for _, b in links])),
                       shape=(len(index), len(index)))
    component = connected_components(graph, directed=False)[1]
    leader = {}
    for r in sorted(tops, key=lambda r: -tops[r]):
        leader.setdefault(component[index[r]], r)
    joined = np.array([leader[component[index[r]]] if r in index else r for r in root.tolist()], int)
    return joined, np.array(compared)


def share_out(root, spaces, between, active, heights):
    """Settle the bulges that lie between equal groups. One whose groups ended up as one cavity belongs to it; of the
    others, too shallow to be cavities, each is returned with the cavities that share it and the window to each."""
    left = {}
    for low, (top, partners) in between.items():
        members = spaces == low
        # A bulge that has since joined something wider is that space now.
        if spaces[low] != low or top != heights[members].max() or not active[members].any() or not np.all(root[members] == low):
            continue
        sides = {}
        for high, edge in partners.items():
            if active[high] and root[high] != low:
                sides.setdefault(int(root[high]), edge)
        if len(sides) == 1:
            root = np.where(root == low, next(iter(sides)), root)
        elif sides:
            left[low] = sides
    # A bulge beside another bulge has no cavity to be shared by, and stays a space of its own.
    return root, {low: sides for low, sides in left.items() if not any(side in left for side in sides)}


def grown(labels, room):
    """Each cavity's grid labels grown outward, one grid step at a time, into the space where `room` holds (lower
    clearance than the probe needs), until it meets another cavity: the region is then the cavity's space, not only
    where a guest centre fits."""
    labels = labels.copy()
    flat, shape = labels.reshape(-1), np.array(labels.shape)
    free = np.flatnonzero((flat < 0) & room.reshape(-1))
    place = np.stack(np.unravel_index(free, labels.shape))
    stride = np.array([shape[1] * shape[2], shape[2], 1])
    while len(free):
        claimed = np.full(len(free), -1, labels.dtype)
        for axis in range(3):
            for step in (-1, 1):
                there = place[axis] + step
                wrap = np.where(there < 0, shape[axis], np.where(there >= shape[axis], -shape[axis], 0))
                beside = flat[free + (step + wrap) * stride[axis]]
                claimed = np.where(claimed < 0, beside, claimed)
        taken = claimed >= 0
        if not taken.any():
            break
        flat[free[taken]] = claimed[taken]
        free, place = free[~taken], place[:, ~taken]
    return labels


def family_name(i):
    """The ``i``-th family's letters, as spreadsheet columns count: A to Z, AA to ZZ, then AAA and on.

    The two-letter form ran out at 702 families and a large structure (75,816 sites) then failed with an IndexError.
    """
    letters = string.ascii_uppercase
    name = ""
    i += 1
    while i:
        i, rest = divmod(i - 1, 26)
        name = letters[rest] + name
    return name


def symmetry_classes(map_, cavity, nodes, count):
    """Per cavity, its symmetry class (cavities joined when a space-group operation maps most nodes of one onto
    nodes of the other and both have the same widest clearance) and its translation orbit (the same, by the pure
    translations alone: the same pore in another cell); and the number of minority mappings, which an exactly
    symmetric cut never has.

    A cavity's ID is its class letter (its type) and a number shared by the copies of one pore, the cavities related
    to it by a lattice translation; the number is a helper for naming."""
    tree, owner = map_.node_images(nodes)
    source = cavity[nodes]
    sizes = np.bincount(source, minlength=count)
    tops = np.zeros(count)
    np.maximum.at(tops, source, map_.node_height[nodes])
    pairs, moved, conflicts = [], [], 0
    for rotation, translation in map_.operations():
        checkpoint()
        pure = np.allclose(rotation, np.eye(3))
        image = ((map_.node_frac[nodes] @ rotation.T + translation) % 1) @ map_.cell
        distance, hit = tree.query(image)
        target = np.where(distance < 0.05, cavity[owner[hit]], -1)
        for (c, t), votes in Counter(zip(source.tolist(), target.tolist())).items():
            if t >= 0 and votes > sizes[c] / 2 and abs(tops[c] - tops[t]) < 0.02:
                pairs.append((c, t))
                if pure:
                    moved.append((c, t))
            elif t >= 0:
                conflicts += 1

    def components(edges):
        edges = np.array(edges, int).reshape(-1, 2)
        graph = coo_matrix((np.ones(len(edges)), (edges[:, 0], edges[:, 1])), shape=(count, count))
        return connected_components(graph, directed=False)[1]

    return components(pairs), components(moved), conflicts


def standard_keys(map_, positions):
    """A position's place in spglib's standardized conventional cell, reduced by its centring translations: the
    same for a cell and for any supercell of it, so numbers ordered by it survive a supercell."""
    data = map_.standard()
    P, p = np.asarray(data.transformation_matrix, float), np.asarray(data.origin_shift, float)
    pure = [t for r, t in zip(data.rotations, data.translations) if np.array_equal(r, np.eye(3, dtype=r.dtype))]
    centring = np.unique(np.round((np.asarray(pure) @ P.T) % 1, 4) % 1, axis=0)
    keys = []
    for x in positions:
        standard = x @ P.T + p
        keys.append(min(tuple(np.round((standard + c) % 1, 3) % 1) for c in centring))
    return keys


def widest_nodes(map_, root, nodes, tie=1e-6):
    """The node each cavity stands at: its widest, and of several within `tie` of it, as symmetry makes them, the first
    in the standard cell, so that rounding in the coordinates chooses neither a centre nor a name."""
    held = {}
    for node in nodes[np.argsort(-map_.node_height[nodes], kind="stable")].tolist():
        alike = held.setdefault(int(root[node]), [node])
        if node != alike[0] and map_.node_height[alike[0]] - map_.node_height[node] <= tie:
            alike.append(node)
    widest = {}
    for r, alike in held.items():
        if len(alike) == 1:
            widest[r] = alike[0]
            continue
        places = [map_.node_frac[node] % 1 for node in alike]
        first = [(key, tuple(np.round(place, 4) % 1), node) for key, place, node in zip(standard_keys(map_, places), places, alike)]
        widest[r] = min(first)[2]
    return widest


@dataclass
class Cavities:
    """The cavities of one map for one probe, depth threshold and separation radius."""

    probe: float
    depth: float
    separation: float | None
    space_group: str
    table: list = field(repr=False)
    windows: list = field(repr=False)
    labels: np.ndarray = field(repr=False)
    symmetry_conflicts: int = 0
    close_calls: list = field(default_factory=list, repr=False)
    """Decisions within the policy's close-call margin of their threshold: ("depth", value) or ("guest", distance)."""
    seconds: float = 0.0

    @property
    def spheres(self):
        """One sphere per cavity, at its widest point: (label, cartesian centre, radius)."""
        return [(row["label"], row["widest_cartesian_A"], row["widest_clearance_A"]) for row in self.table]


def cavities(map_, probe, depth=None, separation=None, spacing=0.3):
    """Cut the map: spaces where a guest centre has at least `probe` clearance, separated where the window out of a
    space lies below the space's widest point by at least the fraction `depth` of how far that point rises above
    the probe (the policy's fraction when None), joined across windows of at
    least `separation` (off when None), and joined where two widest points are nearer than two probe radii. Grid
    labels are on the stored cell at `spacing`, -1 where no guest centre fits.

    The whole map is merged before the probe cuts it, so a bulge whose neck is a hair narrower than the probe (it
    stands less than the policy's noise depth above the neck) stays with its space instead of becoming a cavity of
    its own. Only passages a guest centre can cross, and that would join the spaces on either side, count towards
    channels: a window too deep to join a space to its own copy in the next cell leaves it a pocket, as it is in a
    supercell, where the copy is a cavity of its own."""
    start = time.perf_counter()
    active = map_.node_height >= probe
    nodes = np.flatnonzero(active)
    reach = active[map_.edge_a] & active[map_.edge_b] & (map_.edge_window >= probe)
    edges = (map_.edge_a, map_.edge_b, map_.edge_offset, map_.edge_window)
    depth = map_.policy.depth_fraction if depth is None else depth
    depths = []
    separation_A = np.inf if separation is None else separation
    shared = {}
    spaces, _ = merge_widest_first(map_, edges, depth, separation_A, probe, map_.policy.noise_depth_A, depths, shared)
    root, distances = join_within_a_guest(map_, spaces, nodes, reach, probe)
    root, shared = share_out(root, spaces, shared, active, map_.node_height)
    nodes = nodes[~np.isin(root[nodes], list(shared))]
    margin = map_.policy.close_call_A
    close_calls = sorted({("depth", round(float(d), 3)) for d in depths if abs(d - depth) < map_.policy.close_call_fraction}
                         | {("guest", round(float(d), 3)) for d in distances if abs(d - 2 * probe) < margin})
    space_top = np.full(len(map_.node_height), -np.inf)
    np.maximum.at(space_top, spaces, map_.node_height)
    joining = (spaces[map_.edge_a] != spaces[map_.edge_b]) | (map_.edge_window >= separation_A) | (
        space_top[spaces[map_.edge_a]] - map_.edge_window < depth * (space_top[spaces[map_.edge_a]] - probe))
    crossable = reach & joining & (root[map_.edge_a] == root[map_.edge_b])
    passage, passage_rank = merge_widest_first(map_, tuple(x[crossable] for x in edges), np.inf, -np.inf)
    rank = Counter()
    for node in nodes:
        rank[int(root[node])] = max(rank[int(root[node])], passage_rank[int(passage[node])])

    widest = widest_nodes(map_, root, nodes)
    roots = sorted(widest, key=lambda r: tuple(np.round(map_.node_frac[widest[r]] % 1, 3) % 1))
    index = {r: i for i, r in enumerate(roots)}
    cavity = np.array([index.get(r, -1) for r in root.tolist()], int)

    component, orbit, conflicts = symmetry_classes(map_, cavity, nodes, len(roots))
    tops = np.array([map_.node_height[widest[r]] for r in roots], float)
    classes = sorted(set(component.tolist()), key=lambda k: (-round(float(tops[component == k].max()), 3), k))
    letter = {k: family_name(i) for i, k in enumerate(classes)}
    families = [letter[k] for k in component]
    keys = standard_keys(map_, [map_.node_frac[widest[r]] % 1 for r in roots])
    ids = {}
    for family in sorted(set(families)):
        members = sorted({orbit[c] for c in range(len(roots)) if families[c] == family},
                         key=lambda q: min(keys[c] for c in np.flatnonzero(orbit == q)))
        for number, q in enumerate(members, 1):
            ids[q] = f"{family}{number}"
    order = sorted(range(len(roots)), key=lambda c: (families[c], keys[c]))
    multiplicity, seen, names = Counter(families), Counter(), [""] * len(roots)
    for c in order:
        seen[families[c]] += 1
        names[c] = f"{families[c]}{seen[families[c]]}"
    height, owner = map_.grid(spacing, probe)
    shape = np.array(height.shape)
    free = (height >= probe) & (owner >= 0)
    labels = np.full(height.shape, -1, np.int32)
    labels[free] = cavity[owner[free]]
    for bulge, sides in shared.items():
        rows = np.argwhere(free & np.isin(owner, np.flatnonzero(root == bulge)))
        if not len(rows):
            continue
        tree, copy = map_.node_images(np.array([widest[s] for s in sides]))
        place = {widest[s]: index[s] for s in sides}
        labels[tuple(rows.T)] = [place[k] for k in copy[tree.query(map_.place(shape, rows))[1]].tolist()]
    fits = np.bincount(labels[labels >= 0], minlength=len(roots))
    for c, r in enumerate(roots):
        at = tuple(np.floor((map_.node_frac[widest[r]] % 1) * shape).astype(int) % shape)
        if labels[at] < 0:
            labels[at] = c
    labels = grown(labels, height >= max(0.3, 0.5 * probe))
    voxel = abs(np.linalg.det(map_.cell)) / labels.size
    volume = np.bincount(labels[labels >= 0], minlength=len(roots)) * voxel
    members = np.bincount(cavity[nodes], minlength=len(roots))

    table = []
    for c, r in enumerate(roots):
        top = widest[r]
        frac = map_.node_frac[top] % 1
        table.append({"label": names[c], "id": ids[orbit[c]], "class": families[c], "kind": "channel" if rank[r] else "pocket",
                      "periodic_dimensions": rank[r], "volume_A3": float(volume[c]),
                      "centre_volume_A3": float(fits[c] * voxel),
                      "widest_clearance_A": float(map_.node_height[top]), "widest_fractional": frac.round(4).tolist(),
                      "widest_cartesian_A": (frac @ map_.cell).round(4).tolist(),
                      "multiplicity": multiplicity[families[c]], "nodes": int(members[c])})

    boundary = np.flatnonzero(reach & (cavity[map_.edge_a] != cavity[map_.edge_b]))
    windows = {}
    for e in boundary[np.argsort(-map_.edge_window[boundary], kind="stable")]:
        pair = tuple(sorted((names[cavity[map_.edge_a[e]]], names[cavity[map_.edge_b[e]]])))
        windows.setdefault(pair, {"cavities": list(pair), "clearance_A": float(map_.edge_window[e]),
                                  "fractional": (map_.edge_point[e] % 1).round(4).tolist()})
    for sides in shared.values():
        for one, other in itertools.combinations(sides, 2):
            edge = min(sides[one], sides[other], key=lambda e: map_.edge_window[e])
            pair = tuple(sorted((names[index[one]], names[index[other]])))
            windows.setdefault(pair, {"cavities": list(pair), "clearance_A": float(map_.edge_window[edge]),
                                      "fractional": (map_.edge_point[edge] % 1).round(4).tolist()})
    return Cavities(probe, depth, separation, map_.symmetry()[2], table, list(windows.values()), labels,
                    conflicts, close_calls, time.perf_counter() - start)


def filled_volumes(map_, found):
    """What the probe fills in each cavity, in cubic angstroms: every point inside some empty sphere at least as wide
    as the probe whose centre the cavity holds. This is the volume a measured pore volume and PLATON's void volume
    mean; `centre_volume_A3` counts only where the probe's centre can be. Measured on the grid `found` was cut on."""
    shape = np.array(found.labels.shape)
    height = next(kept[1] for kept in map_._grids.values() if kept[1].shape == found.labels.shape)
    step = np.linalg.norm(map_.cell / shape[:, None], axis=1).max()
    fits = (found.labels >= 0) & (height >= found.probe)
    owner = np.where(fits, found.labels, -1)
    # Every centre deeper than two steps is surrounded by others, so the rim alone reaches outside.
    rim = np.argwhere(fits & (height < found.probe + 2 * step))
    waiting = np.argwhere(~fits & (height > 0) & (height < found.probe))
    reach = (found.probe + 2 * step) * np.linalg.norm(np.linalg.inv(map_.cell), axis=0)
    spheres, radii, cavity = [], [], []
    frac = (rim + 0.5) / shape
    for shift in SHIFTS:
        near = np.all((frac + shift >= -reach) & (frac + shift <= 1 + reach), axis=1)
        spheres.append((frac[near] + shift) @ map_.cell)
        radii.append(height[tuple(rim[near].T)])
        cavity.append(found.labels[tuple(rim[near].T)])
    spheres, radii, cavity = np.concatenate(spheres), np.concatenate(radii), np.concatenate(cavity)
    bounds = np.linspace(found.probe, found.probe + 2 * step, 9)
    for low, high in zip(bounds[-2::-1], bounds[:0:-1]):
        chosen = np.flatnonzero((radii >= low) & (radii < high))
        if not len(chosen) or not len(waiting):
            continue
        distance, index = cKDTree(spheres[chosen]).query(map_.place(shape, waiting), distance_upper_bound=low, workers=map_.workers)
        inside = np.isfinite(distance)
        owner[tuple(waiting[inside].T)] = cavity[chosen[index[inside]]]
        waiting = waiting[~inside]
    counts = np.bincount(owner[owner >= 0], minlength=len(found.table))
    return counts * abs(np.linalg.det(map_.cell)) / owner.size
