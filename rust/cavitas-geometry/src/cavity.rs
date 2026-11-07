//! Clearance ascent's small convex-hull problem, preserving the Python subset order and tolerances.

fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

/// Shortest vector in the hull of up to six unit vectors selected by `member`.
/// An empty hull, or one containing the origin, gives zero as in the Python oracle.
pub fn shortest(vectors: &[[f64; 3]], member: &[bool]) -> [f64; 3] {
    let mut best = [0.0; 3];
    let mut length = f64::INFINITY;
    let mut consider = |point: [f64; 3]| {
        let size = dot(point, point).sqrt();
        if size < length
            && vectors.iter().zip(member).all(|(&v, &m)| !m || dot(v, point) >= size * size - 1e-9)
        {
            best = point;
            length = size;
        }
    };
    for (i, &a) in vectors.iter().enumerate() {
        if member[i] {
            consider(a);
        }
    }
    for i in 0..vectors.len() {
        for j in i + 1..vectors.len() {
            if !member[i] || !member[j] {
                continue;
            }
            let a = vectors[i];
            let e = sub(vectors[j], a);
            let gram = dot(e, e);
            if gram.abs() <= 1e-12 {
                continue;
            }
            let w = -dot(e, a) / gram;
            if w > -1e-12 && w < 1.0 + 1e-12 {
                consider(std::array::from_fn(|k| a[k] + w * e[k]));
            }
        }
    }
    for i in 0..vectors.len() {
        for j in i + 1..vectors.len() {
            for k in j + 1..vectors.len() {
                if !member[i] || !member[j] || !member[k] {
                    continue;
                }
                let a = vectors[i];
                let e = sub(vectors[j], a);
                let f = sub(vectors[k], a);
                let (g00, g01, g11) = (dot(e, e), dot(e, f), dot(f, f));
                let det = g00 * g11 - g01 * g01;
                if det.abs() <= 1e-12 {
                    continue;
                }
                let (b0, b1) = (-dot(e, a), -dot(f, a));
                let w0 = (b0 * g11 - g01 * b1) / det;
                let w1 = (g00 * b1 - b0 * g01) / det;
                if w0 > -1e-12 && w1 > -1e-12 && w0 + w1 < 1.0 + 1e-12 {
                    consider(std::array::from_fn(|k| a[k] + w0 * e[k] + w1 * f[k]));
                }
            }
        }
    }
    best
}

/// Sorted forward neighbour lists for a tetrahedral mesh; each undirected edge is inserted once.
pub fn neighbours(simplices: &[[usize; 4]], count: usize) -> Vec<Vec<usize>> {
    let mut neighbours = vec![Vec::new(); count];
    for tet in simplices {
        for i in 0..4 {
            for j in i + 1..4 {
                let (a, b) = (tet[i].min(tet[j]), tet[i].max(tet[j]));
                neighbours[a].push(b);
            }
        }
    }
    for row in &mut neighbours {
        row.sort_unstable();
        row.dedup();
    }
    neighbours
}

/// Every non-flat triangle anchored at `a`, ordered by its other vertices.
/// Forward-list intersections enumerate exactly the Python oracle's three-cliques.
pub fn triangles(a: usize, neighbours: &[Vec<usize>], positions: &[[f64; 3]]) -> Vec<[i64; 3]> {
    let mut result = Vec::new();
    for (at, &b) in neighbours[a].iter().enumerate() {
        let left = &neighbours[a][at + 1..];
        let right = &neighbours[b];
        let (mut i, mut j) = (0, 0);
        while i < left.len() && j < right.len() {
            if left[i] < right[j] {
                i += 1;
            } else if left[i] > right[j] {
                j += 1;
            } else {
                let c = left[i];
                let triangle = [a as i64, b as i64, c as i64];
                if nonflat(triangle, positions) {
                    result.push(triangle);
                }
                i += 1;
                j += 1;
            }
        }
    }
    result
}

/// The original double-precision triangle area decision, shared by CPU and integer GPU enumeration.
pub fn nonflat(triangle: [i64; 3], positions: &[[f64; 3]]) -> bool {
    let [a, b, c] = triangle.map(|v| v as usize);
    let u = sub(positions[b], positions[a]);
    let v = sub(positions[c], positions[a]);
    let cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    dot(cross, cross).sqrt() > 1e-6
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opposite_vectors_have_zero_gradient() {
        assert_eq!(shortest(&[[1.0, 0.0, 0.0], [-1.0, 0.0, 0.0]], &[true, true]), [0.0; 3]);
    }

    #[test]
    fn empty_members_have_zero_gradient() {
        assert_eq!(shortest(&[[1.0, 0.0, 0.0]], &[false]), [0.0; 3]);
    }

    #[test]
    fn three_axes_project_to_triangle_centre() {
        let found = shortest(&[[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]], &[true; 3]);
        assert!(found.iter().all(|v| (*v - 1.0 / 3.0).abs() < 1e-15));
    }
}
