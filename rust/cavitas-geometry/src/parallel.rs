use std::ops::Range;

use rayon::prelude::*;

/// Below this many items the thread pool costs more than the work it would share.
const PARALLEL_FROM: usize = 16_384;

/// `(0..count).map(task).collect()`, spread over the thread pool when there is enough of it.
pub fn map_indices<T: Send>(count: usize, task: impl Fn(usize) -> T + Sync + Send) -> Vec<T> {
    if count < PARALLEL_FROM {
        (0..count).map(task).collect()
    } else {
        (0..count).into_par_iter().with_min_len(1024).map(task).collect()
    }
}

/// `task` over consecutive ranges of `0..count`, `chunk` long, results in order.
pub fn map_ranges<T: Send>(count: usize, chunk: usize, task: impl Fn(Range<usize>) -> T + Sync + Send) -> Vec<T> {
    if count < PARALLEL_FROM {
        return vec![task(0..count)];
    }
    let ranges = count.div_ceil(chunk);
    (0..ranges).into_par_iter().map(|at| task(at * chunk..((at + 1) * chunk).min(count))).collect()
}
