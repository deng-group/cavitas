//! Work shared over rayon's threads on a native build, on one thread on `wasm32`.
use std::ops::Range;

#[cfg(not(target_arch = "wasm32"))]
use rayon::prelude::*;

/// Below this many items the thread pool costs more than the work it would share.
const PARALLEL_FROM: usize = 16_384;

/// `(0..count).map(task).collect()`, spread over the thread pool when there is enough of it.
pub fn map_indices<T: Send>(count: usize, task: impl Fn(usize) -> T + Sync + Send) -> Vec<T> {
    #[cfg(not(target_arch = "wasm32"))]
    if count >= PARALLEL_FROM {
        return (0..count).into_par_iter().with_min_len(1024).map(task).collect();
    }
    (0..count).map(task).collect()
}

/// `task` over consecutive ranges of `0..count`, `chunk` long, results in order.
pub fn map_ranges<T: Send>(count: usize, chunk: usize, task: impl Fn(Range<usize>) -> T + Sync + Send) -> Vec<T> {
    if count < PARALLEL_FROM {
        return vec![task(0..count)];
    }
    let ranges = count.div_ceil(chunk);
    map_tasks((0..ranges).collect(), |at| task(at * chunk..((at + 1) * chunk).min(count)))
}

/// `run` over tasks that each hold their own piece of the work, results in order.
pub fn map_tasks<T: Send, R: Send>(tasks: Vec<T>, run: impl Fn(T) -> R + Sync + Send) -> Vec<R> {
    #[cfg(not(target_arch = "wasm32"))]
    return tasks.into_par_iter().map(run).collect();
    #[cfg(target_arch = "wasm32")]
    return tasks.into_iter().map(run).collect();
}
