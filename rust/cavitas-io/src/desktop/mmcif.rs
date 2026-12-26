//! PDBx/mmCIF: the lexer indexes each model's rows, and a frame reads its own.
use super::{
    atomic::{capitalize, element_from_atom_name_in_residue, symbol_to_atomic_num},
    cell::cell_params_to_matrix,
    cif_lex::{Document, RowCursor, Value},
    pdb::DUMMY,
    residues::{Gatherer, Row, Span},
    ParsedStructure,
};
use crate::{text::refused, Bytes, Structure};
use cavitas_core::Result;
use std::{collections::BTreeMap, ops::Range};

pub struct Mmcif {
    bytes: Bytes,
    columns: Columns,
    models: Vec<Vec<Range<usize>>>,
    cell: Option<[f64; 9]>,
    helices: Vec<[Place; 2]>,
    strands: Vec<[Place; 2]>,
}

/// A residue as a record names it: chain, number, insertion code.
type Place = (String, i32, String);

/// Where a row holds each value; what the author calls a chain, a residue and an atom comes before the label.
struct Columns {
    count: usize,
    id: usize,
    place: [usize; 3],
    symbol: Option<usize>,
    chain: Option<usize>,
    number: Option<usize>,
    insertion: Option<usize>,
    name: Option<usize>,
    atom: Option<usize>,
    alternate: Option<usize>,
    group: Option<usize>,
    b: Option<usize>,
}

fn said<'a>(row: &[Value<'a>], column: Option<usize>) -> &'a str {
    column.and_then(|at| row[at].get()).unwrap_or("")
}

/// The ranges a category gives by `begin` and `end` residues, as a loop or as single items; `kept` says which of its rows.
fn ranges(doc: &Document, category: &str, begin: &str, end: &str, kept: impl Fn(&dyn Fn(&str) -> String) -> bool) -> Vec<[Place; 2]> {
    let mut found = Vec::new();
    let mut take = |value: &dyn Fn(&str) -> String| {
        let place = |side: &str| {
            let either = |item: &str| {
                let own = value(&format!("{side}_auth_{item}"));
                if own.is_empty() { value(&format!("{side}_label_{item}")) } else { own }
            };
            Some((either("asym_id"), either("seq_id").parse().ok()?, value(&format!("pdbx_{side}_PDB_ins_code"))))
        };
        if kept(value) {
            if let (Some(first), Some(last)) = (place(begin), place(end)) {
                found.push([first, last]);
            }
        }
    };
    if let Some(listed) = doc.loops().find(|listed| listed.has_tag_prefix(category)) {
        for row in listed.rows() {
            take(&|item| said(&row, listed.column(&format!("{category}{item}"))).to_string());
        }
    } else {
        take(&|item| doc.value(&format!("{category}{item}")).and_then(|value| value.get()).unwrap_or("").to_string());
    }
    found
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
        let column = |item: &str| lp.column(&format!("_atom_site.{item}"));
        let need = |item: &str| column(item).ok_or_else(|| refused(format!("mmCIF has no atom_site.{item}; give every atom an ID and x, y and z")));
        let columns = Columns {
            count: lp.tags.len(),
            id: need("id")?,
            place: [need("Cartn_x")?, need("Cartn_y")?, need("Cartn_z")?],
            symbol: column("type_symbol"),
            chain: column("auth_asym_id").or(column("label_asym_id")),
            number: column("auth_seq_id").or(column("label_seq_id")),
            insertion: column("pdbx_PDB_ins_code"),
            name: column("auth_comp_id").or(column("label_comp_id")),
            atom: column("auth_atom_id").or(column("label_atom_id")),
            alternate: column("label_alt_id"),
            group: column("group_PDB"),
            b: column("B_iso_or_equiv"),
        };
        let model_of = column("pdbx_PDB_model_num");
        let at = |value: &Value| value.text.as_ptr() as usize - text.as_ptr() as usize;
        let mut cursor = lp.cursor();
        let mut spans = BTreeMap::<u32, Vec<Range<usize>>>::new();
        let mut previous = None;
        while let Some(row) = cursor.next_row() {
            let model = model_of.and_then(|c| row[c].as_u32()).unwrap_or(1);
            let (first, last) = (&row[0], row.last().unwrap());
            let end = at(last) + last.text.len() + usize::from(last.quoted);
            if previous != Some(model) {
                spans.entry(model).or_default().push(at(first) - usize::from(first.quoted)..end);
                previous = Some(model);
            }
            spans.get_mut(&model).unwrap().last_mut().unwrap().end = end;
        }
        if spans.is_empty() {
            return Err(refused("mmCIF contains no complete atom rows; repair atom_site data"));
        }
        let names = ["length_a", "length_b", "length_c", "angle_alpha", "angle_beta", "angle_gamma"];
        let parameters: Option<Vec<_>> =
            names.iter().map(|s| doc.value(&format!("_cell.{s}")).and_then(|v| v.as_f64())).collect();
        // A cube of 1 Å stands for no cell, as in a PDB file.
        let cell = parameters.filter(|p| p[..] != [1.0, 1.0, 1.0, 90.0, 90.0, 90.0]).map(|p| cell_params_to_matrix(p[0], p[1], p[2], p[3], p[4], p[5]));
        let of_kind = |kind: &'static str| move |value: &dyn Fn(&str) -> String| value("conf_type_id").starts_with(kind);
        let helices = ranges(&doc, "_struct_conf.", "beg", "end", of_kind("HELX"));
        let mut strands = ranges(&doc, "_struct_sheet_range.", "beg", "end", |_| true);
        strands.extend(ranges(&doc, "_struct_conf.", "beg", "end", of_kind("STRN")));
        let models = spans.into_values().collect();
        Ok(Self { bytes, columns, models, cell, helices, strands })
    }
    pub fn ranges(&self) -> Vec<(usize, usize)> {
        self.models.iter().map(|m| (m.first().unwrap().start, m.last().unwrap().end)).collect()
    }
    pub fn read(&self, frame: usize) -> Result<(Structure, Vec<i64>)> {
        let spans = self.models.get(frame).ok_or_else(|| refused("mmCIF model outside run; use its frame count"))?;
        let text = std::str::from_utf8((*self.bytes).as_ref()).map_err(|_| refused("mmCIF text is invalid; save UTF-8"))?;
        let columns = &self.columns;
        let mut ids = Vec::new();
        let mut parsed = ParsedStructure { box_matrix: self.cell, ..Default::default() };
        let mut residues = Gatherer::default();
        for span in spans {
            let mut rows = RowCursor::over(text, span.clone(), columns.count);
            while let Some(row) = rows.next_row() {
                let id = row[columns.id].as_u32().ok_or_else(|| refused("mmCIF has an invalid atom ID; use positive integers"))?;
                for at in columns.place {
                    parsed.positions.push(row[at].as_f64().ok_or_else(|| refused(format!("mmCIF atom ID {id} has no coordinates; repair its atom_site row")))?);
                }
                let (atom, name) = (said(row, columns.atom), said(row, columns.name));
                parsed.elements.push(match said(row, columns.symbol) {
                    "X" => DUMMY,
                    "D" | "T" => 1,
                    symbol => match symbol_to_atomic_num(&capitalize(symbol)) {
                        0 => element_from_atom_name_in_residue(atom, name),
                        known => known,
                    },
                });
                if parsed.elements.last() == Some(&0) {
                    return Err(refused(format!("mmCIF atom ID {id} has no element; add atom_site.type_symbol")));
                }
                ids.push(id.into());
                residues.push(Row {
                    chain: said(row, columns.chain),
                    number: said(row, columns.number).parse().unwrap_or(0),
                    insertion: said(row, columns.insertion),
                    name,
                    hetero: said(row, columns.group) == "HETATM",
                    atom,
                    alternate: said(row, columns.alternate),
                    b: columns.b.and_then(|at| row[at].as_f64()).unwrap_or(0.0) as f32,
                });
            }
        }
        parsed.n_atoms = ids.len();
        let mut structure = super::structure(parsed)?;
        fn spans_of(places: &[[Place; 2]]) -> Vec<Span<'_>> {
            places.iter().map(|ends| [0, 1].map(|end| (ends[end].0.as_str(), ends[end].1, ends[end].2.as_str()))).collect()
        }
        structure.sites.residues = residues.finish(&spans_of(&self.helices), &spans_of(&self.strands));
        Ok((structure, ids))
    }
}
