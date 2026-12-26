//! The first-seen 8 Å tiles and spatial groups used by FrameStream in streams.py.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
/// Sites from which a run's frames are also served whole and the page draws it as points (`cavitas/studio/stream_whole.py`).
pub const WHOLE_FROM_SITES: usize = 2_000_000;

#[derive(Clone)]
pub struct Layout {
    pub tile_of: Vec<usize>,
    pub groups: Vec<Vec<usize>>,
    pub group_of_tile: Vec<usize>,
    pub tiles: usize,
    pub chunk: usize,
}
impl Layout {
    pub fn new(reference: &[f64], units: &[Vec<usize>]) -> Self {
        let n = reference.len() / 3;
        let mut keys: Vec<i64> = reference
            .chunks_exact(3)
            .map(|p| {
                let x = (p[0] / 8.0).floor() as i64;
                let y = (p[1] / 8.0).floor() as i64;
                let z = (p[2] / 8.0).floor() as i64;
                2 * ((x + 512) * 1_048_576 + (y + 512) * 1024 + z + 512)
            })
            .collect();
        for (at, unit) in units.iter().enumerate() {
            for &i in unit {
                keys[i] = 2 * at as i64 + 1;
            }
        }
        let mut found = HashMap::new();
        let tile_of: Vec<_> = keys
            .into_iter()
            .map(|key| {
                let next = found.len();
                *found.entry(key).or_insert(next)
            })
            .collect();
        let tiles = found.len();
        let mut counts = vec![0; tiles];
        let mut centres = vec![[0.0; 3]; tiles];
        for i in 0..n {
            let t = tile_of[i];
            counts[t] += 1;
            for d in 0..3 {
                centres[t][d] += reference[3 * i + d];
            }
        }
        for t in 0..tiles {
            for d in 0..3 {
                centres[t][d] /= counts[t] as f64;
            }
        }
        let min: [f64; 3] = [0, 1, 2].map(|d| centres.iter().map(|p| p[d]).fold(f64::INFINITY, f64::min));
        let mut order: Vec<_> = (0..tiles).collect();
        order.sort_by_key(|&t| [0, 1, 2].map(|d| ((centres[t][d] - min[d]) / 32.0).floor() as i64));
        let mut group_of_tile = vec![0; tiles];
        let (mut group, mut filled) = (0, 0);
        for t in order {
            if filled > 0 && filled + counts[t] > 4096 {
                group += 1;
                filled = 0;
            }
            group_of_tile[t] = group;
            filled += counts[t];
        }
        let mut groups = vec![Vec::new(); group + 1];
        for i in 0..n {
            groups[group_of_tile[tile_of[i]]].push(i);
        }
        let halves = ((n as f64 * 64.0 * 6.0 / (64 * 1_048_576) as f64).max(1.0).log2().ceil() as usize).min(6);
        Self { tile_of, groups, group_of_tile, tiles, chunk: 64 >> halves }
    }
    pub fn document(&self, frames: usize, token: &str) -> Value {
        fn b64(values: impl Iterator<Item = usize>) -> String {
            STANDARD.encode(values.flat_map(|v| (v as i32).to_le_bytes()).collect::<Vec<_>>())
        }
        let mut total = 0;
        let starts: Vec<_> = std::iter::once(0)
            .chain(self.groups.iter().map(|g| {
                total += g.len();
                total
            }))
            .collect();
        json!({"token":token,"urls":[],"block":64,"chunk":self.chunk,"levels":((frames as f64/64.0).max(1.0).log2().ceil() as usize),"tiles":self.tiles,
            "tileOf":b64(self.tile_of.iter().copied()),"groupSites":b64(self.groups.iter().flatten().copied()),"groupStarts":b64(starts.into_iter()),
            "groupOfTile":b64(self.group_of_tile.iter().copied()),"shiftScale":64.0,"matchTolerance":1.5,"whole":self.tile_of.len()>=WHOLE_FROM_SITES})
    }
    pub fn tiles_in(&self, group: usize) -> Vec<usize> {
        self.groups[group].iter().map(|&i| (self.tile_of[i], ())).collect::<BTreeMap<_, _>>().into_keys().collect()
    }
}
