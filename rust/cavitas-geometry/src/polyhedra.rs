//! Coordination polyhedra as columns, solid for solid as `cavitas.studio.polyhedra.coordination_polyhedra` builds
//! them: each centre's corners in the order that function lists them, the hull scipy's `ConvexHull` gives, and each
//! triangle wound so its normal points out.

use crate::hull::convex_hull;
use crate::lattice::Matrix;
use rayon::prelude::*;

/// Centres handed to one parallel task.
const CHUNK: usize = 2048;

/// A pair read for corners: first, second and the cell hop from the drawn first to the drawn second.
pub type Pair = (u32, u32, [i32; 3]);

/// Each centre's corners, in order: the site a corner stands on and the hop to it from that site's drawn position.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Corners {
    /// Per centre, where its rows begin, and one past the last.
    pub starts: Vec<usize>,
    pub site: Vec<u32>,
    pub hop: Vec<[i32; 3]>,
    /// Per centre, how many corners came from bonds and how many from declined contacts.
    pub bonded: Vec<u32>,
    pub declined: Vec<u32>,
}

/// The corners of every centre: each bond read from both ends (the plain bonds, then those crossing a face), then
/// each declined contact read from both ends, as `_neighbourhoods` and `_declined_corners` list them.
/// `centre_of[site]` is the centre's position in the centre list, or `u32::MAX` for a site that is none.
pub fn corners(
    centre_of: &[u32],
    centres: usize,
    bonds: impl Iterator<Item = Pair>,
    declined: impl Iterator<Item = Pair>,
) -> Corners {
    let directed = |pairs: &mut dyn Iterator<Item = Pair>| {
        pairs
            .flat_map(|(first, second, hop)| [(first, second, hop), (second, first, hop.map(|value| -value))])
            .filter(|&(centre, _, _)| centre_of[centre as usize] != u32::MAX)
            .collect::<Vec<Pair>>()
    };
    let (mut bonds, mut declined) = (bonds, declined);
    let (bonded_rows, declined_rows) = (directed(&mut bonds), directed(&mut declined));
    let mut bonded = vec![0u32; centres];
    let mut declined_count = vec![0u32; centres];
    for &(centre, _, _) in &bonded_rows {
        bonded[centre_of[centre as usize] as usize] += 1;
    }
    for &(centre, _, _) in &declined_rows {
        declined_count[centre_of[centre as usize] as usize] += 1;
    }
    let mut starts = vec![0usize; centres + 1];
    for at in 0..centres {
        starts[at + 1] = starts[at] + (bonded[at] + declined_count[at]) as usize;
    }
    let mut next = starts.clone();
    let total = starts[centres];
    let (mut site, mut hop) = (vec![0u32; total], vec![[0i32; 3]; total]);
    for &(centre, other, image) in bonded_rows.iter().chain(&declined_rows) {
        let slot = &mut next[centre_of[centre as usize] as usize];
        site[*slot] = other;
        hop[*slot] = image;
        *slot += 1;
    }
    Corners { starts, site, hop, bonded, declined: declined_count }
}

/// Every solid that encloses a volume, in centre order, as flat columns.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Solids {
    /// Which centre each solid stands on, as its position in the centre list.
    pub centre: Vec<u32>,
    pub vertex_start: Vec<i64>,
    /// Three a vertex.
    pub vertices: Vec<f64>,
    /// Four a vertex: the site it stands on and the hop to it.
    pub corners: Vec<i32>,
    pub face_start: Vec<i64>,
    /// Three a face, indices into the solid's own vertices, wound outwards.
    pub faces: Vec<u32>,
}

/// A corner's position: the site's drawn position plus the hop across the lattice, the hop's three terms summed in
/// order as numpy's `hops @ lattice` sums them.
fn corner(coordinates: &[f64], lattice: &Matrix, site: u32, hop: [i32; 3]) -> [f64; 3] {
    let [i, j, k] = hop.map(f64::from);
    let at = 3 * site as usize;
    [0, 1, 2].map(|d| coordinates[at + d] + (i * lattice[0][d] + j * lattice[1][d] + k * lattice[2][d]))
}

/// A triangle reversed when the normal its corners make points against Qhull's, as `_wound_faces` does.
fn wound(vertices: &[[f64; 3]], face: [u32; 3], plane: [f64; 3]) -> [u32; 3] {
    let [first, second, third] = face.map(|at| vertices[at as usize]);
    let u = [0, 1, 2].map(|d| second[d] - first[d]);
    let v = [0, 1, 2].map(|d| third[d] - first[d]);
    let normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    let along = normal[0] * plane[0] + normal[1] * plane[1] + normal[2] * plane[2];
    if along < 0.0 {
        [face[2], face[1], face[0]]
    } else {
        face
    }
}

/// The hull of each centre with at least `min_vertices` corners, where the corners enclose a volume.
///
/// Each centre's rows are reserved in the columns before the hulls are solved, at most `2n` faces for `n` corners
/// (a closed triangulated surface has `2n - 4`), and the columns are closed up once all are written: the columns
/// are allocated once, at their full size, rather than grown by every thread and joined.
pub fn solids(coordinates: &[f64], lattice: &Matrix, corners: &Corners, min_vertices: usize) -> Solids {
    let centres = corners.starts.len() - 1;
    let eligible = |centre: usize| corners.starts[centre + 1] - corners.starts[centre] >= min_vertices;
    let (mut vertex_slots, mut face_slots) = (vec![0usize; centres + 1], vec![0usize; centres + 1]);
    for centre in 0..centres {
        let count = if eligible(centre) { corners.starts[centre + 1] - corners.starts[centre] } else { 0 };
        vertex_slots[centre + 1] = vertex_slots[centre] + count;
        face_slots[centre + 1] = face_slots[centre] + 2 * count;
    }
    let mut vertices = vec![0.0f64; 3 * vertex_slots[centres]];
    let mut faces = vec![0u32; 3 * face_slots[centres]];
    let mut found = vec![0u32; centres];
    let mut tasks = Vec::new();
    let (mut vertex_rest, mut face_rest, mut found_rest) = (&mut vertices[..], &mut faces[..], &mut found[..]);
    for low in (0..centres).step_by(CHUNK) {
        let high = (low + CHUNK).min(centres);
        let (vertex_part, vertex_next) = vertex_rest.split_at_mut(3 * (vertex_slots[high] - vertex_slots[low]));
        let (face_part, face_next) = face_rest.split_at_mut(3 * (face_slots[high] - face_slots[low]));
        let (found_part, found_next) = found_rest.split_at_mut(high - low);
        tasks.push((low, high, vertex_part, face_part, found_part));
        (vertex_rest, face_rest, found_rest) = (vertex_next, face_next, found_next);
    }
    tasks.into_par_iter().for_each(|(low, high, vertex_part, face_part, found_part)| {
        for centre in (low..high).filter(|&centre| eligible(centre)) {
            let rows = corners.starts[centre]..corners.starts[centre + 1];
            let points: Vec<[f64; 3]> = rows.map(|row| corner(coordinates, lattice, corners.site[row], corners.hop[row])).collect();
            let Some(hull) = convex_hull(&points) else { continue };
            if hull.simplices.len() > 2 * points.len() {
                continue;
            }
            let vertex_at = 3 * (vertex_slots[centre] - vertex_slots[low]);
            vertex_part[vertex_at..vertex_at + 3 * points.len()].copy_from_slice(points.as_flattened());
            let face_at = 3 * (face_slots[centre] - face_slots[low]);
            for (slot, (&face, &plane)) in face_part[face_at..].chunks_exact_mut(3).zip(hull.simplices.iter().zip(&hull.normals)) {
                slot.copy_from_slice(&wound(&points, face, plane));
            }
            found_part[centre - low] = hull.simplices.len() as u32 + 1;
        }
    });
    let mut solids = Solids { vertex_start: vec![0], face_start: vec![0], ..Solids::default() };
    let (mut vertex_end, mut face_end) = (0usize, 0usize);
    let mut corner_rows = Vec::with_capacity(4 * vertex_slots[centres]);
    for centre in (0..centres).filter(|&centre| found[centre] > 0) {
        let (count, face_count) = (vertex_slots[centre + 1] - vertex_slots[centre], found[centre] as usize - 1);
        vertices.copy_within(3 * vertex_slots[centre]..3 * vertex_slots[centre + 1], 3 * vertex_end);
        faces.copy_within(3 * face_slots[centre]..3 * (face_slots[centre] + face_count), 3 * face_end);
        for row in corners.starts[centre]..corners.starts[centre + 1] {
            let hop = corners.hop[row];
            corner_rows.extend([corners.site[row] as i32, hop[0], hop[1], hop[2]]);
        }
        (vertex_end, face_end) = (vertex_end + count, face_end + face_count);
        solids.centre.push(centre as u32);
        solids.vertex_start.push(vertex_end as i64);
        solids.face_start.push(face_end as i64);
    }
    vertices.truncate(3 * vertex_end);
    faces.truncate(3 * face_end);
    corner_rows.truncate(4 * vertex_end);
    (solids.vertices, solids.faces, solids.corners) = (vertices, faces, corner_rows);
    solids.vertices.shrink_to_fit();
    solids.faces.shrink_to_fit();
    solids.corners.shrink_to_fit();
    solids
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_centre_takes_its_bonds_then_its_declined_contacts_from_both_ends() {
        let centre_of = [0, u32::MAX, u32::MAX, 1];
        let bonds = [(0, 1, [0, 0, 0]), (2, 0, [1, 0, 0]), (1, 3, [0, 0, 0])];
        let declined = [(3, 0, [0, -1, 0])];
        let found = corners(&centre_of, 2, bonds.into_iter(), declined.into_iter());
        assert_eq!(found.starts, vec![0, 3, 5]);
        assert_eq!(found.site, vec![1, 2, 3, 1, 0]);
        assert_eq!(found.hop, vec![[0, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 0], [0, -1, 0]]);
        assert_eq!((found.bonded, found.declined), (vec![2, 1], vec![1, 1]));
    }

    #[test]
    fn an_octahedron_across_a_face_is_one_solid_of_eight_outward_faces() {
        let lattice = [[4.0, 0.0, 0.0], [0.0, 4.0, 0.0], [0.0, 0.0, 4.0]];
        let coordinates = [0.0, 0.0, 0.0, 2.0, 0.0, 0.0, 0.0, 2.0, 0.0, 0.0, 0.0, 2.0];
        let bonds: Vec<Pair> = (1..4).flat_map(|other| {
            let mut back = [0; 3];
            back[other as usize - 1] = -1;
            [(0, other, [0; 3]), (0, other, back)]
        }).collect();
        let centre_of = [0, u32::MAX, u32::MAX, u32::MAX];
        let solids = solids(&coordinates, &lattice, &corners(&centre_of, 1, bonds.into_iter(), std::iter::empty()), 4);
        assert_eq!((solids.vertex_start, solids.face_start), (vec![0, 6], vec![0, 8]));
        let vertex = |at: u32| [0, 1, 2].map(|d| solids.vertices[3 * at as usize + d]);
        for face in solids.faces.chunks_exact(3) {
            let centroid: Vec<f64> = (0..3).map(|d| face.iter().map(|&at| vertex(at)[d]).sum()).collect();
            let [a, b, c] = [vertex(face[0]), vertex(face[1]), vertex(face[2])];
            let (u, v) = ([0, 1, 2].map(|d| b[d] - a[d]), [0, 1, 2].map(|d| c[d] - a[d]));
            let normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
            assert!((0..3).map(|d| normal[d] * centroid[d]).sum::<f64>() > 0.0);
        }
    }
}
