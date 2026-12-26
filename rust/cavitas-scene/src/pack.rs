//! Page-bound v10 numeric blocks, using the kernel's planar little-endian layout.
use base64::{engine::general_purpose::STANDARD, Engine};
use cavitas_core::Result;
use cavitas_store::wire::sent;
use cavitas_io::parallel::each_slot;
use crate::document::{BondColumns, Columns, PolyhedraColumns};
use serde_json::{json, Value};
use std::collections::BTreeMap;
const PAGE_ROWS: usize = 1 << 20;
const CHUNK_ROWS: usize = 65536;
/// A scene of this many sites or more is packed into pages; a smaller one is never packed (Python's `PACK_FROM_SITES`).
pub const PACK_FROM_SITES: usize = 10000;
#[derive(Default)]
pub struct Pages {
    pub resources: BTreeMap<String, Vec<u8>>,
    pub pieces: usize,
    pub bytes: usize,
    /// Pages laid out but not yet compressed, with the width of their values; `seal` compresses them all at once.
    pending: Vec<(String, Vec<u8>, usize)>,
}
/// `raw`'s values with their bytes regrouped by place: every value's first byte, then every second, and so on.
fn planar(raw: &[u8], width: usize) -> Vec<u8> {
    if width == 1 {
        return raw.to_vec();
    }
    let count = raw.len() / width;
    (0..width).flat_map(|p| (0..count).map(move |i| raw[i * width + p])).collect()
}

/// The narrowest index that tells `names` names apart, and its width in bytes.
pub fn index_dtype(names: usize) -> (usize, &'static str) {
    if names <= 255 {
        (1, "u8")
    } else if names <= 65535 {
        (2, "u16")
    } else {
        (4, "u32")
    }
}
/// A column that travels inside the document.
pub fn inline_block(bytes: Vec<u8>, dtype: &str, shape: &[usize], width: usize) -> Value {
    let row_bytes = shape.iter().skip(1).product::<usize>() * width;
    let chunks: Vec<_> = bytes.chunks(CHUNK_ROWS * row_bytes).map(|raw| STANDARD.encode(planar(raw, width))).collect();
    let mut block = json!({"dtype":dtype,"shape":shape,"chunks":chunks});
    if width > 1 {
        block["planes"] = json!(true);
    }
    block
}

impl Pages {
    fn block(&mut self, bytes: Vec<u8>, dtype: &str, shape: Vec<usize>, width: usize) -> Result<Value> {
        if bytes.len() < 65536 {
            return Ok(inline_block(bytes, dtype, &shape, width));
        }
        let row_bytes = shape.iter().skip(1).product::<usize>() * width;
        let piece = self.pieces;
        self.pieces += 1;
        self.bytes += bytes.len();
        for (page, raw) in bytes.chunks(PAGE_ROWS * row_bytes).enumerate() {
            self.pending.push((format!("scene/{piece}/{page}"), raw.to_vec(), width));
        }
        let mut block = json!({"dtype":dtype,"shape":shape,"piece":piece});
        if width > 1 {
            block["planes"] = json!(true);
        }
        Ok(block)
    }
    /// Compress every page laid out so far, each on a worker of its own. A page is compressed alone, so the bytes are
    /// the ones one page after another gave; at a million sites that was half a second on one thread.
    fn seal(&mut self) -> Result<()> {
        let pages = std::mem::take(&mut self.pending).into_iter().map(|(key, raw, width)| ((key, width), raw)).collect();
        let compressed = each_slot(pages, |(key, width), raw| (key, sent(planar(&raw, width), 1, false)));
        for (key, bytes) in compressed {
            self.resources.insert(key, bytes?);
        }
        Ok(())
    }
    fn floats(&mut self, values: impl Iterator<Item = f64>, shape: Vec<usize>, fractional: bool) -> Result<Value> {
        let bytes = values
            .flat_map(|v| {
                let mut rounded = v as f32;
                if fractional && (rounded as f64).floor() != v.floor() {
                    let bits = rounded.to_bits();
                    rounded = f32::from_bits(if rounded > 0.0 {
                        bits - 1
                    } else if rounded == 0.0 {
                        0x80000001
                    } else {
                        bits + 1
                    });
                }
                rounded.to_le_bytes()
            })
            .collect();
        self.block(bytes, "f32", shape, 4)
    }
    fn u32s(&mut self, values: impl Iterator<Item = u32>, shape: Vec<usize>) -> Result<Value> {
        self.block(values.flat_map(u32::to_le_bytes).collect(), "u32", shape, 4)
    }
}
/// The `sites` block: symbols in first-seen order, each site's code at the narrowest width that holds them, and the
/// placed and fractional coordinates.
fn sites_block(
    pages: &mut Pages,
    symbols: Vec<String>,
    codes: impl Iterator<Item = u32>,
    n: usize,
    cartesian: impl Iterator<Item = f64>,
    fractional: impl Iterator<Item = f64>,
) -> Result<Value> {
    let (width, dtype) = index_dtype(symbols.len());
    let code_bytes = codes.flat_map(|c| c.to_le_bytes()[..width].to_vec()).collect();
    let mut sites =
        json!({"columns":1,"count":n,"symbols":symbols,"symbolOf":pages.block(code_bytes,dtype,vec![n],width)?});
    sites["cartesian"] = pages.floats(cartesian, vec![n, 3], false)?;
    sites["fractional"] = pages.floats(fractional, vec![n, 3], true)?;
    Ok(sites)
}

/// One `bonds` or `crossBonds` block; `image` is written for the crossing ones only.
fn bonds_block(
    pages: &mut Pages,
    count: usize,
    ends: impl Iterator<Item = u32>,
    length: impl Iterator<Item = f64>,
    strain: impl Iterator<Item = f64>,
    order: impl Iterator<Item = u8>,
    image: Option<Vec<u8>>,
) -> Result<Value> {
    let mut bonds = json!({"columns":1,"count":count,"ends":pages.u32s(ends,vec![count,2])?});
    bonds["length"] = pages.floats(length, vec![count], false)?;
    bonds["strain"] = pages.floats(strain, vec![count], false)?;
    bonds["order"] = pages.block(order.collect(), "u8", vec![count], 1)?;
    if let Some(image) = image {
        bonds["image"] = pages.block(image, "i32", vec![count, 3], 4)?;
    }
    Ok(bonds)
}

/// What every packed document carries after its sites and bonds: the metal sites as a block, the streamed
/// positions' alias and the pieces' head.
fn finish(mut document: Value, mut pages: Pages, token: &str) -> Result<(Value, Pages)> {
    let metals = document["metalSites"].as_array().unwrap();
    document["metalSites"] = pages.u32s(metals.iter().map(|v| v.as_u64().unwrap() as u32), vec![metals.len()])?;
    if let Some(context) = document.get_mut("periodicContext") {
        pack_context(context, &mut pages)?;
    }
    pages.seal()?;
    if !document["frames"].is_null() {
        document["frames"]["positions"] = json!({"same":"sites.cartesian"});
    }
    if !pages.resources.is_empty() {
        document["pieces"] =
            json!({"token":token,"urls":[],"rows":PAGE_ROWS,"pages":pages.resources.len(),"bytes":pages.bytes});
    }
    Ok((document, pages))
}

/// Envelopes are scientific bounds, so retain f64 rather than applying the display-coordinate rounding.
/// In particular a fixed-cell run must not ship four JSON triples per site to be parsed and cloned by the page.
fn pack_context(context: &mut Value, pages: &mut Pages) -> Result<()> {
    if context.is_null() || !context["columns"].is_null() {
        return Ok(());
    }
    let Some(tracks) = context["tracks"].as_array() else {
        return Ok(());
    };
    let count = tracks.len();
    let tracks = serde_json::from_value::<Vec<u32>>(context["tracks"].take())
        .map_err(|e| cavitas_core::Error::Refused(format!("invalid context tracks: {e}")))?;
    context["tracks"] = pages.u32s(tracks.into_iter(), vec![count])?;
    context["columns"] = json!(1);
    context["count"] = json!(count);
    for (low, high) in [("low", "high"), ("fractionalLow", "fractionalHigh")] {
        if context[low].is_null() {
            continue;
        }
        let lower = serde_json::from_value::<Vec<[f64; 3]>>(context[low].take())
            .map_err(|e| cavitas_core::Error::Refused(format!("invalid context {low}: {e}")))?;
        let upper = serde_json::from_value::<Vec<[f64; 3]>>(context[high].take())
            .map_err(|e| cavitas_core::Error::Refused(format!("invalid context {high}: {e}")))?;
        if lower.len() != count || upper.len() != count {
            return Err(cavitas_core::Error::Refused("context bounds do not cover every site".into()));
        }
        let same = lower.iter().flatten().zip(upper.iter().flatten()).all(|(a, b)| a.to_bits() == b.to_bits());
        let block = |values: Vec<[f64; 3]>, pages: &mut Pages| {
            pages.block(values.into_iter().flatten().flat_map(f64::to_le_bytes).collect(), "f64", vec![count, 3], 8)
        };
        context[low] = block(lower, pages)?;
        context[high] = if same { json!(low) } else { block(upper, pages)? };
    }
    Ok(())
}

#[cfg(test)]
#[path = "pack_context_tests.rs"]
mod context_tests;

/// Pack a JSON document of records, as Python's kernel does from `PACK_FROM_SITES` sites.
pub fn display(mut document: Value, token: &str) -> Result<(Value, Pages)> {
    let n = document["sites"].as_array().unwrap().len();
    let mut pages = Pages::default();
    if n < PACK_FROM_SITES {
        return Ok((document, pages));
    }
    let records = document["sites"].as_array().unwrap();
    let mut symbols = Vec::<String>::new();
    let mut codes = Vec::with_capacity(n);
    for site in records {
        let symbol = site["symbol"].as_str().unwrap();
        let at = symbols.iter().position(|s| s == symbol).unwrap_or_else(|| {
            symbols.push(symbol.into());
            symbols.len() - 1
        });
        codes.push(at as u32);
    }
    let coordinates = |name: &'static str| records.iter().flat_map(move |r| r[name].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()));
    let sites = sites_block(&mut pages, symbols, codes.into_iter(), n, coordinates("cartesian"), coordinates("fractional"))?;
    document["sites"] = sites;
    for name in ["bonds", "crossBonds"] {
        let records = document[name].as_array().unwrap();
        let image = (name == "crossBonds").then(|| {
            records
                .iter()
                .flat_map(|r| r["image"].as_array().unwrap().iter().flat_map(|v| (v.as_i64().unwrap() as i32).to_le_bytes()))
                .collect()
        });
        let block = bonds_block(
            &mut pages,
            records.len(),
            records.iter().flat_map(|r| [r["start"].as_u64().unwrap() as u32, r["end"].as_u64().unwrap() as u32]),
            records.iter().map(|r| r["length"].as_f64().unwrap()),
            records.iter().map(|r| r["strain"].as_f64().unwrap()),
            records.iter().map(|r| r["order"].as_u64().unwrap_or(0) as u8),
            image,
        )?;
        document[name] = block;
    }
    finish(document, pages, token)
}

/// Pack a document whose sites and bonds were built as columns (`crate::build_columns`), to the same bytes
/// `display` writes from records.
pub fn display_columns(mut document: Value, columns: Columns, token: &str) -> Result<(Value, Pages)> {
    let mut pages = Pages::default();
    let n = columns.codes.len();
    let Columns { symbols, codes, cartesian, fractional, bonds, crossing } = columns;
    document["sites"] = sites_block(&mut pages, symbols, codes.into_iter(), n, cartesian.into_iter(), fractional.into_iter())?;
    for (name, rows) in [("bonds", bonds), ("crossBonds", crossing)] {
        let image = (name == "crossBonds").then(|| rows.image.iter().flatten().flat_map(|v| v.to_le_bytes()).collect());
        let BondColumns { ends, length, strain, .. } = &rows;
        document[name] = bonds_block(
            &mut pages,
            rows.len(),
            ends.iter().flatten().copied(),
            length.iter().copied(),
            strain.iter().copied(),
            std::iter::repeat_n(1u8, rows.len()),
            image,
        )?;
    }
    finish(document, pages, token)
}

/// The narrowest unsigned index type that holds `size` distinct values, as Python's `_index_dtype` picks it.
fn index_type(size: usize) -> (usize, &'static str) {
    if size <= 0xFF {
        (1, "u8")
    } else if size <= 0xFFFF {
        (2, "u16")
    } else {
        (4, "u32")
    }
}

fn indices(pages: &mut Pages, values: &[u32], size: usize, shape: Vec<usize>) -> Result<Value> {
    let (width, dtype) = index_type(size);
    pages.block(values.iter().flat_map(|v| v.to_le_bytes()[..width].to_vec()).collect(), dtype, shape, width)
}

/// Polyhedra the session built after the scene opened, as the scene's own `polyhedra` block would have carried
/// them (Python's `pack_polyhedra(display=True)`), in a reply of their own: `{"polyhedra": block, "pieces": head}`.
/// Its large columns are pages numbered on from `first_piece`, the scene's own count, so they sit beside the
/// scene's pages under the same token (spec/rendering/scene-document.md).
pub fn display_polyhedra(columns: &PolyhedraColumns, first_piece: usize, token: &str) -> Result<(Value, Pages)> {
    let mut pages = Pages { pieces: first_piece, ..Pages::default() };
    let count = columns.site.len();
    let mut symbols: Vec<&str> = Vec::new();
    let symbol_of: Vec<u32> = columns
        .symbol
        .iter()
        .map(|s| {
            symbols.iter().position(|known| known == s).unwrap_or_else(|| {
                symbols.push(s);
                symbols.len() - 1
            }) as u32
        })
        .collect();
    let vertices = columns.vertices.len() / 3;
    let faces = columns.faces.len() / 3;
    let mut block = json!({"columns":1,"count":count,"symbols":symbols});
    block["site"] = pages.u32s(columns.site.iter().copied(), vec![count])?;
    block["symbolOf"] = indices(&mut pages, &symbol_of, symbols.len(), vec![count])?;
    block["vertexStart"] = pages.u32s(columns.vertex_start.iter().copied(), vec![count + 1])?;
    block["vertices"] = pages.floats(columns.vertices.iter().copied(), vec![vertices, 3], false)?;
    block["faceStart"] = pages.u32s(columns.face_start.iter().copied(), vec![count + 1])?;
    let largest_face = columns.faces.iter().copied().max().unwrap_or(0) as usize;
    block["faces"] = indices(&mut pages, &columns.faces, largest_face + 1, vec![faces, 3])?;
    block["corners"] = pages.block(columns.corners.iter().flat_map(|v| v.to_le_bytes()).collect(), "i32", vec![vertices, 4], 4)?;
    block["rules"] = json!(["contacts"]);
    block["ruleOf"] = indices(&mut pages, &vec![0; count], 1, vec![count])?;
    for (key, values) in [("bonded", &columns.bonded), ("declined", &columns.declined)] {
        let largest = values.iter().copied().max().unwrap_or(0) as usize;
        block[key] = indices(&mut pages, values, largest + 1, vec![count])?;
    }
    pages.seal()?;
    let mut reply = json!({"polyhedra": block});
    if !pages.resources.is_empty() {
        reply["pieces"] = json!({"token":token,"urls":[],"rows":PAGE_ROWS,"pages":pages.resources.len(),"bytes":pages.bytes});
    }
    Ok((reply, pages))
}
