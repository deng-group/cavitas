/** Pixels are cleared once, then only grow by atomicMax until the frame is resolved. */
const WORD_COMMON = /* wgsl */ `
override WORD_WRITER: u32 = 1u; // 0 direct, 1 guarded, 2 local reduction
override WORD_STATS: bool = false;
var<private> wordAttempts: u32;
var<private> wordUpdates: u32;
fn emitWord(at: u32, word: u32) {
  // A stale load can cause an unnecessary max, but can never suppress a winning word.
  // Compare all 32 bits: equal depth bins still compete by element and light/coverage.
  if (WORD_WRITER != 1u || word > atomicLoad(&pixels[at])) {
    atomicMax(&pixels[at], word);
    if (WORD_STATS) { wordUpdates += 1u; }
  }
}
`;

/** Direct/guarded shaders declare no shared cache, even before pipeline specialization. */
export const WORD_WRITE = WORD_COMMON + /* wgsl */ `
fn storeWord(at: u32, word: u32) {
  if (WORD_STATS) { wordAttempts += 1u; }
  emitWord(at, word);
}
fn flushWords(lane: u32) {}
`;

/** Only the local module pays for shared memory; one entry per 64-lane workgroup lane. */
export const LOCAL_WORD_WRITE = WORD_COMMON + /* wgsl */ `
// WGSL initializes workgroup storage to zero before invocations start. Encode addresses as at+1,
// avoiding another clear/barrier. https://www.w3.org/TR/WGSL/#var-decls
var<workgroup> wordKeys: array<atomic<u32>, 64>;
var<workgroup> wordValues: array<atomic<u32>, 64>;
fn storeWord(at: u32, word: u32) {
  if (WORD_STATS) { wordAttempts += 1u; }
  if (at != 0xffffffffu) {
    let encoded = at + 1u;
    var slot = ((at ^ (at >> 16u)) * 0x9e3779b9u) & 63u;
    for (var probe = 0u; probe < 4u; probe += 1u) {
      let key = atomicLoad(&wordKeys[slot]);
      if (key == encoded) { atomicMax(&wordValues[slot], word); return; }
      if (key == 0u) {
        let claim = atomicCompareExchangeWeak(&wordKeys[slot], 0u, encoded);
        // A spurious failure with an empty old value does NOT own this slot.
        if (claim.exchanged || claim.old_value == encoded) { atomicMax(&wordValues[slot], word); return; }
      }
      slot = (slot + 1u) & 63u;
    }
  }
  emitWord(at, word);
}
fn flushWords(lane: u32) {
  workgroupBarrier();
  let key = atomicLoad(&wordKeys[lane]);
  if (key != 0u) { emitWord(key - 1u, atomicLoad(&wordValues[lane])); }
}
`;
