//! The streamed reference is built from ArrayStructure twice by trajectory_frames/build_streamed.
//! Mirror those Cartesian/fractional round trips; the source coordinates themselves remain unmodified.
use crate::{build, Built};
use cavitas_core::{Error, Result};
use cavitas_geometry::lattice::row_times;
use cavitas_io::Structure;

/// Solve M X = I by pivoted LU, as the kernel's numpy.linalg.inv does. In particular,
/// diagonal inverses divide directly rather than multiplying cofactor/determinant approximations.
fn inverse(mut matrix: [[f64; 3]; 3]) -> Result<[[f64; 3]; 3]> {
    let mut inverse = [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];
    for col in 0..3 {
        let pivot = (col..3).max_by(|&a, &b| matrix[a][col].abs().total_cmp(&matrix[b][col].abs())).unwrap();
        if matrix[pivot][col] == 0.0 {
            return Err(Error::Refused("singular trajectory lattice; supply three independent cell vectors".into()));
        }
        matrix.swap(col, pivot);
        inverse.swap(col, pivot);
        for row in col + 1..3 {
            let scale = matrix[row][col] / matrix[col][col];
            matrix[row][col] = 0.;
            for d in col + 1..3 {
                matrix[row][d] -= scale * matrix[col][d];
            }
            for d in 0..3 {
                inverse[row][d] -= scale * inverse[col][d];
            }
        }
    }
    for col in (0..3).rev() {
        let scale = matrix[col][col];
        for d in 0..3 {
            inverse[col][d] /= scale;
        }
        for row in 0..col {
            for d in 0..3 {
                inverse[row][d] -= matrix[row][col] * inverse[col][d];
            }
        }
    }
    Ok(inverse)
}
fn canonical(coordinates: &[f64], matrix: &[[f64; 3]; 3]) -> Result<Vec<f64>> {
    let inv = inverse(*matrix)?;
    Ok(coordinates
        .chunks_exact(3)
        .flat_map(|row| row_times(row_times([row[0], row[1], row[2]], &inv), matrix))
        .collect())
}
pub fn streamed(structure: &Structure) -> Result<Built> {
    let mut first = structure.clone();
    first.sites.cartesian = canonical(&first.sites.cartesian, &first.cell.lattice)?;
    let placed = build(&first, "")?;
    first.sites.cartesian = canonical(&placed.reference, &first.cell.lattice)?;
    crate::build_columns(&first, "")
}
