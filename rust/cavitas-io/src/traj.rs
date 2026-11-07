//! ASE's trajectory (`.traj`), read in place (user, 2026-11-06: "Add traj support").
//!
//! A `.traj` is ASE's ULM container: a 24-byte header (`- of Ulm` and the tag `ASE-Trajectory`), the version, the
//! number of items and where their offsets stand, then per frame a JSON record naming its arrays by
//! `[shape, dtype, byte offset]`. The atomic numbers and periodic flags are written with the first frame and again only
//! when they change; the cell is a list in every frame; a frame's calculator results sit under `calculator.`. Opening
//! the file reads every frame's record, never its positions; a frame's positions are read when asked for.

use cavitas_core::{Cell, FrameProperties, FrameSource, Result};
use serde_json::Value;

use crate::source::Bytes;
use crate::structure::{sites_of, symbol_key, Structure};
use crate::text::refused;

const MAGIC: &[u8] = b"- of Ulm";
const TAG: &str = "ASE-Trajectory";

/// Where an array of `count` numbers lies in the file and how each is stored.
#[derive(Clone, Copy, Debug)]
struct Array {
    offset: usize,
    count: usize,
    kind: Kind,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    F64,
    F32,
    I64,
    I32,
}

impl Kind {
    fn size(self) -> usize {
        match self {
            Kind::F64 | Kind::I64 => 8,
            Kind::F32 | Kind::I32 => 4,
        }
    }
}

/// A calculator result: an array stored in the file, or numbers written in the record itself (ASE writes a stress so).
#[derive(Debug)]
enum Numbers {
    Stored(Array),
    Inline(Vec<f64>),
}

impl Numbers {
    fn count(&self) -> usize {
        match self {
            Numbers::Stored(array) => array.count,
            Numbers::Inline(values) => values.len(),
        }
    }

    fn values(&self, data: &[u8]) -> Vec<f64> {
        match self {
            Numbers::Stored(array) => {
                let mut out = vec![0.0; array.count];
                floats(data, *array, &mut out);
                out
            }
            Numbers::Inline(values) => values.clone(),
        }
    }
}

/// The calculator's `key`, stored (`key.`) or inline (`key`, a list of numbers or of rows of them).
fn result(calculator: Option<&Value>, key: &str, data: &[u8], name: &str) -> Result<Option<Numbers>> {
    let Some(calculator) = calculator else { return Ok(None) };
    if let Some(entry) = calculator.get(format!("{key}.")) {
        return Ok(Some(Numbers::Stored(array(entry, data, key, name)?)));
    }
    let Some(listed) = calculator.get(key).and_then(Value::as_array) else { return Ok(None) };
    let mut values = Vec::new();
    for item in listed {
        match item {
            Value::Array(row) => values.extend(row.iter().filter_map(Value::as_f64)),
            other => values.extend(other.as_f64()),
        }
    }
    Ok(Some(Numbers::Inline(values)))
}

struct Frame {
    positions: Array,
    cell: Cell,
    energy: Option<f64>,
    forces: Option<Numbers>,
    stress: Option<Numbers>,
}

pub struct Traj {
    bytes: Bytes,
    frames: Vec<Frame>,
    numbers: Vec<i64>,
    /// Where each frame's record starts.
    starts: Vec<usize>,
}

fn int_at(data: &[u8], at: usize, name: &str) -> Result<i64> {
    data.get(at..at + 8)
        .map(|bytes| i64::from_le_bytes(bytes.try_into().unwrap()))
        .ok_or_else(|| refused(format!("{name} ends inside its header; the file is cut short")))
}

fn index(value: i64, name: &str) -> Result<usize> {
    usize::try_from(value).map_err(|_| refused(format!("{name}: a negative offset or count; the file is damaged")))
}

/// The `[shape, dtype, offset]` an array is named by, checked against the file's length.
fn array(entry: &Value, data: &[u8], what: &str, name: &str) -> Result<Array> {
    let spec = entry.get("ndarray").and_then(Value::as_array).filter(|spec| spec.len() == 3);
    let bad = || refused(format!("{name}: its {what} is not an array record; the file is damaged"));
    let spec = spec.ok_or_else(bad)?;
    let count = spec[0].as_array().ok_or_else(bad)?.iter().map(|dim| dim.as_u64().map(|dim| dim as usize)).product::<Option<usize>>();
    let kind = match spec[1].as_str() {
        Some("float64") => Kind::F64,
        Some("float32") => Kind::F32,
        Some("int64") => Kind::I64,
        Some("int32") => Kind::I32,
        other => return Err(refused(format!("{name}: its {what} is stored as {other:?}, which is not a number type cavitas reads"))),
    };
    let found = Array { offset: spec[2].as_u64().ok_or_else(bad)? as usize, count: count.ok_or_else(bad)?, kind };
    if found.offset.checked_add(found.count * kind.size()).is_none_or(|end| end > data.len()) {
        return Err(refused(format!("{name}: its {what} runs past the end of the file; the file is cut short")));
    }
    Ok(found)
}

fn floats(data: &[u8], array: Array, out: &mut [f64]) {
    let bytes = &data[array.offset..array.offset + array.count * array.kind.size()];
    match array.kind {
        Kind::F64 => out.iter_mut().zip(bytes.chunks_exact(8)).for_each(|(slot, raw)| *slot = f64::from_le_bytes(raw.try_into().unwrap())),
        Kind::F32 => out.iter_mut().zip(bytes.chunks_exact(4)).for_each(|(slot, raw)| *slot = f32::from_le_bytes(raw.try_into().unwrap()) as f64),
        Kind::I64 => out.iter_mut().zip(bytes.chunks_exact(8)).for_each(|(slot, raw)| *slot = i64::from_le_bytes(raw.try_into().unwrap()) as f64),
        Kind::I32 => out.iter_mut().zip(bytes.chunks_exact(4)).for_each(|(slot, raw)| *slot = i32::from_le_bytes(raw.try_into().unwrap()) as f64),
    }
}

fn integers(data: &[u8], array: Array) -> Vec<i64> {
    let mut out = vec![0.0; array.count];
    floats(data, array, &mut out);
    out.into_iter().map(|value| value as i64).collect()
}

fn cell_of(record: &Value, pbc: [bool; 3], name: &str, frame: usize) -> Result<Cell> {
    let rows = record.get("cell").and_then(Value::as_array).filter(|rows| rows.len() == 3);
    let bad = || refused(format!("{name}: frame {frame} has no 3 x 3 cell; the file is damaged"));
    let mut lattice = [[0.0; 3]; 3];
    for (row, values) in lattice.iter_mut().zip(rows.ok_or_else(bad)?) {
        let values = values.as_array().filter(|values| values.len() == 3).ok_or_else(bad)?;
        for (slot, value) in row.iter_mut().zip(values) {
            *slot = value.as_f64().ok_or_else(bad)?;
        }
    }
    Ok(Cell { lattice, origin: [0.0; 3], periodic: pbc })
}

fn pbc_of(record: &Value) -> Option<[bool; 3]> {
    let flags = record.get("pbc")?.as_array()?;
    match flags.as_slice() {
        [a, b, c] => Some([a.as_bool()?, b.as_bool()?, c.as_bool()?]),
        _ => None,
    }
}

impl Traj {
    pub fn open(bytes: Bytes, name: &str) -> Result<Self> {
        let data = (*bytes).as_ref();
        if data.get(..8) != Some(MAGIC) {
            return Err(refused(format!("{name} is not an ASE trajectory: it does not start with ASE's ULM header")));
        }
        let tag = String::from_utf8_lossy(data.get(8..24).unwrap_or_default()).trim_end().to_owned();
        if tag != TAG {
            return Err(refused(format!("{name} is an ASE ULM file tagged {tag:?}, not an ASE trajectory")));
        }
        let items = index(int_at(data, 32, name)?, name)?;
        let table = index(int_at(data, 40, name)?, name)?;
        if items == 0 {
            return Err(refused(format!("{name} holds no frames")));
        }
        let mut frames = Vec::with_capacity(items);
        let mut starts = Vec::with_capacity(items);
        let mut numbers: Vec<i64> = Vec::new();
        let mut pbc = [true; 3];
        for frame in 0..items {
            let at = index(int_at(data, table + 8 * frame, name)?, name)?;
            starts.push(at);
            let size = index(int_at(data, at, name)?, name)?;
            let text = data.get(at + 8..at + 8 + size).ok_or_else(|| refused(format!("{name}: frame {frame} is cut short")))?;
            let record: Value = serde_json::from_slice(text).map_err(|error| refused(format!("{name}: frame {frame}'s record is not JSON: {error}")))?;
            if record.get("_little_endian") == Some(&Value::Bool(false)) {
                return Err(refused(format!("{name} was written big-endian; rewrite it with ASE on this machine")));
            }
            pbc = pbc_of(&record).unwrap_or(pbc);
            if let Some(entry) = record.get("numbers.") {
                let read = integers(data, array(entry, data, "atomic numbers", name)?);
                if frame > 0 && read != numbers {
                    return Err(refused(format!(
                        "{name} changes its atoms at frame {frame}; one trajectory's frames keep the same atoms in the same order"
                    )));
                }
                numbers = read;
            } else if frame == 0 {
                return Err(refused(format!("{name}: its first frame names no atomic numbers; the file is damaged")));
            }
            let positions = array(record.get("positions.").unwrap_or(&Value::Null), data, "positions", name)?;
            if positions.count != 3 * numbers.len() {
                return Err(refused(format!("{name}: frame {frame} has {} positions for {} atoms", positions.count / 3, numbers.len())));
            }
            let calculator = record.get("calculator.");
            let forces = result(calculator, "forces", data, name)?;
            let stress = result(calculator, "stress", data, name)?;
            frames.push(Frame {
                positions,
                cell: cell_of(&record, pbc, name, frame)?,
                energy: calculator.and_then(|calculator| calculator.get("energy")).and_then(Value::as_f64),
                forces: forces.filter(|forces| forces.count() == positions.count),
                stress: stress.filter(|stress| stress.count() == 6 || stress.count() == 9),
            });
        }
        Ok(Traj { bytes, frames, numbers, starts })
    }

    pub fn starts(&self) -> &[usize] {
        &self.starts
    }

    /// Each site's element symbol.
    pub fn symbols(&self) -> Result<Vec<&'static str>> {
        self.numbers
            .iter()
            .map(|&number| {
                usize::try_from(number)
                    .ok()
                    .and_then(|number| crate::elements::SYMBOLS.get(number).copied())
                    .filter(|symbol| !symbol.is_empty())
                    .ok_or_else(|| refused(format!("atomic number {number} is no element")))
            })
            .collect()
    }

    fn frame(&self, frame: usize) -> Result<&Frame> {
        self.frames.get(frame).ok_or_else(|| refused(format!("frame {frame} of a trajectory of {} frames", self.frames.len())))
    }
}

impl FrameSource for Traj {
    fn frames(&self) -> usize {
        self.frames.len()
    }

    fn sites(&self) -> usize {
        self.numbers.len()
    }

    fn cell(&self) -> &Cell {
        &self.frames[0].cell
    }

    fn cell_at(&self, frame: usize) -> Result<Cell> {
        Ok(self.frame(frame)?.cell.clone())
    }

    fn read(&self, frame: usize, out: &mut [f64]) -> Result<()> {
        floats((*self.bytes).as_ref(), self.frame(frame)?.positions, out);
        Ok(())
    }

    fn properties(&self, frame: usize) -> Result<FrameProperties> {
        let data = (*self.bytes).as_ref();
        let read = self.frame(frame)?;
        let forces = read.forces.as_ref().map(|forces| forces.values(data));
        let stress = read.stress.as_ref().map(|stress| {
            let mut values = [0.0; 9];
            let read = stress.values(data);
            values[..read.len()].copy_from_slice(&read);
            match read.len() {
                // ASE's Voigt order: xx, yy, zz, yz, xz, xy.
                6 => [values[0], values[5], values[4], values[5], values[1], values[3], values[4], values[3], values[2]],
                _ => values,
            }
        });
        Ok(FrameProperties { energy: read.energy, forces, stress })
    }
}

/// The first frame as a structure.
pub fn read_structure(bytes: Bytes, name: &str) -> Result<Structure> {
    let file = Traj::open(bytes, name)?;
    let mut cartesian = vec![0.0; 3 * file.sites()];
    file.read(0, &mut cartesian)?;
    let keys: Vec<u64> = file.symbols()?.iter().map(|symbol| symbol_key(symbol.as_bytes())).collect::<Result<_>>()?;
    Ok(Structure { sites: sites_of(&keys, cartesian)?, cell: file.cell().clone(), bonds: None })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::source::owned;

    /// A `.traj` laid out as ASE writes one: per frame its arrays, 8-byte aligned, then its JSON record, then the
    /// offset table. `frames` gives each frame's positions, its cell's diagonal, and whether it repeats the numbers.
    pub(crate) fn written(numbers: &[i64], frames: &[(Vec<f64>, f64, bool)], energy: bool) -> Vec<u8> {
        let mut data = Vec::new();
        data.extend_from_slice(b"- of Ulm");
        data.extend_from_slice(format!("{TAG:16}").as_bytes());
        data.extend_from_slice(&3i64.to_le_bytes());
        data.extend_from_slice(&(frames.len() as i64).to_le_bytes());
        data.extend_from_slice(&0i64.to_le_bytes());
        let mut offsets = Vec::new();
        for (frame, (positions, side, repeat)) in frames.iter().enumerate() {
            let mut record = serde_json::json!({
                "pbc": [true, true, true],
                "cell": [[side, 0.0, 0.0], [0.0, *side, 0.0], [0.0, 0.0, *side]],
            });
            if frame == 0 || *repeat {
                record["numbers."] = serde_json::json!({"ndarray": [[numbers.len()], "int64", data.len()]});
                numbers.iter().for_each(|number| data.extend_from_slice(&number.to_le_bytes()));
            }
            record["positions."] = serde_json::json!({"ndarray": [[numbers.len(), 3], "float64", data.len()]});
            positions.iter().for_each(|value| data.extend_from_slice(&value.to_le_bytes()));
            if energy {
                let forces = data.len();
                positions.iter().for_each(|value| data.extend_from_slice(&(-value).to_le_bytes()));
                // As ASE writes them: forces stored as an array, the stress as a list in the record.
                record["calculator."] = serde_json::json!({
                    "name": "unknown", "energy": -1.5 - frame as f64,
                    "forces.": {"ndarray": [[numbers.len(), 3], "float64", forces]},
                    "stress": [1.0, 2.0, 3.0, 4.0, 5.0, 6.0],
                });
            }
            let text = record.to_string().into_bytes();
            offsets.push(data.len() as i64);
            data.extend_from_slice(&(text.len() as i64).to_le_bytes());
            data.extend_from_slice(&text);
            while data.len() % 8 != 0 {
                data.push(0);
            }
        }
        let table = data.len() as i64;
        data[40..48].copy_from_slice(&table.to_le_bytes());
        offsets.iter().for_each(|offset| data.extend_from_slice(&offset.to_le_bytes()));
        data
    }

    fn run() -> Vec<u8> {
        written(&[13, 8], &[(vec![0.0, 0.0, 0.0, 1.0, 1.0, 1.0], 9.0, false), (vec![0.5, 0.0, 0.0, 1.0, 1.5, 1.0], 9.5, false)], true)
    }

    #[test]
    fn frames_cells_and_results_are_read_as_written() {
        let file = Traj::open(owned(run()), "md.traj").unwrap();
        assert_eq!((file.frames(), file.sites()), (2, 2));
        let mut out = [0.0; 6];
        file.read(1, &mut out).unwrap();
        assert_eq!(out, [0.5, 0.0, 0.0, 1.0, 1.5, 1.0]);
        assert_eq!(file.cell_at(1).unwrap().lattice[1][1], 9.5);
        assert_eq!(file.cell().lattice[0][0], 9.0);
        let computed = file.properties(1).unwrap();
        assert_eq!(computed.energy, Some(-2.5));
        assert_eq!(computed.forces.unwrap()[4], -1.5);
        assert_eq!(computed.stress.unwrap(), [1.0, 6.0, 5.0, 6.0, 2.0, 4.0, 5.0, 4.0, 3.0]);
        let first = read_structure(owned(run()), "md.traj").unwrap();
        assert_eq!(first.sites.symbols, vec!["Al", "O"]);
    }

    #[test]
    fn changed_atoms_and_other_files_are_refused() {
        let changed = written(&[13, 8], &[(vec![0.0; 6], 9.0, false), (vec![0.0; 6], 9.0, true)], false);
        assert!(Traj::open(owned(changed), "same.traj").is_ok(), "the same numbers written again are the same atoms");
        let mut data = run();
        data[0] = b'#';
        assert!(Traj::open(owned(data), "md.traj").err().unwrap().to_string().contains("not an ASE trajectory"));
        let cut = run()[..200].to_vec();
        assert!(Traj::open(owned(cut), "md.traj").is_err());
    }
}
