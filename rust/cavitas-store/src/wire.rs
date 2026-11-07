//! Existing stream wire format primitives. zlib uses Python's level/strategy/header.
use cavitas_core::{Error, Result};
use libz_sys as z;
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
unsafe extern "C" fn allocate(_: z::voidpf, count: z::uInt, size: z::uInt) -> z::voidpf {
    libc::calloc(count as usize, size as usize)
}
unsafe extern "C" fn release(_: z::voidpf, p: z::voidpf) {
    libc::free(p);
}
pub fn gzip(bytes: &[u8], level: i32, huffman: bool) -> Result<Vec<u8>> {
    if bytes.len() > u32::MAX as usize {
        return Err(Error::Refused("resource exceeds zlib's 4 GiB input; use smaller stream groups".into()));
    }
    // SAFETY: zlib owns only its internal allocation; caller-owned input/output live through deflateEnd.
    unsafe {
        let mut stream = z::z_stream {
            next_in: std::ptr::null_mut(),
            avail_in: 0,
            total_in: 0,
            next_out: std::ptr::null_mut(),
            avail_out: 0,
            total_out: 0,
            msg: std::ptr::null_mut(),
            state: std::ptr::null_mut(),
            zalloc: allocate,
            zfree: release,
            opaque: std::ptr::null_mut(),
            data_type: 0,
            adler: 0,
            reserved: 0,
        };
        let init = z::deflateInit2_(
            &mut stream,
            level,
            z::Z_DEFLATED,
            31,
            8,
            if huffman { z::Z_HUFFMAN_ONLY } else { z::Z_DEFAULT_STRATEGY },
            z::zlibVersion(),
            std::mem::size_of::<z::z_stream>() as i32,
        );
        if init != z::Z_OK {
            return Err(Error::Refused(format!("zlib initialization failed ({init}); rebuild with a working zlib")));
        }
        let bound = z::deflateBound(&mut stream, bytes.len() as _) as usize;
        let mut output = vec![0u8; bound];
        stream.next_in = bytes.as_ptr() as *mut _;
        stream.avail_in = bytes.len() as _;
        stream.next_out = output.as_mut_ptr();
        stream.avail_out = output.len() as _;
        let status = z::deflate(&mut stream, z::Z_FINISH);
        let used = stream.total_out as usize;
        z::deflateEnd(&mut stream);
        if status != z::Z_STREAM_END {
            return Err(Error::Refused(format!("stream compression failed ({status}); rebuild the resource")));
        }
        output.truncate(used);
        // zlib writes its compile-time OS_CODE into the header (3 on Linux, 19 on macOS, 10 on Windows), so the
        // same deflate stream got a different byte 9 per build platform. The kernel's pieces carry 3; the header
        // has no FHCRC, so pinning it changes nothing else.
        output[9] = 3;
        Ok(output)
    }
}
pub fn quantize(value: f64, low: f64, high: f64) -> u16 {
    ((value - low) / (high - low).max(1e-6) * 65535.0).round_ties_even().clamp(0.0, 65535.0) as u16
}
