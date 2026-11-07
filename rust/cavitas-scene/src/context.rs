//! The one-reference-frame envelope used by the kernel's streamed documents.
use cavitas_geometry::lattice::{inverse, row_times};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
pub fn reference(positions: &[f64], matrix: &[[f64; 3]; 3], units: &[Vec<usize>]) -> Value {
    let inv = inverse(matrix);
    let mut low: Vec<[f64; 3]> = positions.chunks_exact(3).map(|r| r.try_into().unwrap()).collect();
    let mut high = low.clone();
    let mut flo: Vec<_> = low.iter().map(|&r| row_times(r, &inv)).collect();
    let mut fhi = flo.clone();
    for unit in units {
        let mut center = [0.; 3];
        for &i in unit {
            for d in 0..3 {
                center[d] += positions[3 * i + d];
            }
        }
        center = center.map(|v| v / unit.len() as f64);
        let radius = unit
            .iter()
            .map(|&i| (0..3).map(|d| (positions[3 * i + d] - center[d]).powi(2)).sum::<f64>().sqrt())
            .fold(0., f64::max);
        let fc = row_times(center, &inv);
        let reach: [f64; 3] = [0, 1, 2].map(|d| radius * (0..3).map(|r| inv[r][d] * inv[r][d]).sum::<f64>().sqrt());
        for &i in unit {
            for d in 0..3 {
                low[i][d] = low[i][d].min(center[d] - radius);
                high[i][d] = high[i][d].max(center[d] + radius);
                flo[i][d] = flo[i][d].min(fc[d] - reach[d]);
                fhi[i][d] = fhi[i][d].max(fc[d] + reach[d]);
            }
        }
    }
    let digest = Sha256::digest(positions.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<_>>());
    let id: String = digest[..10].iter().map(|v| format!("{v:02x}")).collect();
    json!({"id":id,"index":0,"tracks":(0..low.len()).collect::<Vec<_>>(),"units":units,"low":low,"high":high,"fractionalLow":flo,"fractionalHigh":fhi,"required":[]})
}

#[cfg(test)]
mod tests {
    #[test]
    fn finite_units_include_the_kernel_rotation_sweep() {
        let context = super::reference(
            &[1., 1., 1., 1.7, 1., 1., 4., 4., 4.],
            &[[12., 0., 0.], [0., 12., 0.], [0., 0., 12.]],
            &[vec![0, 1]],
        );
        for site in [0, 1] {
            assert!((context["low"][site][1].as_f64().unwrap() - 0.65).abs() < 1e-12);
            assert!((context["high"][site][1].as_f64().unwrap() - 1.35).abs() < 1e-12);
            assert!((context["fractionalHigh"][site][1].as_f64().unwrap() - 0.1125).abs() < 1e-12);
        }
        assert_eq!(context["low"][2], serde_json::json!([4., 4., 4.]));
        assert_eq!(context["high"][2], context["low"][2]);
    }
}
