//! Bound the closest-vector search by a Cartesian sphere, valid for unreduced cells.
use cavitas_geometry::lattice::row_times;
pub fn squared(diff: [f64; 3], matrix: &[[f64; 3]; 3], inverse: &[[f64; 3]; 3], periodic: [bool; 3]) -> f64 {
    let fractional = row_times(diff, inverse);
    let rounded: [f64; 3] = [0, 1, 2].map(|d| if periodic[d] { fractional[d].round_ties_even() } else { 0. });
    let shift = row_times(rounded, matrix);
    let mut best = (0..3).map(|d| (diff[d] - shift[d]).powi(2)).sum::<f64>();
    let radius = best.sqrt();
    // Any better vector has each fractional component within radius*|inverse column|.
    // Include one boundary integer on either side to avoid excluding an exact tie by rounding.
    let ranges: [(i64, i64); 3] = [0, 1, 2].map(|d| {
        if !periodic[d] {
            return (0, 0);
        }
        let reach = radius * (0..3).map(|r| inverse[r][d].powi(2)).sum::<f64>().sqrt();
        ((fractional[d] - reach).floor() as i64, (fractional[d] + reach).ceil() as i64)
    });
    for a in ranges[0].0..=ranges[0].1 {
        for b in ranges[1].0..=ranges[1].1 {
            for c in ranges[2].0..=ranges[2].1 {
                let shift = row_times([a as f64, b as f64, c as f64], matrix);
                best = best.min((0..3).map(|d| (diff[d] - shift[d]).powi(2)).sum::<f64>());
            }
        }
    }
    best
}
#[cfg(test)]
mod tests {
    #[test]
    fn nearest_image_can_lie_beyond_the_rounded_fractional_neighbours() {
        let matrix = [[1., 0., 0.], [10., 1., 0.], [0., 0., 10.]];
        let inverse = cavitas_geometry::lattice::inverse(&matrix);
        let found = super::squared([5.39, 0.49, 0.], &matrix, &inverse, [true; 3]);
        assert!((found - (0.39f64.powi(2) + 0.49f64.powi(2))).abs() < 1e-12);
        let direct = super::squared([5.39, 0.49, 0.], &matrix, &inverse, [false; 3]);
        assert!((direct - (5.39f64.powi(2) + 0.49f64.powi(2))).abs() < 1e-12);
    }
}
