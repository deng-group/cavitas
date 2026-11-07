//! Frame-local cell lists and f64 walker ascent. No periodic approximation: callers supply Map's exact copies.
use std::collections::HashMap;

#[derive(Clone, Copy, Debug)]
pub struct Hit {
    pub distance: f64,
    pub index: usize,
}

pub struct Frame {
    pub positions: Vec<[f64; 3]>,
    pub radii: Vec<f64>,
    max_radius: f64,
    bins: HashMap<[i32; 3], Vec<usize>>,
    lower: [i32; 3],
    upper: [i32; 3],
    dense: Vec<Vec<usize>>,
    shape: [usize; 3],
}
const WIDTH: f64 = 3.0;
fn bin(p: [f64; 3]) -> [i32; 3] {
    p.map(|x| {
        let b = (x / WIDTH).floor() as i32;
        // Division can round a point just below a cell face onto that face. Recheck the
        // represented coordinate, so the geometric bounds used to prune bins stay conservative.
        if x < f64::from(b) * WIDTH {
            b.saturating_sub(1)
        } else if x >= (f64::from(b) + 1.0) * WIDTH {
            b.saturating_add(1)
        } else {
            b
        }
    })
}
fn distance(a: [f64; 3], b: [f64; 3]) -> f64 {
    let d: [f64; 3] = std::array::from_fn(|k| a[k] - b[k]);
    d[0] * d[0] + d[1] * d[1] + d[2] * d[2]
}
// A few ULPs separate strict Rust sums from scipy builds that contract multiply/add.
// Order is meaningful to NumPy's surface partition, including at k's boundary. Such rows
// must be resolved by the exact scipy tree, not by an arbitrary native tie order.
fn ambiguous(a: f64, b: f64) -> bool {
    (a - b).abs() <= 8.0 * f64::EPSILON * a.abs().max(b.abs())
}

impl Frame {
    pub fn indexed(&self) -> bool {
        !self.dense.is_empty()
    }
    pub fn new(positions: Vec<[f64; 3]>, radii: Vec<f64>) -> Self {
        let mut bins: HashMap<_, Vec<_>> = HashMap::new();
        let mut lower = [i32::MAX; 3];
        let mut upper = [i32::MIN; 3];
        for (i, &p) in positions.iter().enumerate() {
            let b = bin(p);
            for k in 0..3 {
                lower[k] = lower[k].min(b[k]);
                upper[k] = upper[k].max(b[k]);
            }
            bins.entry(b).or_default().push(i);
        }
        let max_radius = radii.iter().copied().fold(f64::NEG_INFINITY, f64::max);
        let shape =
            std::array::from_fn(|k| (i64::from(upper[k]) - i64::from(lower[k]) + 1) as usize);
        let size = shape
            .iter()
            .try_fold(1usize, |a, &b| a.checked_mul(b))
            .unwrap_or(usize::MAX);
        let mut dense = Vec::new();
        if size <= positions.len() * 8
            && size <= 2_000_000
            && lower
                .iter()
                .chain(&upper)
                .all(|&v| (-1_000_000_000..=1_000_000_000).contains(&v))
        {
            dense = vec![Vec::new(); size];
            for (&b, atoms) in &bins {
                let at = ((b[0] - lower[0]) as usize * shape[1] + (b[1] - lower[1]) as usize)
                    * shape[2]
                    + (b[2] - lower[2]) as usize;
                dense[at] = atoms.clone();
            }
            bins.clear();
        }
        Self {
            positions,
            radii,
            max_radius,
            bins,
            lower,
            upper,
            dense,
            shape,
        }
    }
    /// Sorted Euclidean k-nearest atoms. The extra neighbour certifies ties at the cutoff too.
    /// A query outside the copied box uses a scan: no enormous empty-cell traversal.
    pub fn nearest(&self, p: [f64; 3], k: usize, scratch: &mut Vec<Hit>) -> bool {
        scratch.clear();
        let b = bin(p);
        if self.dense.is_empty() || (0..3).any(|d| b[d] < self.lower[d] || b[d] > self.upper[d]) {
            for (index, &q) in self.positions.iter().enumerate() {
                scratch.push(Hit {
                    distance: distance(p, q),
                    index,
                });
            }
        } else {
            let mut reach = 0;
            let mut bound = f64::INFINITY;
            loop {
                for x in b[0] - reach..=b[0] + reach {
                    for y in b[1] - reach..=b[1] + reach {
                        for z in b[2] - reach..=b[2] + reach {
                            if reach > 0
                                && (x - b[0]).abs() < reach
                                && (y - b[1]).abs() < reach
                                && (z - b[2]).abs() < reach
                            {
                                continue;
                            }
                            let cell = [x, y, z];
                            if (0..3).any(|d| cell[d] < self.lower[d] || cell[d] > self.upper[d]) {
                                continue;
                            }
                            let delta: [f64; 3] = std::array::from_fn(|d| {
                                (f64::from(cell[d]) * WIDTH - p[d])
                                    .max(p[d] - f64::from(cell[d] + 1) * WIDTH)
                                    .max(0.0)
                            });
                            if delta[0] * delta[0] + delta[1] * delta[1] + delta[2] * delta[2]
                                > bound * (1.0 + 1e-14)
                            {
                                continue;
                            }
                            let atoms = if self.dense.is_empty() {
                                self.bins.get(&cell).map(Vec::as_slice).unwrap_or(&[])
                            } else {
                                let at = ((x - self.lower[0]) as usize * self.shape[1]
                                    + (y - self.lower[1]) as usize)
                                    * self.shape[2]
                                    + (z - self.lower[2]) as usize;
                                self.dense[at].as_slice()
                            };
                            for &index in atoms {
                                let distance = distance(p, self.positions[index]);
                                if distance <= bound {
                                    scratch.push(Hit { distance, index });
                                }
                            }
                        }
                    }
                }
                if scratch.len() > k {
                    scratch.select_nth_unstable_by(k, |a, b| a.distance.total_cmp(&b.distance));
                    bound = scratch[k].distance;
                    let boundary = (0..3)
                        .map(|d| {
                            (p[d] - f64::from(b[d] - reach) * WIDTH)
                                .min(f64::from(b[d] + reach + 1) * WIDTH - p[d])
                        })
                        .fold(f64::INFINITY, f64::min);
                    // Strict with a rounding guard: never discard an equidistant atom in a neighbouring bin.
                    if scratch[k].distance < boundary * boundary * (1.0 - 1e-14) {
                        break;
                    }
                }
                if (0..3).all(|d| b[d] - reach <= self.lower[d] && b[d] + reach >= self.upper[d]) {
                    break;
                }
                reach += 1;
            }
        }
        let n = (k + 1).min(scratch.len());
        if scratch.len() > n {
            scratch.select_nth_unstable_by(n - 1, |a, b| a.distance.total_cmp(&b.distance));
        }
        scratch.truncate(n);
        scratch.sort_unstable_by(|a, b| a.distance.total_cmp(&b.distance));
        let tied = scratch
            .windows(2)
            .any(|v| ambiguous(v[0].distance, v[1].distance));
        scratch.truncate(k);
        for hit in scratch {
            hit.distance = hit.distance.sqrt();
        }
        tied
    }
    pub fn clearance(&self, p: [f64; 3], scratch: &mut Vec<Hit>) -> (f64, bool) {
        // Grids have many certified six-only answers; keep the cheap first pass here.
        let mut tied = self.nearest(p, 6, scratch);
        let mut height = scratch
            .iter()
            .map(|h| h.distance - self.radii[h.index])
            .fold(f64::INFINITY, f64::min);
        if scratch[5].distance - self.max_radius < height {
            tied |= self.nearest(p, 24, scratch);
            height = scratch
                .iter()
                .map(|h| h.distance - self.radii[h.index])
                .fold(f64::INFINITY, f64::min);
        }
        (height, tied)
    }
    fn clearance_from_nearest(&self, hits: &[Hit], tied: bool) -> (f64, bool) {
        let six = hits[..6]
            .iter()
            .map(|h| h.distance - self.radii[h.index])
            .fold(f64::INFINITY, f64::min);
        if hits[5].distance - self.max_radius < six {
            (
                hits.iter()
                    .map(|h| h.distance - self.radii[h.index])
                    .fold(f64::INFINITY, f64::min),
                tied,
            )
        } else {
            (
                six,
                hits[..7]
                    .windows(2)
                    .any(|v| ambiguous(v[0].distance, v[1].distance)),
            )
        }
    }
    pub fn ascend(
        &self,
        p: [f64; 3],
        step: f64,
        smallest: f64,
        flat: f64,
        rounds: usize,
    ) -> ([f64; 3], bool) {
        self.ascend_seeded(p, step, smallest, flat, rounds, None)
    }
    pub fn ascend_seeded(
        &self,
        mut p: [f64; 3],
        step: f64,
        smallest: f64,
        flat: f64,
        rounds: usize,
        mut seed: Option<([f64; 6], [usize; 6])>,
    ) -> ([f64; 3], bool) {
        let mut query = WalkerQuery::new();
        let mut rate_step = step;
        let mut cache = None;
        for _ in 0..rounds {
            let (surface, here, vectors) = match cache {
                Some(v) => v,
                None => {
                    let (surface, index) = if let Some(seed) = seed.take() {
                        seed
                    } else {
                        let (surface, index, tied) = query.surfaces(self, p);
                        if tied {
                            return (p, true);
                        }
                        (surface, index)
                    };
                    let here = surface.into_iter().fold(f64::INFINITY, f64::min);
                    let vectors: [[f64; 3]; 6] = std::array::from_fn(|j| {
                        let away: [f64; 3] =
                            std::array::from_fn(|k| p[k] - self.positions[index[j]][k]);
                        let size = (away[0] * away[0] + away[1] * away[1] + away[2] * away[2])
                            .sqrt()
                            .max(1e-12);
                        away.map(|x| x / size)
                    });
                    cache = Some((surface, here, vectors));
                    (surface, here, vectors)
                }
            };
            let member = surface.map(|x| x <= here + rate_step);
            let rise = crate::cavity::shortest(&vectors, &member);
            let rate = (rise[0] * rise[0] + rise[1] * rise[1] + rise[2] * rise[2]).sqrt();
            let trial = std::array::from_fn(|k| p[k] + rate_step * (rise[k] / rate.max(1e-12)));
            let accepted = if trial != p {
                let (height, tied) = query.clearance(self, trial);
                if tied {
                    return (p, true);
                }
                height > here + 1e-7
            } else {
                false
            };
            if accepted {
                p = trial;
                cache = None;
                rate_step = (rate_step * 1.5).min(4.0 * step);
            } else {
                rate_step /= 2.0;
            }
            if (rate_step < smallest && rate < flat) || rate_step < smallest / 100.0 {
                break;
            }
        }
        (p, false)
    }
}

/// A Verlet-style candidate cache, certified by the triangle inequality on every query.
/// If the kth distance is smaller than the old outer radius minus motion, no excluded atom
/// can enter the k nearest. Otherwise rebuild; this never changes a neighbour or an ascent step.
pub(crate) struct WalkerQuery {
    candidates: Vec<usize>,
    origin: [f64; 3],
    radius: f64,
    hits: Vec<Hit>,
}
impl WalkerQuery {
    pub(crate) fn new() -> Self {
        Self {
            candidates: Vec::new(),
            origin: [0.; 3],
            radius: 0.,
            hits: Vec::with_capacity(512),
        }
    }
    fn nearest(&mut self, frame: &Frame, p: [f64; 3], k: usize) -> bool {
        if frame.positions.len() <= 25 {
            return frame.nearest(p, k, &mut self.hits);
        }
        self.hits.clear();
        let safe = self.radius - distance(p, self.origin).sqrt();
        if safe > 0.0 && self.candidates.len() > k {
            self.hits.extend(self.candidates.iter().map(|&index| Hit {
                distance: distance(p, frame.positions[index]),
                index,
            }));
            self.hits
                .select_nth_unstable_by(k, |a, b| a.distance.total_cmp(&b.distance));
            if self.hits[k].distance < safe * safe * (1.0 - 1e-13) {
                self.hits.truncate(k + 1);
                self.hits
                    .sort_unstable_by(|a, b| a.distance.total_cmp(&b.distance));
                let tied = self
                    .hits
                    .windows(2)
                    .any(|v| ambiguous(v[0].distance, v[1].distance));
                self.hits.truncate(k);
                for hit in &mut self.hits {
                    hit.distance = hit.distance.sqrt();
                }
                return tied;
            }
        }
        let count = 64.min(frame.positions.len() - 1);
        frame.nearest(p, count, &mut self.hits);
        self.origin = p;
        self.radius = self.hits.last().unwrap().distance;
        self.candidates.clear();
        self.candidates.extend(self.hits.iter().map(|h| h.index));
        // sqrt can collapse distinct squared distances. Requesting the oracle for that extra tie is safe.
        let tied = self.hits[..(k + 1).min(count)]
            .windows(2)
            .any(|v| ambiguous(v[0].distance, v[1].distance));
        self.hits.truncate(k);
        tied
    }
    pub(crate) fn clearance(&mut self, frame: &Frame, p: [f64; 3]) -> (f64, bool) {
        // Cached walker/line queries usually need 24 neighbours. Select them once from the
        // certified candidate list, retaining the exact six-versus-24 decision below.
        let tied = self.nearest(frame, p, 24);
        frame.clearance_from_nearest(&self.hits, tied)
    }
    fn surfaces(&mut self, frame: &Frame, p: [f64; 3]) -> ([f64; 6], [usize; 6], bool) {
        let tied = self.nearest(frame, p, 24);
        let values: [f64; 24] =
            std::array::from_fn(|j| self.hits[j].distance - frame.radii[self.hits[j].index]);
        let (order, partition_ok) = partition6(&values);
        (
            std::array::from_fn(|j| values[order[j]]),
            std::array::from_fn(|j| self.hits[order[j]].index),
            tied || !partition_ok,
        )
    }
}

/// NumPy's scalar median-of-three introselect, specialized to 24 values and kth=5.
/// Adapted from numpy/_core/src/npysort/selection.cpp (NumPy BSD license: ../NUMPY-LICENSE.txt).
/// https://github.com/numpy/numpy/blob/v2.4.0/numpy/_core/src/npysort/selection.cpp
/// Exhausting its pivot budget requests the Python oracle instead of choosing another order.
/// NumPy's ordering is an implementation detail; Python probes compatibility before enabling ascent.
pub fn partition6(values: &[f64; 24]) -> ([usize; 24], bool) {
    let mut ix = std::array::from_fn(|i| i);
    let (mut lo, mut hi) = (0usize, 23usize);
    let mut budget = 8i32;
    while lo + 1 < hi {
        if budget <= 0 && hi - lo - 1 >= 5 {
            return (ix, false);
        }
        budget -= 1;
        let mid = lo + (hi - lo) / 2;
        if values[ix[hi]] < values[ix[mid]] {
            ix.swap(hi, mid);
        }
        if values[ix[hi]] < values[ix[lo]] {
            ix.swap(hi, lo);
        }
        if values[ix[lo]] < values[ix[mid]] {
            ix.swap(lo, mid);
        }
        ix.swap(mid, lo + 1);
        let pivot = values[ix[lo]];
        let (mut ll, mut hh) = (lo + 1, hi);
        loop {
            ll += 1;
            while values[ix[ll]] < pivot {
                ll += 1;
            }
            hh -= 1;
            while pivot < values[ix[hh]] {
                hh -= 1;
            }
            if hh < ll {
                break;
            }
            ix.swap(ll, hh);
        }
        ix.swap(lo, hh);
        if hh >= 5 {
            hi = hh - 1;
        }
        if hh <= 5 {
            lo = ll;
        }
    }
    if hi == lo + 1 && values[ix[hi]] < values[ix[lo]] {
        ix.swap(hi, lo);
    }
    (ix, true)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bins_contain_coordinates_on_both_sides_of_faces() {
        for k in [-10000, -19, -1, 1, 19, 10000] {
            let x = f64::from(k) * WIDTH;
            for p in [
                f64::from_bits(x.to_bits() - 1),
                x,
                f64::from_bits(x.to_bits() + 1),
            ] {
                let b = bin([p; 3])[0];
                assert!(p >= f64::from(b) * WIDTH && p < f64::from(b + 1) * WIDTH);
            }
        }
    }

    #[test]
    fn moving_candidate_cache_matches_fresh_queries() {
        let positions: Vec<_> = (0..1000)
            .map(|i| {
                [
                    ((i * 73) % 101) as f64 / 7.,
                    ((i * 113) % 131) as f64 / 9.,
                    ((i * 37) % 157) as f64 / 11.,
                ]
            })
            .collect();
        let frame = Frame::new(positions, vec![1.7; 1000]);
        let mut query = WalkerQuery::new();
        let mut expected = Vec::new();
        for i in 0..500 {
            let p = [-5. + i as f64 * 0.067, 7. + (i as f64 * 0.12).sin(), 9.];
            for k in [6, 24] {
                let tied = query.nearest(&frame, p, k);
                let old_tied = frame.nearest(p, k, &mut expected);
                assert_eq!(
                    query.hits.iter().map(|h| h.distance).collect::<Vec<_>>(),
                    expected.iter().map(|h| h.distance).collect::<Vec<_>>()
                );
                if !tied && !old_tied {
                    assert_eq!(
                        query.hits.iter().map(|h| h.index).collect::<Vec<_>>(),
                        expected.iter().map(|h| h.index).collect::<Vec<_>>()
                    );
                }
            }
        }
    }

    #[test]
    fn cell_list_matches_exhaustive_including_outside_and_ties() {
        let positions: Vec<_> = (0..1000)
            .map(|i| {
                [
                    ((i * 73) % 101) as f64 / 7.,
                    ((i * 113) % 131) as f64 / 9.,
                    ((i * 37) % 157) as f64 / 11.,
                ]
            })
            .collect();
        let frame = Frame::new(positions, vec![1.7; 1000]);
        for p in [[1., 2., 3.], [0., 0., 0.], [-90., 2., 3.], [14., 14., 14.]] {
            for k in [6, 24] {
                let mut hits = Vec::new();
                frame.nearest(p, k, &mut hits);
                let mut expected: Vec<_> = frame
                    .positions
                    .iter()
                    .map(|&q| distance(p, q).sqrt())
                    .collect();
                expected.sort_by(f64::total_cmp);
                assert_eq!(
                    hits.iter().map(|h| h.distance).collect::<Vec<_>>(),
                    expected[..k]
                );
            }
        }
    }
}
