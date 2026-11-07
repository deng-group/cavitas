//! Lines and fields of a text file, read as Python reads them: `bytes.split()` for fields, `float()`
//! for numbers, `readline()` for lines. Long runs of lines are parsed in parallel pieces.

use cavitas_core::{Error, Result};

use crate::parallel;

/// The bytes `bytes.split()` and `bytes.strip()` treat as whitespace.
pub fn is_space(byte: u8) -> bool {
    matches!(byte, b' ' | b'\t' | b'\n' | b'\r' | 0x0b | 0x0c)
}

/// A line's whitespace-separated fields.
pub fn fields(line: &[u8]) -> impl Iterator<Item = &[u8]> {
    line.split(|&byte| is_space(byte)).filter(|field| !field.is_empty())
}

/// The first 32 fields of a line, held without allocating.
pub struct Fields<'a> {
    parts: [&'a [u8]; 32],
    count: usize,
}

impl<'a> Fields<'a> {
    pub fn of(line: &'a [u8]) -> Self {
        let mut parts: [&[u8]; 32] = [&[]; 32];
        let mut count = 0;
        for (slot, field) in parts.iter_mut().zip(fields(line)) {
            *slot = field;
            count += 1;
        }
        Fields { parts, count }
    }

    pub fn get(&self, at: usize) -> Option<&'a [u8]> {
        self.parts[..self.count].get(at).copied()
    }

    pub fn len(&self) -> usize {
        self.count
    }

    pub fn is_empty(&self) -> bool {
        self.count == 0
    }
}

pub fn is_blank(line: &[u8]) -> bool {
    line.iter().all(|&byte| is_space(byte))
}

/// A field as Python's `float()` reads it: correctly rounded, so the same text gives the same bits.
pub fn number(field: &[u8]) -> Option<f64> {
    fast_float2::parse(field).ok()
}

/// A field as Python's `int()` reads it: an optional sign and decimal digits.
pub fn integer(field: &[u8]) -> Option<i64> {
    std::str::from_utf8(field).ok()?.parse().ok()
}

/// The line starting at `start`, without its newline, and where the next line starts.
pub fn line_at(bytes: &[u8], start: usize) -> (&[u8], usize) {
    let start = start.min(bytes.len());
    match memchr::memchr(b'\n', &bytes[start..]) {
        Some(at) => (&bytes[start..start + at], start + at + 1),
        None => (&bytes[start..], bytes.len()),
    }
}

pub fn refused(message: impl Into<String>) -> Error {
    Error::Refused(message.into())
}

fn newlines(bytes: &[u8]) -> usize {
    bytes.iter().filter(|&&byte| byte == b'\n').count()
}

/// `bytes` cut into pieces for parallel work, each with how many newlines precede it.
struct Pieces {
    bounds: Vec<usize>,
    newlines_before: Vec<usize>,
}

impl Pieces {
    fn of(bytes: &[u8]) -> Self {
        let count = parallel::pieces(bytes.len(), 1 << 20);
        let bounds: Vec<usize> = (0..=count).map(|piece| piece * bytes.len() / count).collect();
        let counts = parallel::map(count, |piece| newlines(&bytes[bounds[piece]..bounds[piece + 1]]));
        let mut newlines_before = Vec::with_capacity(count + 1);
        let mut total = 0;
        for piece_count in counts {
            newlines_before.push(total);
            total += piece_count;
        }
        newlines_before.push(total);
        Pieces { bounds, newlines_before }
    }

    fn count(&self) -> usize {
        self.bounds.len() - 1
    }

    /// The index of the first line starting at or after the start of `piece`.
    fn first_line(&self, bytes: &[u8], piece: usize) -> usize {
        let at = self.bounds[piece];
        let starts_line = at == 0 || at == bytes.len() || bytes[at - 1] == b'\n';
        self.newlines_before[piece] + usize::from(!starts_line)
    }

    /// Where the first line starting at or after the start of `piece` begins.
    fn first_line_start(&self, bytes: &[u8], piece: usize) -> usize {
        let at = self.bounds[piece];
        if at == 0 || bytes[at - 1] == b'\n' {
            return at;
        }
        memchr::memchr(b'\n', &bytes[at..]).map_or(bytes.len(), |found| at + found + 1)
    }
}

/// How many lines `bytes` holds, a last line without a newline counted.
fn line_count(bytes: &[u8], pieces: &Pieces) -> usize {
    let complete = *pieces.newlines_before.last().unwrap_or(&0);
    complete + usize::from(bytes.last().is_some_and(|&byte| byte != b'\n'))
}

/// Parses the first `rows` lines of `lines` into `out`, `width` values a line, in parallel.
///
/// `parse(offset, line, slot)` reads one line, found at byte `offset` of `lines`, into its slot.
pub fn parse_rows<T: Send>(
    lines: &[u8],
    rows: usize,
    width: usize,
    out: &mut [T],
    parse: impl Fn(usize, &[u8], &mut [T]) -> Result<()> + Sync + Send,
) -> Result<()> {
    assert_eq!(out.len(), rows * width, "one slot of {width} values for each of {rows} lines");
    let pieces = Pieces::of(lines);
    if line_count(lines, &pieces) < rows {
        return Err(refused(format!("the file ends {} lines short of a frame", rows - line_count(lines, &pieces))));
    }
    let owned: Vec<(usize, usize)> = (0..pieces.count())
        .map(|piece| {
            let first = pieces.first_line(lines, piece).min(rows);
            let next = if piece + 1 == pieces.count() { rows } else { pieces.first_line(lines, piece + 1).min(rows) };
            (first, next)
        })
        .collect();
    let mut rest = out;
    let mut work = Vec::with_capacity(owned.len());
    for (piece, &(first, next)) in owned.iter().enumerate() {
        let (slot, tail) = rest.split_at_mut((next - first) * width);
        rest = tail;
        work.push((piece, slot));
    }
    let outcomes = parallel::each_slot(work, |piece, slot: &mut [T]| {
        let mut start = pieces.first_line_start(lines, piece);
        for row in slot.chunks_mut(width.max(1)) {
            let (line, next) = line_at(lines, start);
            parse(start, line, row)?;
            start = next;
        }
        Ok(())
    });
    outcomes.into_iter().collect()
}

/// Where each of the first `rows` lines of `lines` starts.
pub fn line_starts(lines: &[u8], rows: usize) -> Result<Vec<usize>> {
    let mut starts = vec![0usize; rows];
    parse_rows(lines, rows, 1, &mut starts, |offset, _line, slot| {
        slot[0] = offset;
        Ok(())
    })?;
    Ok(starts)
}

/// Where lines `0, period, 2 * period, ...` of `bytes` start, found in parallel: the frame starts
/// of a file whose frames all hold `period` lines.
pub fn periodic_line_starts(bytes: &[u8], period: usize) -> Vec<usize> {
    let pieces = Pieces::of(bytes);
    let found = parallel::map(pieces.count(), |piece| {
        let (from, to) = (pieces.bounds[piece], pieces.bounds[piece + 1]);
        let mut line = pieces.newlines_before[piece];
        let mut starts = Vec::new();
        if from == 0 && !bytes.is_empty() {
            starts.push(0);
        }
        for at in memchr::memchr_iter(b'\n', &bytes[from..to]) {
            line += 1;
            let start = from + at + 1;
            if line % period == 0 && start < bytes.len() {
                starts.push(start);
            }
        }
        starts
    });
    found.concat()
}

/// Where line `index` of `bytes` starts, or `None` past the last line. The search widens from a
/// window of about 64 bytes a line, so the start of a long file is found without counting all of it.
pub fn nth_line_start(bytes: &[u8], index: usize) -> Option<usize> {
    let mut window = index.saturating_mul(64).max(1 << 16);
    while window < bytes.len() {
        if let Some(found) = nth_line_start_within(&bytes[..window], index) {
            return Some(found);
        }
        window = window.saturating_mul(4);
    }
    nth_line_start_within(bytes, index)
}

fn nth_line_start_within(bytes: &[u8], index: usize) -> Option<usize> {
    if index == 0 {
        return Some(0);
    }
    let pieces = Pieces::of(bytes);
    let piece = (0..pieces.count()).find(|&piece| pieces.newlines_before[piece + 1] >= index)?;
    let from = pieces.bounds[piece];
    let wanted = index - pieces.newlines_before[piece];
    let at = memchr::memchr_iter(b'\n', &bytes[from..]).nth(wanted - 1)?;
    Some(from + at + 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_read_as_python_float_reads_them() {
        for (text, value) in [
            ("1.0", 1.0f64),
            ("-0.00000000", -0.0),
            (".5", 0.5),
            ("5.", 5.0),
            ("+2.5e-3", 2.5e-3),
            ("1E5", 1e5),
            ("0.1", 0.1),
            ("2.86192500", 2.861925),
            ("8.58577500", 8.585775),
        ] {
            let read = number(text.as_bytes()).unwrap();
            assert_eq!(read.to_bits(), value.to_bits(), "{text}");
        }
        assert!(number(b"inf").unwrap().is_infinite());
        assert!(number(b"nan").unwrap().is_nan());
        assert!(number(b"1.0.0").is_none());
        assert!(number(b"Al").is_none());
    }

    #[test]
    fn rows_parse_alike_in_one_piece_or_many() {
        let text: String = (0..50_000).map(|row| format!("{row} {}.25\n", row * 3)).collect();
        let mut out = vec![0.0; 2 * 49_999];
        parse_rows(text.as_bytes(), 49_999, 2, &mut out, |_, line, slot| {
            for (value, field) in slot.iter_mut().zip(fields(line)) {
                *value = number(field).unwrap();
            }
            Ok(())
        })
        .unwrap();
        assert_eq!(out[2 * 49_998], 49_998.0);
        assert_eq!(out[2 * 1234 + 1], 3702.25);
        assert_eq!(line_starts(text.as_bytes(), 3).unwrap(), vec![0, 7, 14]);
    }

    #[test]
    fn periodic_starts_and_nth_line() {
        let text: String = (0..90_000).map(|row| format!("{}\n", row % 3)).collect();
        let starts = periodic_line_starts(text.as_bytes(), 3);
        assert_eq!(starts.len(), 30_000);
        assert!(starts.iter().all(|&start| text.as_bytes()[start] == b'0'));
        assert_eq!(nth_line_start(text.as_bytes(), 4), Some(8));
        assert_eq!(nth_line_start(text.as_bytes(), 90_000), Some(180_000));
        assert_eq!(nth_line_start(text.as_bytes(), 90_001), None);
    }
}
