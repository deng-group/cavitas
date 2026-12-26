//! Native scene orchestration over the existing, oracle-tested geometry kernels.
use cavitas_core::{Error, Result};
use cavitas_geometry::{
    components::{components, joined},
    contacts::contact_columns,
    lattice::{inverse, row_times},
    polyhedra,
    scene::{drawn, strains, Drawn},
    CutoffTable,
};
use cavitas_io::Structure;
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub fn chemistry() -> Value {
    serde_json::from_str(include_str!("chemistry.json")).expect("shipped chemistry tables")
}
fn norm(v: [f64; 3]) -> f64 {
    v.iter().map(|x| x * x).sum::<f64>().sqrt()
}
fn row(v: &[f64], at: usize) -> [f64; 3] {
    v[3 * at..3 * at + 3].try_into().unwrap()
}
fn hop(position: [f64; 3], image: [i32; 3], matrix: &[[f64; 3]; 3]) -> [f64; 3] {
    let shift = row_times(image.map(f64::from), matrix);
    [0, 1, 2].map(|d| position[d] + shift[d])
}

pub struct Built {
    pub document: Value,
    pub reference: Vec<f64>,
    pub units: Vec<Vec<usize>>,
    /// Which sites are bonded, each pair once: what `build_with_topology` takes to bond another frame of the run alike.
    pub topology: Vec<[u32; 2]>,
    /// The sites and bonds as typed columns, when the build was asked for them and the scene is one that is packed
    /// (`crate::pack::PACK_FROM_SITES` sites or more); `document` then carries no `sites`, `bonds` or `crossBonds`.
    pub columns: Option<Columns>,
    /// What the polyhedra are built from, when the build left them for later; `document` then says
    /// `polyhedraBuilt: false` and carries none.
    pub polyhedra: Option<PolyhedraInput>,
}

/// The corners every centre's polyhedron stands on, found with the bonds, and what turning them into solids
/// needs: hulling them and writing their records is most of a million-site scene's build, so it waits until the
/// polyhedra are shown.
pub struct PolyhedraInput {
    corners: polyhedra::Corners,
    centres: Vec<u32>,
    symbols: Vec<String>,
    coordinates: Vec<f64>,
    matrix: [[f64; 3]; 3],
}

/// The polyhedra as the columns the document packs them into (Python's `pack_polyhedra`).
pub struct PolyhedraColumns {
    pub site: Vec<u32>,
    pub symbol: Vec<String>,
    pub vertex_start: Vec<u32>,
    pub vertices: Vec<f64>,
    pub face_start: Vec<u32>,
    pub faces: Vec<u32>,
    pub corners: Vec<i32>,
    pub bonded: Vec<u32>,
    pub declined: Vec<u32>,
}

/// Build the solids `input` holds the corners of, as columns.
pub fn polyhedra_columns(input: &PolyhedraInput) -> PolyhedraColumns {
    let PolyhedraInput { corners, centres, symbols, coordinates, matrix } = input;
    let solids = polyhedra::solids(coordinates, matrix, corners, 4);
    let of = |c: &u32| *c as usize;
    PolyhedraColumns {
        site: solids.centre.iter().map(|c| centres[of(c)]).collect(),
        symbol: solids.centre.iter().map(|c| symbols[of(c)].clone()).collect(),
        vertex_start: solids.vertex_start.iter().map(|&v| v as u32).collect(),
        face_start: solids.face_start.iter().map(|&f| f as u32).collect(),
        bonded: solids.centre.iter().map(|c| corners.bonded[of(c)]).collect(),
        declined: solids.centre.iter().map(|c| corners.declined[of(c)]).collect(),
        vertices: solids.vertices,
        faces: solids.faces,
        corners: solids.corners,
    }
}

/// The polyhedra as the document's records, in the order and form Python's kernel writes them.
pub fn polyhedra_records(input: &PolyhedraInput) -> Vec<Value> {
    let PolyhedraInput { corners, centres, symbols, coordinates, matrix } = input;
    let solids = polyhedra::solids(coordinates, matrix, corners, 4);
    solids.centre.iter().enumerate().map(|(at, &c)| {
        let v = solids.vertex_start[at] as usize..solids.vertex_start[at + 1] as usize;
        let f = solids.face_start[at] as usize..solids.face_start[at + 1] as usize;
        json!({"site":centres[c as usize],"symbol":symbols[c as usize],"vertices":solids.vertices[3*v.start..3*v.end].chunks_exact(3).collect::<Vec<_>>(),
            "faces":solids.faces[3*f.start..3*f.end].chunks_exact(3).collect::<Vec<_>>(),"corners":solids.corners[4*v.start..4*v.end].chunks_exact(4).collect::<Vec<_>>(),
            "rule":"contacts","bonded":corners.bonded[c as usize],"declined":corners.declined[c as usize]})
    }).collect()
}

/// A packed scene's sites and drawn bonds, held as the packer writes them rather than as a JSON record each: at a
/// million sites the records were gigabytes, and the packer only read them back into these.
pub struct Columns {
    /// Symbols in the order a site first names them, and each site's index into them.
    pub symbols: Vec<String>,
    pub codes: Vec<u32>,
    /// `3 * n` placed cartesian angstroms, and `3 * n` fractional coordinates of the file's own cartesians.
    pub cartesian: Vec<f64>,
    pub fractional: Vec<f64>,
    /// The bonds drawn side by side, then those that hop to another image.
    pub bonds: BondColumns,
    pub crossing: BondColumns,
}

#[derive(Default)]
pub struct BondColumns {
    pub ends: Vec<[u32; 2]>,
    pub length: Vec<f64>,
    pub strain: Vec<f64>,
    pub image: Vec<[i32; 3]>,
}

impl BondColumns {
    pub fn len(&self) -> usize {
        self.ends.len()
    }
    pub fn is_empty(&self) -> bool {
        self.ends.is_empty()
    }
}

/// The scene as a JSON document, every site and bond a record, as Python's kernel writes one.
pub fn build(structure: &Structure, title: &str) -> Result<Built> {
    build_scene(structure, title, false, None)
}

/// The scene with its sites and bonds as typed columns where it will be packed; what the session opens.
pub fn build_columns(structure: &Structure, title: &str) -> Result<Built> {
    build_scene(structure, title, true, None)
}

/// A frame of a run, bonded as another frame of it was (`Built::topology`): the same pairs, each across the image
/// nearest in this frame's own cell. A run's frames perceived one by one bond a pair near its cutoff in one frame and
/// not the next, so a copy completing that bond across a face comes and goes, and a piece the bond held to the
/// framework is placed as a molecule in another cell (user, 2026-11-06: "I can see Cu jumping between frames",
/// "also I see a lot of broken bonds"; md_N10's Cu-F bonds changed between almost every two frames).
pub fn build_with_topology(structure: &Structure, title: &str, topology: &[[u32; 2]]) -> Result<Built> {
    build_scene(structure, title, false, Some(topology))
}

/// `build_with_topology` as typed columns where it will be packed: the first frame of such a run, as the session opens it.
pub fn build_columns_with_topology(structure: &Structure, title: &str, topology: &[[u32; 2]]) -> Result<Built> {
    build_scene(structure, title, true, Some(topology))
}

/// Each element pair's bond cutoff, by the species' places in `symbols`.
fn cutoff_table(chem: &Value, symbols: &[String]) -> Result<CutoffTable> {
    let mut cutoffs = Vec::new();
    for a in symbols {
        for b in symbols {
            cutoffs.push(chem["cutoffs"][format!("{a}-{b}")].as_f64().ok_or_else(|| {
                Error::Refused(format!(
                    "element pair {a}-{b} has no Cordero radius; use a structure with supported chemical elements"
                ))
            })?);
        }
    }
    Ok(CutoffTable { kinds: symbols.len(), values: cutoffs })
}

/// The pairs of sites one frame bonds, each once as `[lower, higher]`, by the rule a scene's bonds are made by.
pub fn bond_pairs(structure: &Structure) -> Result<Vec<[u32; 2]>> {
    let sites = &structure.sites;
    let table = cutoff_table(&chemistry(), &sites.symbols)?;
    let contacts = contact_columns(&sites.cartesian, &structure.cell, &sites.species, &table, 1.25);
    Ok(contacts.bonds.chunks_exact(5).map(|r| {
        let (a, b) = (r[0] as u32, r[1] as u32);
        [a.min(b), a.max(b)]
    }).collect())
}

/// Where a scene draws every site of `structure`: each molecule whole, as `build` places it, or as `build_with_topology`
/// does with the run's bonds in `topology`.
pub fn placed(structure: &Structure, topology: Option<&[[u32; 2]]>) -> Result<Vec<f64>> {
    let sites = &structure.sites;
    let matrix = structure.cell.lattice;
    let rows = match topology {
        Some(pairs) => nearest_images(&sites.cartesian, &inverse(&matrix), pairs),
        None => {
            let table = cutoff_table(&chemistry(), &sites.symbols)?;
            bond_rows(&contact_columns(&sites.cartesian, &structure.cell, &sites.species, &table, 1.25).bonds)
        }
    };
    Ok(placement(&sites.cartesian, &matrix, &rows).coordinates)
}

/// A bond as its two sites and the whole cells between the first and the second's nearest copy.
type BondRow = (u32, u32, [i32; 3]);

fn bond_rows(bonds: &[i32]) -> Vec<BondRow> {
    bonds.chunks_exact(5).map(|r| (r[0] as u32, r[1] as u32, [r[2], r[3], r[4]])).collect()
}

/// A run's bonded pairs in one frame, each across the image nearest in that frame's own cell.
fn nearest_images(cartesian: &[f64], inv: &[[f64; 3]; 3], pairs: &[[u32; 2]]) -> Vec<BondRow> {
    let n = cartesian.len() / 3;
    pairs
        .iter()
        .filter(|&&[a, b]| (a as usize) < n && (b as usize) < n)
        .map(|&[a, b]| {
            let first = row_times(row(cartesian, a as usize), inv);
            let second = row_times(row(cartesian, b as usize), inv);
            (a, b, [0, 1, 2].map(|d| (first[d] - second[d]).round() as i32))
        })
        .collect()
}

/// The bonded pieces of a structure, each finite one brought together about its first site.
struct Placement {
    /// Per site, the whole cells it is drawn away from where the file has it.
    shifts: Vec<i32>,
    units: Vec<Vec<usize>>,
    guest: Vec<bool>,
    coordinates: Vec<f64>,
}

fn placement(cartesian: &[f64], matrix: &[[f64; 3]; 3], rows: &[BondRow]) -> Placement {
    let n = cartesian.len() / 3;
    let components = components(n, rows);
    let mut shifts = components.shifts;
    let mut units = vec![Vec::new(); components.extended.len()];
    for i in 0..n {
        let c = components.owner[i] as usize;
        if components.extended[c] {
            shifts[3 * i..3 * i + 3].fill(0);
        } else {
            units[c].push(i);
        }
    }
    units.retain(|u| !u.is_empty());
    let mut guest = vec![false; n];
    if components.extended.iter().any(|&e| e) {
        for unit in &units {
            for &i in unit {
                guest[i] = true;
            }
        }
    }
    let coordinates = (0..n)
        .flat_map(|i| hop(row(cartesian, i), shifts[3 * i..3 * i + 3].try_into().unwrap(), matrix))
        .collect();
    Placement { shifts, units, guest, coordinates }
}

fn build_scene(structure: &Structure, title: &str, typed: bool, topology: Option<&[[u32; 2]]>) -> Result<Built> {
    let mut stages = cavitas_core::stages::Stages::start("scene");
    let sites = &structure.sites;
    let n = sites.len();
    let matrix = structure.cell.lattice;
    let inv = inverse(&matrix);
    if n == 0
        || sites.cartesian.len() != 3 * n
        || !matrix.iter().flatten().all(|v| v.is_finite())
        || !inv.iter().flatten().all(|v| v.is_finite())
        || !sites.cartesian.iter().all(|v| v.is_finite())
    {
        return Err(Error::Refused("invalid scene: empty sites, nonfinite coordinates or singular cell; repair coordinates and lattice before opening".into()));
    }
    let chem = chemistry();
    let table = cutoff_table(&chem, &sites.symbols)?;
    stages.mark("read");
    let contacts = contact_columns(&sites.cartesian, &structure.cell, &sites.species, &table, 1.25);
    let rows = match topology {
        Some(pairs) => nearest_images(&sites.cartesian, &inv, pairs),
        None => bond_rows(&contacts.bonds),
    };
    let topology: Vec<[u32; 2]> = rows.iter().map(|&(a, b, _)| [a, b]).collect();
    stages.mark("contacts");
    let Placement { shifts, units, guest, coordinates } = placement(&sites.cartesian, &matrix, &rows);
    let guests: Vec<_> = (0..n).filter(|&i| guest[i]).collect();
    let mut plain = Vec::new();
    let mut crossing = Vec::new();
    for &r in &rows {
        match drawn(r, &shifts) {
            Drawn::SideBySide => plain.push((r.0, r.1, [0; 3])),
            Drawn::Hopping(h) => crossing.push((r.0, r.1, h)),
            Drawn::Neither => {}
        }
    }
    let drawn_rows: Vec<_> = plain.iter().chain(&crossing).copied().collect();
    let lengths: Vec<_> = drawn_rows
        .iter()
        .map(|&(a, b, h)| {
            let start = row(&coordinates, a as usize);
            let end = hop(row(&coordinates, b as usize), h, &matrix);
            norm([0, 1, 2].map(|d| end[d] - start[d]))
        })
        .collect();
    let pairs: Vec<_> = drawn_rows
        .iter()
        .map(|&(a, b, _)| {
            let a = sites.species[a as usize] as u32;
            let b = sites.species[b as usize] as u32;
            a.min(b) * sites.symbols.len() as u32 + a.max(b)
        })
        .collect();
    stages.mark("components and bond lengths");
    let strain = strains(&lengths, &pairs);
    let typed = typed && n >= crate::pack::PACK_FROM_SITES;
    let bonds: Vec<_> = if typed { Vec::new() } else { drawn_rows
        .iter()
        .enumerate()
        .map(|(i, &(a, b, h))| {
            let mut record = json!({"start":a,"end":b,"length":lengths[i],"strain":strain[i],"order":1});
            if h != [0; 3] {
                record["image"] = json!(h);
            }
            record
        })
        .collect() };
    stages.mark("strains and bond records");
    let near: Vec<_> = contacts.near.chunks_exact(5).collect();
    let firsts: Vec<_> = near.iter().map(|r| r[0] as u32).collect();
    let seconds: Vec<_> = near.iter().map(|r| r[1] as u32).collect();
    let explained = joined(n, rows.as_slice(), &firsts, &seconds);
    let mut declined: Vec<_> = near
        .iter()
        .enumerate()
        .filter(|(i, r)| !explained[*i] && guest[r[0] as usize] == guest[r[1] as usize])
        .map(|(i, r)| {
            let a = r[0] as usize;
            let b = r[1] as usize;
            let h: [i32; 3] = [0, 1, 2].map(|d| r[d + 2] - (shifts[3 * b + d] - shifts[3 * a + d]));
            let cutoff = table.cutoff(sites.species[a], sites.species[b]);
            let mut record = json!({"start":a,"end":b,"length":contacts.distances[i],"cutoff":cutoff});
            if h != [0; 3] {
                record["image"] = json!(h);
            }
            record
        })
        .collect();
    declined.sort_by(|a, b| {
        let ratio = |r: &Value| r["length"].as_f64().unwrap() / r["cutoff"].as_f64().unwrap();
        ratio(a)
            .total_cmp(&ratio(b))
            .then(a["start"].as_u64().cmp(&b["start"].as_u64()))
            .then(a["end"].as_u64().cmp(&b["end"].as_u64()))
    });
    let centres: Vec<_> = (0..n)
        .filter(|&i| {
            !guest[i] && chem["elements"][&sites.symbols[sites.species[i] as usize]]["centre"].as_bool() == Some(true)
        })
        .map(|i| i as u32)
        .collect();
    let mut centre_of = vec![u32::MAX; n];
    for (at, &site) in centres.iter().enumerate() {
        centre_of[site as usize] = at as u32;
    }
    stages.mark("declined contacts");
    let corners = polyhedra::corners(
        &centre_of,
        centres.len(),
        drawn_rows.iter().copied(),
        declined.iter().filter(|r| r["length"].as_f64().unwrap() / r["cutoff"].as_f64().unwrap() <= 1.1).map(|r| {
            let h = r["image"]
                .as_array()
                .map(|a| [a[0].as_i64().unwrap() as i32, a[1].as_i64().unwrap() as i32, a[2].as_i64().unwrap() as i32])
                .unwrap_or([0; 3]);
            (r["start"].as_u64().unwrap() as u32, r["end"].as_u64().unwrap() as u32, h)
        }),
    );
    let centre_symbols: Vec<String> =
        centres.iter().map(|&site| sites.symbols[sites.species[site as usize] as usize].clone()).collect();
    let deferred = PolyhedraInput { corners, centres: centres.clone(), symbols: centre_symbols, coordinates: Vec::new(), matrix };
    // A packed scene the session opens leaves its polyhedra unbuilt until they are shown (spec/desktop/launch.md), and
    // so does every scene in a browser, which has no Qhull; every other build makes them now, as Python's kernel does.
    let (polys, polyhedra) = if typed || cfg!(target_arch = "wasm32") {
        (Vec::new(), Some(PolyhedraInput { coordinates: coordinates.clone(), ..deferred }))
    } else {
        (polyhedra_records(&PolyhedraInput { coordinates: coordinates.clone(), ..deferred }), None)
    };
    stages.mark("polyhedra");
    let columns = typed.then(|| {
        let mut symbols: Vec<String> = Vec::new();
        let mut code_of = vec![u32::MAX; sites.symbols.len()];
        let codes = sites.species.iter().map(|&s| {
            let s = s as usize;
            if code_of[s] == u32::MAX {
                code_of[s] = symbols.len() as u32;
                symbols.push(sites.symbols[s].clone());
            }
            code_of[s]
        }).collect();
        let fractional = (0..n).flat_map(|i| row_times(row(&sites.cartesian, i), &inv)).collect();
        let mut bonds = BondColumns::default();
        let mut crossing = BondColumns::default();
        for (i, &(a, b, h)) in drawn_rows.iter().enumerate() {
            let into = if i < plain.len() { &mut bonds } else { &mut crossing };
            into.ends.push([a, b]);
            into.length.push(lengths[i]);
            into.strain.push(strain[i]);
            into.image.push(h);
        }
        Columns { symbols, codes, cartesian: coordinates.clone(), fractional, bonds, crossing }
    });
    let records:Vec<_>=if typed { Vec::new() } else { (0..n).map(|i|json!({"symbol":sites.symbols[sites.species[i] as usize],"cartesian":row(&coordinates,i),"fractional":row_times(row(&sites.cartesian,i),&inv)})).collect() };
    let lengths: [f64; 3] = matrix.map(norm);
    let angle = |a: usize, b: usize| {
        (matrix[a].iter().zip(matrix[b]).map(|(x, y)| x * y).sum::<f64>() / (lengths[a] * lengths[b]))
            .clamp(-1.0, 1.0)
            .acos()
            .to_degrees()
    };
    let volume = (matrix[0][0] * (matrix[1][1] * matrix[2][2] - matrix[1][2] * matrix[2][1])
        - matrix[0][1] * (matrix[1][0] * matrix[2][2] - matrix[1][2] * matrix[2][0])
        + matrix[0][2] * (matrix[1][0] * matrix[2][1] - matrix[1][1] * matrix[2][0]))
        .abs();
    let radii: BTreeMap<_, _> = sites.symbols.iter().filter(|s| !chem["radii"][s.as_str()].is_null()).map(|s| (s, chem["radii"][s].clone())).collect();
    stages.mark("columns and records");
    let copies = copies(&units, &sites.cartesian, &shifts, &matrix, &inv, structure.cell.periodic);
    // `json!` serialises any expression it is handed into a second tree while the first stays alive, which at a
    // million sites held every site, bond and polyhedron twice; the large arrays are moved in instead.
    let mut bonds = bonds;
    let crossing = if typed { Vec::new() } else { bonds.split_off(plain.len()) };
    let mut document = json!({"version":10,"title":title,"lattice":{"matrix":matrix,"inverse":inv,"lengths":lengths,"angles":[angle(1,2),angle(0,2),angle(0,1)],"volume":volume},
        "guestIndices":guests,"metalSites":centres,"declinedEnvelope":0.25,
        "bonding":chem["bonding"],"search":null,"grouping":null,"cavities":[],"guests":[],"parts":[],"contacts":{"scale":2.0f64.powf(-1.0/6.0),"radii":radii},
        "repeat":{"a":{"count":1,"mode":"both"},"b":{"count":1,"mode":"both"},"c":{"count":1,"mode":"both"}},"style":{}});
    let fields = document.as_object_mut().expect("the document is an object");
    for (key, value) in [("sites", records), ("bonds", bonds), ("crossBonds", crossing), ("declined", declined), ("copies", copies), ("polyhedra", polys)] {
        if !(typed && matches!(key, "sites" | "bonds" | "crossBonds")) {
            fields.insert(key.into(), Value::Array(value));
        }
    }
    if polyhedra.is_some() {
        fields.insert("polyhedraBuilt".into(), Value::Bool(false));
    }
    if let Some(residues) = &sites.residues {
        fields.insert("residues".into(), crate::residues::document(residues));
        fields.insert("style".into(), crate::residues::opening_style());
    }
    stages.mark("copies and document");
    Ok(Built { document, reference: coordinates, units, topology, columns, polyhedra })
}
fn copies(
    units: &[Vec<usize>],
    coordinates: &[f64],
    shifts: &[i32],
    matrix: &[[f64; 3]; 3],
    inv: &[[f64; 3]; 3],
    periodic: [bool; 3],
) -> Vec<Value> {
    let reach: [f64; 3] = [0, 1, 2].map(|d| norm([inv[0][d], inv[1][d], inv[2][d]]));
    let mut copies = Vec::new();
    for unit in units.iter().filter(|u| u.len() > 1) {
        let mut low = [f64::INFINITY; 3];
        let mut high = [f64::NEG_INFINITY; 3];
        for &i in unit {
            let f = row_times(hop(row(coordinates, i), shifts[3 * i..3 * i + 3].try_into().unwrap(), matrix), inv);
            for d in 0..3 {
                low[d] = low[d].min(f[d]);
                high[d] = high[d].max(f[d]);
            }
        }
        let images: Vec<Vec<i32>> = (0..3)
            .map(|d| {
                let mut values = vec![0];
                if periodic[d] {
                    if low[d] <= reach[d] {
                        values.push(1);
                    }
                    if 1.0 - high[d] <= reach[d] {
                        values.push(-1);
                    }
                }
                values
            })
            .collect();
        for &a in &images[0] {
            for &b in &images[1] {
                for &c in &images[2] {
                    if [a, b, c] != [0; 3] {
                        copies.push(json!({"sites":unit,"image":[a,b,c]}));
                    }
                }
            }
        }
    }
    copies
}
