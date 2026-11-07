//! PDBx/mmCIF fallback through MIT pdbtbx. The megane lexer indexes model spans without coordinates.
use super::{cell::cell_params_to_matrix, cif_lex::Document};
use crate::{
    structure::{sites_of, symbol_key},
    text::refused,
    Bytes, Structure,
};
use cavitas_core::{Cell, Result};
use std::{
    collections::BTreeMap,
    io::{BufReader, Cursor},
    ops::Range,
};
pub struct Mmcif {
    bytes: Bytes,
    header: String,
    models: Vec<Vec<Range<usize>>>,
    cell: Option<[f64; 9]>,
}
impl Mmcif {
    pub fn open(bytes: Bytes) -> Result<Self> {
        let data = (*bytes).as_ref();
        let text = std::str::from_utf8(data).map_err(|_| refused("mmCIF is not UTF-8; save a text mmCIF"))?;
        let doc = Document::parse(text);
        let lp = doc
            .loops()
            .find(|lp| lp.has_tag_prefix("_atom_site."))
            .ok_or_else(|| refused("mmCIF has no atom_site loop; supply atomic coordinates"))?;
        let column = lp.column("_atom_site.pdbx_PDB_model_num");
        let body = lp.body();
        let body_at = body.as_ptr() as usize - text.as_ptr() as usize;
        let header = text[..body_at].to_string();
        let mut cursor = lp.cursor();
        let mut spans = BTreeMap::<u32, Vec<Range<usize>>>::new();
        let mut previous = None;
        let mut previous_start = 0;
        let mut last_end = body_at;
        while let Some(row) = cursor.next_row() {
            let model = column.and_then(|c| row[c].as_u32()).unwrap_or(1);
            let first = row[0];
            let mut start = first.text.as_ptr() as usize - text.as_ptr() as usize;
            if first.quoted && start > 0 && matches!(data[start - 1], b'\'' | b'"') {
                start -= 1;
            }
            if previous != Some(model) {
                if let Some(prev) = previous {
                    spans.entry(prev).or_default().push(previous_start..start);
                }
                previous = Some(model);
                previous_start = start;
            }
            let last = row.last().unwrap();
            last_end =
                last.text.as_ptr() as usize - text.as_ptr() as usize + last.text.len() + usize::from(last.quoted);
        }
        if let Some(prev) = previous {
            spans.entry(prev).or_default().push(previous_start..last_end);
        }
        if spans.is_empty() {
            return Err(refused("mmCIF contains no complete atom rows; repair atom_site data"));
        }
        let names = ["length_a", "length_b", "length_c", "angle_alpha", "angle_beta", "angle_gamma"];
        let parameters: Option<Vec<_>> =
            names.iter().map(|s| doc.value(&format!("_cell.{s}")).and_then(|v| v.as_f64())).collect();
        let cell = parameters.map(|p| cell_params_to_matrix(p[0], p[1], p[2], p[3], p[4], p[5]));
        Ok(Self { bytes, header, models: spans.into_values().collect(), cell })
    }
    pub fn ranges(&self) -> Vec<(usize, usize)> {
        self.models.iter().map(|m| (m.first().unwrap().start, m.last().unwrap().end)).collect()
    }
    pub fn read(&self, frame: usize) -> Result<(Structure, Vec<i64>)> {
        let spans = self.models.get(frame).ok_or_else(|| refused("mmCIF model outside run; use its frame count"))?;
        let mut text = self.header.as_bytes().to_vec();
        for span in spans {
            text.extend_from_slice(&(*self.bytes).as_ref()[span.clone()]);
            text.push(b'\n');
        }
        text.extend_from_slice(b"\n#\n");
        let text_string = std::str::from_utf8(&text).map_err(|_| refused("mmCIF text is invalid; save UTF-8"))?;
        let doc = Document::parse(text_string);
        let lp = doc.loops().find(|lp| lp.has_tag_prefix("_atom_site.")).unwrap();
        let id_column =
            lp.column("_atom_site.id").ok_or_else(|| refused("mmCIF has no atom_site.id; give every atom an ID"))?;
        let mut cursor = lp.cursor();
        let mut order = Vec::new();
        while let Some(row) = cursor.next_row() {
            order.push(
                row[id_column].as_u32().ok_or_else(|| refused("mmCIF has an invalid atom ID; use positive integers"))?
                    as usize,
            );
        }
        let (pdb, _) = pdbtbx::ReadOptions::new()
            .set_format(pdbtbx::Format::Mmcif)
            .set_level(pdbtbx::StrictnessLevel::Loose)
            .read_raw(BufReader::new(Cursor::new(text)))
            .map_err(|errors| {
                refused(format!("mmCIF could not be read: {errors:?}; repair the reported atom_site fields"))
            })?;
        let atoms: BTreeMap<_, _> = pdb.atoms().map(|atom| (atom.serial_number(), atom)).collect();
        let mut ids = Vec::new();
        let mut keys = Vec::new();
        let mut xyz = Vec::new();
        for serial in order {
            let atom = atoms.get(&serial).ok_or_else(|| {
                refused(format!("mmCIF atom ID {serial} could not be read; repair its atom_site row"))
            })?;
            let symbol =
                atom.element().ok_or_else(|| refused("mmCIF atom has no element; add atom_site.type_symbol"))?.symbol();
            keys.push(symbol_key(symbol.as_bytes())?);
            ids.push(atom.serial_number() as i64);
            xyz.extend([atom.x(), atom.y(), atom.z()]);
        }
        let cell = Cell {
            lattice: match self.cell {
                Some(m) => [m[..3].try_into().unwrap(), m[3..6].try_into().unwrap(), m[6..].try_into().unwrap()],
                None => super::molecular_box(&xyz),
            },
            origin: [0.0; 3],
            periodic: [self.cell.is_some(); 3],
        };
        Ok((Structure { sites: sites_of(&keys, xyz)?, cell, bonds: None }, ids))
    }
}
