# Periodic surface engine continuation

Implementation commit: `040807e8` on `region-webgpu`, based on `e957e141`. Work only in this worktree; no push/merge,
GPU nodes or queue work. Substantive correctness commands use `nice -n 19` on the login node with SwiftShader.
The existing untracked `web/node_modules` symlink is intentional and must not be staged.

The implementation uses one periodic, triangularly interpolated field and one first-hit producer per displayed
block. Regions, channels and outlines share it. Separate per-cell caps are removed. Fractional window origins,
reciprocal-plane step spacing, explicit cut planes, channel section borders, periodic label propagation and brick
halos are handled in both renderers. CPU scientific calculation was already periodic; regression tests cover it
and the existing wrapped triangular exporter without changing scientific settings.

Fill-only now caches an 8 B/px hit; outlines use 14 B/px including ownership. Normal one-pass scene MSAA colour/depth
are transient when supported, preserving four samples and depth32float. Their two 82,944,000-byte capacities at
2880x1800 are reported separately from resident logical buffers. The spec contains the exact padded budgets and
Metal memoryless source reference. No physical memory saving or M1 speedup has been measured here.

Build/typecheck, library build, 34 focused web units and 6 Python periodicity tests passed. The independent sphere
check passed 25 presents/32,280 hit samples (worst depth error 0.0001562), plus 21,000 exact CPU/GPU field bytes.
An acute-cell pilot passed five cases/five poses with zero reference-solid background pixels, including exact
internal-face rays, shifted window, explicit cut and no-outline channels.

Final validation is complete: **500** cross-renderer comparisons pass; 485,070 reference-solid pixels have zero
background and 20 exact-face probes pass. Crack and clamped-sampler negative controls fail as required (the clamp
control exposes nine background pixels). Skip/no-skip, transient/persistent, tiled/direct-neighbour edges and
tiled/whole exports are exact within WebGPU. See the final record in `spec/rendering/region-webgpu.md`.

The reproducible driver and raw results are ignored under `web/artifacts/region-continuation/final/`; frozen
production source/bundle hashes match 040807e8. Final benchmark control-flow checks pass for all four modes and
combined ablations. Normal samples wait on GL fences using MessageChannel tasks and the actual GPU canvas queue;
timestamp probes are separate. Finish-only measurements and prioritized scheduler-yield polling were rejected.
Software/diagnostic numbers cannot pass the speed gate and are not M1 performance estimates.

The remaining acceptance is the user's paired Mac run, using the exact command in the spec. The >=WebGL speed
target remains unverified. Device-loss badge recovery is explicitly excluded and remains open. The full suite and
shared-split checks are deferred by the user. Research memory outside this worktree is not edited under the
worktree-only instruction. No push or merge has been performed.
