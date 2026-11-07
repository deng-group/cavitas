//! Kernel CVC4/CVS2/CVG1/CVW2/CVB1 resources; placement is shared with every transport.
use super::{
    stream::Stream,
    wire::{f32s, gzip, header, quantize},
};
use cavitas_core::{Error, Result};
use cavitas_geometry::lattice::inverse;
impl Stream {
    fn extents(&self, block: usize, tiles: &[usize], round: bool) -> Result<(Vec<[f64; 3]>, Vec<[f64; 3]>)> {
        let mut low = vec![[f64::INFINITY; 3]; tiles.len()];
        let mut high = vec![[f64::NEG_INFINITY; 3]; tiles.len()];
        let mut rank = vec![usize::MAX; self.layout.tiles];
        for (at, &t) in tiles.iter().enumerate() {
            rank[t] = at;
        }
        for f in block * 64..self.source.frames().min((block + 1) * 64) {
            let p = self.placed(f)?;
            for i in 0..self.source.sites() {
                let t = rank[self.layout.tile_of[i]];
                if t == usize::MAX {
                    continue;
                }
                for d in 0..3 {
                    low[t][d] = low[t][d].min(p[3 * i + d]);
                    high[t][d] = high[t][d].max(p[3 * i + d]);
                }
            }
        }
        if round {
            for p in low.iter_mut().chain(&mut high) {
                for v in p {
                    *v = (*v as f32) as f64;
                }
            }
        }
        Ok((low, high))
    }
    pub fn piece(&self, kind: &str, a: usize, b: usize) -> Result<Vec<u8>> {
        match kind {
            "chunk" | "frame" => self.chunk(kind, a, b),
            "shifts" => self.shifts(a, b),
            "gaps" => self.gaps(a),
            "whole" | "whole-cvw2" => self.whole(a),
            "boxes" | "boxes-cvb1" => self.boxes(a),
            _ => Err(Error::Refused(format!(
                "unknown resource {kind}; request chunk, frame, shifts, gaps, whole or boxes"
            ))),
        }
    }
    fn chunk(&self, kind: &str, index: usize, group: usize) -> Result<Vec<u8>> {
        let sites = self
            .layout
            .groups
            .get(group)
            .ok_or_else(|| Error::Refused(format!("group {group} outside this run; use its matching document")))?;
        let first = if kind == "chunk" { index * self.layout.chunk } else { index };
        let count = if kind == "chunk" { self.layout.chunk.min(self.source.frames().saturating_sub(first)) } else { 1 };
        if first >= self.source.frames() || count == 0 {
            return Err(Error::Refused(format!(
                "frame {first} outside {} frames; seek within the run",
                self.source.frames()
            )));
        }
        let tiles = self.layout.tiles_in(group);
        let mut rank = vec![0; self.layout.tiles];
        for (at, &t) in tiles.iter().enumerate() {
            rank[t] = at;
        }
        let (mut low, mut high) = if kind == "chunk" {
            self.extents(first / 64, &tiles, true)?
        } else {
            (vec![[f64::INFINITY; 3]; tiles.len()], vec![[f64::NEG_INFINITY; 3]; tiles.len()])
        };
        let mut positions = Vec::with_capacity(count * sites.len() * 3);
        for f in first..first + count {
            let p = self.placed(f)?;
            for &i in sites {
                if kind == "frame" {
                    let t = rank[self.layout.tile_of[i]];
                    for d in 0..3 {
                        low[t][d] = low[t][d].min(p[3 * i + d]);
                        high[t][d] = high[t][d].max(p[3 * i + d]);
                    }
                }
                positions.extend_from_slice(&p[3 * i..3 * i + 3]);
            }
        }
        if kind == "frame" {
            for p in low.iter_mut().chain(&mut high) {
                for v in p {
                    *v = (*v as f32) as f64;
                }
            }
        }
        let mut bytes = header(b"CVC4", &[index, group, count, sites.len(), tiles.len()]);
        for &t in &tiles {
            bytes.extend((t as u32).to_le_bytes());
        }
        for t in 0..tiles.len() {
            f32s(&mut bytes, low[t].into_iter().chain(high[t]));
        }
        let mut previous = vec![0u16; 3 * sites.len()];
        let mut deltas = Vec::with_capacity(positions.len());
        for frame in positions.chunks_exact(3 * sites.len()) {
            let mut lo = vec![[u16::MAX; 3]; tiles.len()];
            let mut hi = vec![[0u16; 3]; tiles.len()];
            for (at, &i) in sites.iter().enumerate() {
                let t = rank[self.layout.tile_of[i]];
                for d in 0..3 {
                    let q = quantize(frame[3 * at + d], low[t][d], high[t][d]);
                    lo[t][d] = lo[t][d].min(q);
                    hi[t][d] = hi[t][d].max(q);
                    deltas.push(q.wrapping_sub(previous[3 * at + d]));
                    previous[3 * at + d] = q;
                }
            }
            for t in 0..tiles.len() {
                for q in lo[t].into_iter().chain(hi[t]) {
                    bytes.extend(q.to_le_bytes());
                }
            }
        }
        bytes.extend(deltas.iter().map(|v| *v as u8));
        bytes.extend(deltas.iter().map(|v| (v >> 8) as u8));
        gzip(&bytes, 1, true)
    }
    fn shifts(&self, level: usize, block: usize) -> Result<Vec<u8>> {
        let stride = 1usize
            .checked_shl(level as u32)
            .ok_or_else(|| Error::Refused("pyramid level too large; use document levels".into()))?;
        let first = block * 64 * stride;
        let frames: Vec<_> = (first..self.source.frames().min(first + 64 * stride)).step_by(stride).collect();
        if frames.is_empty() {
            return Err(Error::Refused("pyramid block outside run; use document frame count".into()));
        }
        let mut bytes = header(b"CVS2", &[level, block, frames.len(), self.layout.tiles]);
        let mut counts = vec![0; self.layout.tiles];
        for &t in &self.layout.tile_of {
            counts[t] += 1;
        }
        for f in frames {
            let p = self.placed(f)?;
            let mut sums = vec![[0.0; 3]; self.layout.tiles];
            for i in 0..self.source.sites() {
                let t = self.layout.tile_of[i];
                for d in 0..3 {
                    sums[t][d] += p[3 * i + d] - self.reference[3 * i + d];
                }
            }
            for t in 0..self.layout.tiles {
                for v in sums[t] {
                    bytes.extend(((v / counts[t] as f64 * 64.0).round_ties_even() as i32).to_le_bytes());
                }
            }
        }
        gzip(&bytes, 3, false)
    }
    fn gaps(&self, block: usize) -> Result<Vec<u8>> {
        let first = block * 64;
        let end = self.source.frames().min(first + 64);
        if first >= end {
            return Err(Error::Refused("gaps block outside run; use document frame count".into()));
        }
        let mut host = vec![true; self.source.sites()];
        for unit in &self.units {
            for &i in unit {
                host[i] = false;
            }
        }
        let matrix = self.source.cell().lattice;
        let inv = inverse(&matrix);
        let mut before = self.raw(first.saturating_sub(1))?;
        let mut bytes = header(b"CVG1", &[block, end - first]);
        for f in first..end {
            let now = self.raw(f)?;
            let mut worst = 0.0f64;
            if f > 0 {
                for i in 0..host.len() {
                    if !host[i] {
                        continue;
                    }
                    let diff = [0, 1, 2].map(|d| now[3 * i + d] - before[3 * i + d]);
                    let best = crate::minimum_image::squared(diff, &matrix, &inv, self.source.cell().periodic);
                    worst = worst.max(best.sqrt());
                }
            }
            f32s(&mut bytes, std::iter::once(worst));
            before = now;
        }
        gzip(&bytes, 3, false)
    }
    fn meta(&self, block: usize) -> Result<Vec<[f32; 8]>> {
        let tiles: Vec<_> = (0..self.layout.tiles).collect();
        let (low, high) = self.extents(block, &tiles, false)?;
        Ok(low
            .iter()
            .zip(high)
            .map(|(l, h)| {
                [
                    l[0] as f32,
                    l[1] as f32,
                    l[2] as f32,
                    0.0,
                    (h[0] - l[0] as f32 as f64).max(0.0) as f32,
                    (h[1] - l[1] as f32 as f64).max(0.0) as f32,
                    (h[2] - l[2] as f32 as f64).max(0.0) as f32,
                    0.0,
                ]
            })
            .collect())
    }
    fn boxes(&self, block: usize) -> Result<Vec<u8>> {
        let mut b = header(b"CVB1", &[block, self.layout.tiles, 0]);
        for p in self.meta(block)? {
            for v in p {
                b.extend(v.to_le_bytes());
            }
        }
        Ok(b)
    }
    fn whole(&self, frame: usize) -> Result<Vec<u8>> {
        let block = frame / 64;
        let meta = self.meta(block)?;
        let p = self.placed(frame)?;
        let mut b = header(b"CVW2", &[frame, self.source.sites(), block]);
        for &i in self.layout.groups.iter().flatten() {
            let t = self.layout.tile_of[i];
            for d in 0..3 {
                let low = meta[t][d] as f64;
                let span = meta[t][4 + d] as f64;
                let q = if span > 0.0 {
                    ((p[3 * i + d] - low) * 65535.0 / span + 0.5).floor().clamp(0.0, 65535.0) as u16
                } else {
                    0
                };
                b.extend(q.to_le_bytes());
            }
        }
        Ok(b)
    }
}
