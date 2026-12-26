//! Existing stream wire format primitives.
use cavitas_core::Result;
pub fn header(magic: &[u8; 4], values: &[usize]) -> Vec<u8> {
    let mut b = magic.to_vec();
    for &v in values {
        b.extend((v as u32).to_le_bytes());
    }
    b
}
pub fn f32s(out: &mut Vec<u8>, values: impl Iterator<Item = f64>) {
    for v in values {
        out.extend((v as f32).to_le_bytes());
    }
}
/// A resource's bytes as they are kept and sent: gzipped, or in a browser, where they go from one part of the page's
/// memory to another, as they are.
pub fn sent(bytes: Vec<u8>, level: i32, huffman: bool) -> Result<Vec<u8>> {
    #[cfg(not(target_arch = "wasm32"))]
    return crate::gzip::gzip(&bytes, level, huffman);
    #[cfg(target_arch = "wasm32")]
    return {
        let _ = (level, huffman);
        Ok(bytes)
    };
}
pub fn quantize(value: f64, low: f64, high: f64) -> u16 {
    ((value - low) / (high - low).max(1e-6) * 65535.0).round_ties_even().clamp(0.0, 65535.0) as u16
}
