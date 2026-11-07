//! Data parallelism over independent pieces: rayon on a native build, one thread on `wasm32`.

#[cfg(not(target_arch = "wasm32"))]
use rayon::prelude::*;

/// `piece(i)` for every `i` below `count`, in order.
pub fn map<T: Send>(count: usize, piece: impl Fn(usize) -> T + Sync + Send) -> Vec<T> {
    #[cfg(not(target_arch = "wasm32"))]
    return (0..count).into_par_iter().map(piece).collect();
    #[cfg(target_arch = "wasm32")]
    return (0..count).map(piece).collect();
}

/// `piece(item, slot)` for every item paired with its own slot, the outcomes in order.
pub fn each_slot<T: Send, S: Send, R: Send>(items: Vec<(T, S)>, piece: impl Fn(T, S) -> R + Sync + Send) -> Vec<R> {
    #[cfg(not(target_arch = "wasm32"))]
    return items.into_par_iter().map(|(item, slot)| piece(item, slot)).collect();
    #[cfg(target_arch = "wasm32")]
    return items.into_iter().map(|(item, slot)| piece(item, slot)).collect();
}

/// How many pieces a job of `bytes` is cut into: enough to keep every thread busy, none smaller
/// than `floor` bytes.
pub fn pieces(bytes: usize, floor: usize) -> usize {
    #[cfg(not(target_arch = "wasm32"))]
    let threads = rayon::current_num_threads();
    #[cfg(target_arch = "wasm32")]
    let threads = 1;
    (bytes / floor.max(1)).clamp(1, 4 * threads)
}
