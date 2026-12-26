//! A zip's list of files and their bytes. Read here rather than by a library because an installer must see what a library
//! hides: a name listed twice, a name as it was written, and a file longer than its own list says.
use crate::{refused, Result};
use flate2::{read::DeflateDecoder, Crc};
use std::io::Read;

pub struct Entry {
    pub name: String,
    pub size: u64,
    pub link: bool,
    pub encrypted: bool,
    method: u16,
    crc: u32,
    packed: usize,
    at: usize,
}

pub struct Zip {
    bytes: Vec<u8>,
    pub entries: Vec<Entry>,
}

const END: &[u8] = b"PK\x05\x06";
const LISTED: &[u8] = b"PK\x01\x02";
const FILE: &[u8] = b"PK\x03\x04";
const END_BYTES: usize = 22;
const LISTED_BYTES: usize = 46;
const FILE_BYTES: usize = 30;

fn u16_at(bytes: &[u8], at: usize) -> Option<usize> {
    Some(u16::from_le_bytes(bytes.get(at..at + 2)?.try_into().ok()?).into())
}
fn u32_at(bytes: &[u8], at: usize) -> Option<usize> {
    Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?) as usize)
}

impl Zip {
    pub fn read(bytes: Vec<u8>) -> Result<Zip> {
        match listed(&bytes) {
            Some(entries) => Ok(Zip { bytes, entries }),
            None => refused("this is not a zip archive"),
        }
    }

    /// A file's bytes, no more than the zip says it has.
    pub fn bytes_of(&self, entry: &Entry) -> Result<Vec<u8>> {
        match self.unpacked(entry) {
            Some(bytes) => Ok(bytes),
            None => refused(format!("the zip is damaged at \"{}\"", entry.name)),
        }
    }

    fn unpacked(&self, entry: &Entry) -> Option<Vec<u8>> {
        let header = self.bytes.get(entry.at..)?;
        if !header.starts_with(FILE) {
            return None;
        }
        let start = FILE_BYTES + u16_at(header, 26)? + u16_at(header, 28)?;
        let packed = header.get(start..start.checked_add(entry.packed)?)?;
        let mut bytes = Vec::new();
        match entry.method {
            0 => bytes.extend_from_slice(packed),
            8 => {
                DeflateDecoder::new(packed).take(entry.size + 1).read_to_end(&mut bytes).ok()?;
            }
            _ => return None,
        }
        let mut crc = Crc::new();
        crc.update(&bytes);
        (bytes.len() as u64 == entry.size && crc.sum() == entry.crc).then_some(bytes)
    }
}

/// The zip's own list, found from its end; `None` for bytes that are no zip.
fn listed(bytes: &[u8]) -> Option<Vec<Entry>> {
    let last = bytes.len().checked_sub(END_BYTES)?;
    let end = (last.saturating_sub(u16::MAX as usize)..=last).rev().find(|&at| bytes[at..].starts_with(END))?;
    let (count, length, from) = (u16_at(bytes, end + 10)?, u32_at(bytes, end + 12)?, u32_at(bytes, end + 16)?);
    let start = end.checked_sub(length)?;
    // Whatever stands before the zip moves every place in it.
    let before = start.checked_sub(from)?;
    let list = &bytes[start..end];
    let mut entries = Vec::new();
    let mut at = 0;
    for _ in 0..count {
        let entry = list.get(at..)?;
        if !entry.starts_with(LISTED) {
            return None;
        }
        let name_bytes = u16_at(entry, 28)?;
        let name = entry.get(LISTED_BYTES..LISTED_BYTES + name_bytes)?;
        let flags = u16_at(entry, 8)?;
        entries.push(Entry {
            name: String::from_utf8_lossy(name).into_owned(),
            size: u32_at(entry, 24)? as u64,
            link: (u32_at(entry, 38)? >> 16) & 0o170000 == 0o120000,
            encrypted: flags & 1 == 1,
            method: u16_at(entry, 10)? as u16,
            crc: u32_at(entry, 16)? as u32,
            packed: u32_at(entry, 20)?,
            at: before + u32_at(entry, 42)?,
        });
        at += LISTED_BYTES + name_bytes + u16_at(entry, 30)? + u16_at(entry, 32)?;
    }
    Some(entries)
}
