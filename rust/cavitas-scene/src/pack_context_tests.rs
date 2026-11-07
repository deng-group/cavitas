use super::*;
use std::io::Read;

fn bytes(block: &Value, pages: &Pages) -> Vec<u8> {
    let planar = if let Some(piece) = block["piece"].as_u64() {
        let mut raw = Vec::new();
        flate2::read::GzDecoder::new(pages.resources[&format!("scene/{piece}/0")].as_slice()).read_to_end(&mut raw).unwrap();
        raw
    } else {
        STANDARD.decode(block["chunks"][0].as_str().unwrap()).unwrap()
    };
    let width = if block["dtype"] == "f64" { 8 } else { 4 };
    let count = planar.len() / width;
    (0..count).flat_map(|i| (0..width).map(move |p| (i, p))).map(|(i, p)| planar[p * count + i]).collect()
}

#[test]
fn context_pages_preserve_every_bound_bit_and_alias_equal_columns() {
    // Values either side of a cell face must not be rounded to f32, and signed zero stays signed.
    let low: Vec<_> = (0..10000).map(|i| [i as f64 + 1e-9, -0.0, -1e-50]).collect();
    let high: Vec<_> = low.iter().map(|v| [v[0] + 2e-9, v[1], v[2]]).collect();
    let mut context = json!({"id":"reference","tracks":(0..10000).collect::<Vec<_>>(),
        "low":low,"high":high,"fractionalLow":low,"fractionalHigh":low,"units":[],"required":[]});
    let mut pages = Pages::default();
    pack_context(&mut context, &mut pages).unwrap();
    pages.seal().unwrap();
    assert_eq!(context["fractionalHigh"], "fractionalLow");
    for (name, expected) in [("low", &low), ("high", &high), ("fractionalLow", &low)] {
        let decoded: Vec<_> = bytes(&context[name], &pages).chunks_exact(8)
            .map(|v| f64::from_le_bytes(v.try_into().unwrap()).to_bits()).collect();
        assert_eq!(decoded, expected.iter().flatten().map(|v| v.to_bits()).collect::<Vec<_>>(), "{name}");
    }
    let tracks: Vec<_> = bytes(&context["tracks"], &pages).chunks_exact(4).map(|v| u32::from_le_bytes(v.try_into().unwrap())).collect();
    assert_eq!(tracks, (0..10000).collect::<Vec<_>>());
}
