"""Exclusive wall-time stages and query counts, for the reproducible frame benchmark."""
import functools
import time
from collections import defaultdict
import numpy as np


def legacy():
    # Keep the existing Rust gradients/triangles, and disable only this change's APIs.
    from cavitas.cavity.engine import native, geometry
    native.frame_threads_available = lambda: False
    geometry.frame_engine = lambda kernel: None


class Metrics:
    def __init__(self):
        from cavitas.cavity.engine import map as maps, geometry
        self.seconds = defaultdict(float)
        self.counts = defaultdict(int)
        self.stack = []
        self.line_depth = 0
        for name, stage in [('weighted_delaunay', 'Delaunay'), ('tangent_spheres', 'tangent spheres'),
                            ('neighbour_triangles', 'triangles'), ('window_points', 'windows'), ('ascend', 'ascent')]:
            self.wrap(maps, name, stage)
        for name, stage in [('__init__', 'map other'), ('_widest_points', 'widest points'),
                            ('_overlapping_widest_points', 'overlap lines'), ('grid', 'grid other'),
                            ('containing_nodes', 'grid owners')]:
            self.wrap(maps.Map, name, stage)
        self.wrap(maps.Map, 'cavities', 'view/cavities')
        old_call = geometry.Clearance.__call__
        old_query = geometry.Clearance._oracle_query
        old_surfaces = geometry.Clearance.neighbour_surfaces
        old_gradient = geometry.Clearance.gradient
        old_lines = geometry.Clearance.lines

        def clearance(obj, points):
            stage = self.stack[-1][0] if self.stack else 'other'
            if np.asarray(points).size//3 <= geometry.QUERY_CHUNK:
                self.counts[stage+' clearance points'] += np.asarray(points).size//3
            if stage == 'grid other':
                return self.timed('grid clearance', old_call, obj, points)
            return old_call(obj, points)

        def lines(obj, points, counts):
            if self.line_depth == 0:
                self.counts['line samples'] += len(points)
                self.counts['sampled lines'] += len(counts)
            self.line_depth += 1
            try:
                return old_lines(obj, points, counts)
            finally:
                self.line_depth -= 1

        def query(obj, points, k):
            self.counts[f'nearest k={k} points'] += len(points)
            self.counts[f'nearest k={k} calls'] += 1
            start = time.perf_counter()
            try:
                return old_query(obj, points, k)
            finally:
                self.seconds['nearest query total'] += time.perf_counter()-start

        def surfaces(obj, points, **kwargs):
            self.counts['surface points'] += len(points)
            self.counts['ascent rounds (fresh batches)'] += 1
            return old_surfaces(obj, points, **kwargs)

        def gradient(obj, points, *args):
            self.counts['ascent round batches'] += 1
            self.counts['walker rounds'] += len(points)
            return old_gradient(obj, points, *args)

        geometry.Clearance.lines = lines
        geometry.Clearance.gradient = gradient
        geometry.Clearance.__call__ = clearance
        geometry.Clearance._oracle_query = query
        geometry.Clearance.neighbour_surfaces = surfaces

    def timed(self, stage, fn, *args, **kwargs):
        start = time.perf_counter()
        row = [stage, 0.]
        self.stack.append(row)
        if stage == 'ascent':
            self.counts['walkers'] += len(args[1])
        try:
            return fn(*args, **kwargs)
        finally:
            elapsed = time.perf_counter()-start
            self.seconds[stage] += elapsed-row[1]
            self.stack.pop()
            if self.stack:
                self.stack[-1][1] += elapsed

    def wrap(self, obj, name, stage):
        old = getattr(obj,name)
        @functools.wraps(old)
        def wrapped(*args, **kwargs):
            return self.timed(stage, old, *args, **kwargs)
        setattr(obj,name,wrapped)
