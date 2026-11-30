# MD60: mathematical advice for the display engine

## Scope

**This report gives derivation-backed changes to the WebGPU engine that draws the 1.1 million atom run M2; nothing in it was measured on the card.** It was written from `spec/rendering/md60.md`, `doc/01` to `doc/04` and the shaders under `web/src/viewer/gpu` and `web/src/viewer/points`. The spec's Status is newer than the brief. After step 6 the far views cost 5.1 ms (orthographic) and 7.9 to 8.6 ms (perspective) of GPU time, and the close views 14.0 and 16.5 to 16.8 ms. The close views are therefore the main target. Every saving below is an estimate from the cost model of the next section and must be confirmed with `web/scripts/md60.bench.mjs`. The formulas were checked numerically in a scratch script, since no computer algebra service was connected.

**Three assumptions need the user's confirmation.** Drawn radii are taken as half the covalent radius (`atomScale` 0.5: Al 0.61, C 0.38, O 0.33, H 0.16 A) with sticks of 0.12 A. The crystal is taken as uniform at $n = 0.0704$ sites per cubic angstrom (104 sites in a cell of 1478 cubic angstroms). The simulation in section 1 uses random sites at that density, not the real file.

## Cost model

**The compute passes are bound by bytes moved, not by arithmetic, so each item is costed in bytes.** The positions blend reads four 16-byte positions and writes one for each of 1,107,392 sites. That is 88.6 MB a frame in 1.8 to 3.9 ms, or 23 to 49 GB/s, which is the laptop's memory bandwidth. The culling test spends 3.5 to 4.6 ms on 590,000 rows, 6 to 8 ns a row. That is the time of 150 to 250 bytes at this rate, and far more than the few hundred floating-point operations a row needs. So a pass is costed as $t \approx \text{bytes} / 35\ \text{GB/s}$, and changes that only save arithmetic are listed as minor. This model is this project's own reading of the logged numbers.

## 1. Bounds for culling

### Block order and sub-boxes

**The Z-order sort gives culling blocks with heavy-tailed boxes, and a Hilbert order with four sub-boxes a block would cut the rows tested in a close view by about 40 per cent.** `gpu/row-store-cells.ts` sorts rows by the Morton code of their 8 A cell,[^morton] and a block is any 256 consecutive rows. A Morton run that crosses an octant boundary jumps across the crystal, so its box can span the whole structure. The Hilbert curve visits face-adjacent cells only, so a run of $m$ cells has a diameter of order $m^{1/3}$ cells.[^niedermeier] It can be computed with Skilling's transpose algorithm in about 60 integer operations a site, once, at encoding.[^skilling] The table gives a simulation of M2's density with the benchmark's close camera (a 62 by 37 A orthographic column, angles 20 and 30 degrees, frustum test only). Using the Hilbert order here and splitting each block into four 64-row sub-boxes is this project's own construction on published curves.

| Order and unit | Mean box volume (cubic A) | Largest extent (A) | Rows listed, still | Rows listed, mid-step | Rows listed, mid-step, two-frame bound |
| --- | --- | --- | --- | --- | --- |
| Morton, 256 rows (today) | 17,284 | 250 | 146,688 | 185,088 | 151,808 |
| Hilbert, 256 rows | 6,073 | 47 | 122,112 | 149,760 | 127,744 |
| Morton, 64 rows | 4,312 | not taken | 107,520 | 126,016 | 111,232 |
| Hilbert, 64 rows | 1,512 | not taken | 94,592 | 108,288 | 98,368 |
| Rows truly in the column | | | 49,889 | 49,889 | 49,889 |

**The change costs 96 bytes more a block a frame and no error.** `slotBoxes` would bound rows 0 to 63, 64 to 127 and so on (contiguous quarters, not strided lanes) and write four boxes; `blocksTest` would test their union, then each quarter, and store a 4-bit mask beside the block index in `listing.blocks`; a lane of `rowsListed` whose quarter is masked out reads no row. Averaged over a played step, today's 172,000 listed atom rows would fall to about 98,000. The same ratio on the measured 590,000 rows saves roughly 1.3 to 2.0 ms of the close cull. The verdicts stay those of the row test, so culled still equals whole.

### Block boxes under the playback curve

**The interval sum over four frames inflates every block box by up to a quarter of its width, and a two-frame form removes that.** The Catmull-Rom weights[^catmull] at phase $t$ have a negative part $w_0 + w_3 = -t(1-t)/2$, so $\sum |w_k| = 1 + t(1-t)$, at most 1.25 and 1.167 on average. The spline does not lie in the convex hull of its control frames. The interval sum of `BLOCK_COMBINE` is correct,[^moore] but for four similar boxes of width $W$ it grows each side by $t(1-t)W/2$: 2 to 4 A for a 16 to 32 A box at mid-step. The table above shows 26 per cent more rows listed there. The spline can be rewritten exactly as a linear tween plus a correction in the second differences $a_1 = x_0 - 2x_1 + x_2$ and $a_2 = x_1 - 2x_2 + x_3$:

$$p(t) = (1-t)\,x_1 + t\,x_2 - \tfrac{t(1-t)}{2}\big[(1-t)\,a_1 + t\,a_2\big], \qquad \Big|p(t) - \mathrm{lerp}\Big| \le \tfrac{t(1-t)}{2}\,A \le \tfrac{A}{8}.$$

**The bound that follows reads two boxes instead of four and needs one scalar a frame.** With $A$ the largest $|a_1|$ or $|a_2|$ over the sites on any axis, the block's box is $(1-t)B_1 + tB_2$ widened by $t(1-t)A/2$. Both weights are positive, so the tween adds no inflation, and for thermal motion the correction is about 0.1 A. $A$ is one number for each frame triple and belongs in the stream's chunk metadata or the composer worker (the chunks hold 16-bit places in a box fixed over the chunk, so it is an integer pass). Where $A$ is unknown the interval sum stays, and the intersection of both boxes is always valid. This identity and its use as a bound are this project's own derivation. It goes in `BLOCK_COMBINE` (phase and $A$ in the two unused words of `Combine`) and in `gl/detail-measure.ts` `measure`, where it also removes a fog-band wobble of up to 1.4 A a step.

### Sticks

**The stick test bounds the stick's quad, while the capsule round the shown axis is enough and is 1.5 to 2.9 times smaller.** A fragment survives only where the ray through the pixel centre meets the cylinder between its trimmed ends, and that cylinder lies inside the capsule of radius $r$ round the segment from `shownStart` to `shownEnd`. A projection keeps inclusion and convexity, so the pixels lie in the 2D capsule round the projected segment: radius $r$ in pixels orthographically, and under perspective the larger `reachOf` of the two ends, since each end sphere's silhouette lies in that disc.[^mara] `stickKeptShape` instead lengthens the segment by $r + 1.42$ px each way, and under perspective also multiplies the reach by 1.414 and adds 0.72 px. For a stick of radius 1.5 px and 10 px shown, the tested area is 54.6 square px (orthographic) and 107 square px (perspective) against 37.1 square px for the capsule. The change is `keptOver(a, b, reach)` on the unextended ends, about 20 operations fewer and fewer pyramid reads a row, with no error. It is this project's own derivation, the same argument the atom test already uses.

### Smaller points on bounds

**The remaining bounds are already tight or cost too little to matter; the table records why.** The atom test uses the exact silhouette ellipse of Mara and McGuire.[^mara] The approximate bound of Kapoulkine[^zeux] would be looser and is not needed.

| Bound | Finding | Action |
| --- | --- | --- |
| Block box on screen | Eight corners through two matrices, about 450 operations; Arvo's centre and half-extent form $Mc \pm \lvert M\rvert e$ gives the same orthographic rectangle in about 30[^arvo] | Use it only once sub-boxes quadruple the tests |
| Bounding sphere or k-DOP for a block | A cell-aligned block fills its box, so the box is its hull; a sphere's rectangle is 1.33 times larger on average | Keep boxes |
| Pyramid level | `farthest` takes up to 5 by 5 texels; for a row box of 8 px or less these are the level-0 texels `keptWalk` reads again | Skip `farthest` there: up to 100 bytes fewer for each visible row |
| Perspective quad of an atom | At a 20 degree field of view the ellipse's axis ratio is under 1.05 | No change |
| Rows behind the camera | `atomKeptShape` and `stickKeptShape` keep a row with $q \le r$, also when it is wholly behind the camera, and such a stick is given a full-screen quad | Return false for $q \le -r$; `stance()` hides this today only where the structure's front is known |

## 2. Occlusion probability in a porous framework

**A Beer-Lambert law with the framework's projected area density predicts what culling can and cannot remove.** For surfaces met at random along a ray, the chance that the ray is still clear after a depth $z$ is $T(z) = e^{-\sigma z}$ with $\sigma = n\langle A\rangle$, the vacancy probability of a Boolean model.[^boolean] With the assumed radii the mean atom disc is 0.368 square A, so $\sigma = 0.026$ per A for atoms and 0.037 with sticks: a mean free path of 39 A and 27 A. Applying it to this engine is this project's own derivation. Along lattice directions channels stay open and the law fails, so it is a prediction, never a test.

| Quantity | Formula | M2 value |
| --- | --- | --- |
| Atoms owning a pixel, far view of depth $L$ | $(1 - e^{-\sigma L})/(\sigma L)$ | 15 per cent at 250 A (the log's 249,000 kept is 22 per cent) |
| Fragments shaded a covered pixel when a row has $m$ independent pixels | $\int_0^\infty \sigma[1-(1-e^{-\sigma z})^m]\,dz = H_m$ | 1.5 to 2.3 for $m$ = 2 to 5 |
| Depth past which a box of $k$ pore-sized patches is hidden half the time | $z = \ln(k/\ln 2)/\sigma$ | 122 A for a 256-row box, 85 A for a 64-row box, 29 A for a row |
| Depth past which under one pixel in the frame is expected wrong if cells are dropped untested | $L^* = \ln(N_{px})/\sigma$ | 491 to 572 A |

**Three conclusions follow.** First, cells cannot be dropped in bulk by probability: $L^*$ exceeds the crystal's depth, so only a measured test (the depth pyramid of Greene et al.[^greene]) is conservative. With van der Waals radii $\sigma$ is about 0.5 per A and $L^*$ about 30 A, so this is a property of the drawing style. Second, block-level occlusion is weak here: a 256-row box is hidden only past 122 A, which is why nearly every block in the frustum reaches the row test, and sub-boxes move that to 85 A. Third, the harmonic number $H_m$ bounds what a visibility buffer could save: a third to a half of the lighting of fragments, less a full-screen resolve, so under 0.4 ms net. A depth pre-pass would run the vertex stage's row decode twice. Neither is advised.

## 3. Level of detail with a pixel bound

**Replacing a cell by an aggregate needs the cell's diagonal under one pixel, which M2 never reaches, so the usable levels are per atom and per time step.** An aggregate drawn at a cell's centroid moves an atom by up to half the diagonal $a\sqrt3$, so a 0.5 px bound needs $s \le 1/(a\sqrt3)$ with $s$ the pixels per angstrom ($s = f/z$ under perspective, $f$ the focal length in pixels). For $a = 11.4$ A that is 0.05 px per A, where the whole crystal is 13 px wide. The far view has $s$ of 1.2 to 5. The table gives the valid form by size. This table is this project's own derivation; a switch should use a hysteresis band of about 15 per cent, the usual practice.[^luebke] A lattice copy needs no statistics of its own: since $\sum w_k = 1$, $\sum w_k (x_k + T) = \sum w_k x_k + T$, so a copy's boxes are the home boxes moved by $T$.

| Drawn radius $sr$ (px) | Form | Error |
| --- | --- | --- |
| Over 1.5 | Imposter quad | None |
| 0.7 to 1.5 | Compute splat with the ray solved (today's size bin) | None |
| 0.5 to 0.7 | One point at the pixel holding the centre | Position 0.5 px an axis; coverage 1 px for a true 0.79 to 1.54 |
| Cell diagonal under 1 | Cell aggregate (the far volume) | Position 0.5 px; not reached by M2 |

**A point splat for atoms under 0.7 px removes the pixel loop and the flicker.** Today an atom of 0.5 px radius covers a pixel centre with probability $\pi r^2 = 0.79$, so 21 per cent of such atoms vanish in any frame and return as the camera turns. Writing one word at the pixel that holds the centre, with the nearest depth $z_c + r$ and the Lambert sphere's phase law for the light (as `farPointOf` already does), is stable and costs one projection and one atomic write in place of up to nine ray solves. It goes in `splatRow` of `gpu/splat-engine-wgsl.ts` and is this project's own simplification, for moving frames only.

**The playback curve can itself be a level of detail: a linear tween is within 0.5 px whenever $sA/8 \le 0.5$.** By the identity of section 1, the curve and the tween differ by at most $A/8$ angstroms. For frames with uncorrelated thermal displacements of RMS $u$ the second difference has RMS $\sqrt6\,u$. At the governor's floor share in the far view ($s$ of 1.2 to 1.75) the rule holds for $A$ up to 2.3 to 3.3 A. The tween reads two frames, so the blend moves 48 bytes a site instead of 80, about 0.7 ms less. The velocity kink at a data frame is below the same bound. This is this project's own derivation; it goes in `gpu/positions-stage.ts` (`paramsOf` choosing the tween) and needs the same scalar $A$.

## 4. Compute rasterisation with 32-bit atomics

**One pass with a packed word can replace the two passes of the size bin, saving about half of its 2.8 to 3.3 ms.** The bin keeps the nearest depth, then swaps in an id, so every row is decoded twice. The points path already packs 20 bits of depth, 4 of element and 8 of light in one word, the single-pass form of Schuetz et al.[^schuetz] The row store gives each atom a style index that fixes its colour, veil and alpha, so the word can be

$$\text{word} = D \ll (k + 8)\ \big|\ \text{style} \ll 8\ \big|\ \text{light}, \qquad D = \big\lfloor (1 - d)\,(2^{b} - 1) \big\rfloor,\quad b = 24 - k,$$

**The word needs one `atomicMax` a pixel and a resolve that reads no row or position.** Here $d$ is the linear depth the engine already writes in both projections, so a logarithmic or reversed scale gains nothing. The depth step is $\Delta = R/2^b$ for a range $R$, and two surfaces tie with probability $\sigma\Delta$ a pixel. For $R = 430$ A at the floor share that is 58 tied pixels a frame at 16 bits, 3.6 at 20 and 0.2 at 24. A tie is then broken by the low bits, the same way every frame, where today's compare-and-swap takes whichever thread comes first. The light is quantised to 1 part in 255 (half a grey level). Groups with over $2^k$ styles, or rows with presence under one, keep two passes. It goes in `gpu/splat-engine-wgsl.ts` (`splatRow`, `wholeFragment`) and `gpu/splat-engine.ts`; using the style index is this project's own adaptation.

**The splat's long tail in the perspective far view may be the order of arrival, which a count would confirm.** For $n$ atoms on one pixel arriving in random order, the expected number of successful writes is the number of records, $H_n$ (3.0 for the 11 atoms a pixel column holds at the floor share).[^records] In back-to-front order it is $n$. A turning camera moves the row order between these. Counting successful writes in `splatted` for one timed frame tests this; if it holds, dispatching the blocks in reverse when the view runs against the curve halves the worst case. This is a hypothesis, not a finding.

**Coverage-weighted colour would cost more than it saves and is left for resting frames.** Blending all atoms within a small depth of the nearest one needs a second pass and four accumulators a pixel, as in the surface splatting of Botsch et al.[^botsch] The moving frame is upscaled from the floor share anyway.

## 5. Playback interpolation

**The blend's arithmetic is already minimal; its cost is the 80 bytes a site, and two changes cut the bytes.** Four weights computed once a frame and a 12-multiply sum a site is the cheapest exact form: Horner's rule would need stored coefficients a site and reads as many bytes. The first change is to blend only near the frustum. Let $G = E + 2\ell + S$, with $E$ the largest listed box diagonal, $\ell$ the longest bond and $S$ the largest tile span. If every site whose atom block's box, grown by $G$, meets the frustum is blended, then every position a listed row reads is fresh, and a stale site is more than $E + 2\ell$ outside the frustum even at its old place. A frustum-only block test at the start of the frame lists those blocks and an indirect dispatch blends their rows' sites. With Hilbert sub-boxes about 40 per cent of M2's sites are blended in the close view, 1.0 to 2.2 ms less; with today's Morton blocks $E$ is 250 A and nothing is saved, so this depends on section 1. A seek or cut blends everything once. This is this project's own construction, in `gpu/positions-stage.ts` and `gpu/cull-blocks.ts`; it applies where an engine atom group covers every site that hulls and bonds read.

**The second change is to blend from the packed 16-bit frames, which moves about 48 bytes a site instead of 80.** A packed site is $o_k + q_k s_k/65535$ with a tile origin $o_k$ and span $s_k$ for frame $k$, so the blend is $\sum_k w_k o_k + \sum_k (w_k s_k/65535)\,q_k$: the first sum once a tile, then four multiply-adds an axis on exact integers. It reads 24 bytes of places and 8 of indices and writes 16. Its rounding is no worse than today's, as the table shows, and the float mirrors of the frames (53 to 88 MB) are no longer needed for playback. It goes in `gpu/unpack.ts` and `gpu/positions-stage.ts` and is this project's own construction. With the tween of section 3 the read falls to 12 bytes a site.

| Source of position error | Size (A) | Pixels at 35 px per A |
| --- | --- | --- |
| 16-bit place in an 11 A tile, half a step | 8.5e-5 | 0.003 |
| float32 at 256 to 512 A, half a unit in the last place | 1.5e-5 | 0.0005 |
| Weighted sum of four floats, at most $(\sum\lvert w\rvert + 3)$ half units[^higham] | 6.5e-5 | 0.002 |
| Packed blend: products exact to $2^{-24}$ of a tile, one final rounding | 1.6e-5 | 0.0006 |

**Float32 cancellation is not a limit at this size, and coordinates must be unwrapped before any of this.** The quantisation dominates and reaches 0.5 px only at 5,900 px per A. For a periodic run each coordinate is unwrapped once at load by the minimum image convention,[^allen] $x'_k = x_k - L\,\mathrm{round}((x_k - x'_{k-1})/L)$ on each lattice axis, valid while a site moves less than half a cell a frame; a wrapped site would make $A$ a cell length and switch every bound above off.

## 6. Imposter mathematics

**The ray solves are already in their stable forms, and the remaining gains are small.** The sphere is solved from the point of the ray nearest the centre ($\text{root} = r^2 - \lvert\text{aside}\rvert^2$), and the cylinder from beside its middle; both avoid the cancelling quadratic, as the quadric ray casting of Sigg et al. does.[^sigg] The orthographic `depthOf` multiplies a full matrix for each fragment and splat pixel where $d = \tfrac12(P_{22} z + P_{32}) + \tfrac12$ is one multiply-add; under perspective the near and far planes are divided out of the matrix for each fragment and belong in the `Frame` uniform. Both save about 20 operations a fragment and under 0.1 ms. An octagon in place of the quad would rasterise 3.31 against 4 square radii, 17 per cent fewer discarded fragments, for three times the vertices; it is not advised while the vertex stage decodes rows.

**Fragment depth cannot be avoided without conservative depth, and section 2 shows the loss is bounded.** WGSL has no conservative depth output in core, so any fragment that writes depth is shaded before the test. The seeds' cost should first be split into vertex and fragment time by drawing them once with a one-pixel scissor: at the floor share the frame has 342,000 pixels, too few to explain 3.5 ms by arithmetic.

**Analytic edge coverage is a quality option for resting frames, not a saving while playing.** In geometry buffer antialiasing[^persson] each fragment stores its signed distance to the silhouette, $e = r_{px} - \lvert p - c\rvert$ for a sphere, and a later pass blends across the edge with coverage $\mathrm{clamp}(\tfrac12 + e, 0, 1)$. The error from the edge's curvature is at most $1/(8 r_{px})$ of a pixel. It costs two bytes a pixel and one more read in the composite, against four samples.

## 7. Ambient occlusion and outline

**The reduced GTAO is cheap (0.2 to 0.35 ms) and its error is set by sampling limits that depend on atom size.** With $S$ slices turned over a 2 by 2 pattern and averaged, a neighbourhood sees $4S$ directions, so an occluder is reliably found only if it spans more than $\pi/(4S)$ of azimuth: 22.5 degrees for $S = 2$, a sphere within five of its radii. Steps spaced by their square leave gaps of 0.125, 0.25 and 0.375 of the reach, so an atom under 0.19 of the reach can be stepped over at the far end, where the falloff already weights it near zero. Half resolution keeps features of 4 px or more. So the estimate[^gtao] is sound for atoms over about 4 px in radius and is noise below. The depth-weighted bilinear upsample is the joint bilateral upsampling of Kopf et al.[^kopf] with a tent weight and needs no change.

**A per-site analytic term costs nothing a frame and is exact enough where the screen estimate fails.** For a point with normal $n$, a sphere of radius $R_j$ at distance $d_{ij}$ in direction $\omega_{ij}$ hides the share $k_{ij}\max(n\cdot\omega_{ij}, 0)$ of the cosine-weighted hemisphere, with $k_{ij} = (R_j/d_{ij})^2$, the point-to-sphere form factor.[^quilez] Keeping the first two orders of the clamped cosine,[^ramamoorthi] $\max(\cos\theta, 0) \approx \tfrac14 + \tfrac12\cos\theta$, gives

$$V_i(n) = 1 - \mathrm{clamp}\big(a_0 + a_1\cdot n,\ 0,\ 1\big), \qquad a_0 = \tfrac14\sum_j k_{ij}, \quad a_1 = \tfrac12\sum_j k_{ij}\,\omega_{ij}.$$

**The sum runs over bonded neighbours once at load and is stored in four bytes a site.** On ALF $\sum_j k_{ij}$ is 0.16 to 0.19, so the truncation error is at most 0.05 of visibility (0.25 of the sum; 0.144 RMS), a neglected non-bonded neighbour at 2.2 A adds under 0.025, and thermal motion about 0.01. Evaluation is four operations a fragment, and for a splatted atom the scalar $a_0$ folds into the word's light bits. The rule is to blend from this term to GTAO between 2 and 4 px of radius. Per-atom occlusion is the idea of Tarini et al.;[^tarini] this closed form for a periodic crystal is this project's own derivation. It goes in the style or site table of `gpu/row-store-encode.ts`, `atomLit` in `gpu/shader-draw.ts`, and `occlusionAt` in `gpu/shader-effects.ts` for the blend. The outline is the method of Saito and Takahashi as built and its 0.3 to 0.5 ms does not justify a separable form at a reach of three pixels.

## 8. Fog band from boxes

**The box bound is far tighter in practice than its stated worst case, so no finer hull is needed.** The front along a unit view direction $d$ is the support $c\cdot d + \sum_i \lvert d_i\rvert e_i$ of each brick box, exact for the box. The slack is the gap between a box corner and its nearest atom. For $N$ atoms uniform in a box of volume $V$ the expected gap along a diagonal is $\Gamma(\tfrac43)\,(6 d_1 d_2 d_3 V/N)^{1/3}$, 2.3 A for an 8 A brick of 36 atoms, against the worst case of 13.9 A. On a band of 250 A that moves the fog by under 1 per cent, less than two grey levels. This estimate is this project's own derivation. The one useful change is the two-frame bound of section 1.

## Ranked improvements

**The eight changes below are ranked by expected GPU time saved; together they should bring the close views to about 10.5 and 13 ms and the far views to about 3 and 5.5 ms.** Savings are estimates in milliseconds a frame, items 4 and 5 overlap in the blend, and item 2 depends on item 1. The perspective close view will likely still need the seeds' vertex cost reduced, which this report does not solve.

| Rank | Improvement | Far ortho | Far persp | Close ortho | Close persp | Error bound | Effort |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Compact block boxes: Hilbert order, four 64-row sub-boxes, tween-plus-correction blend bound | 0 | 0.1 | 1.3 to 2.0 | 1.5 to 2.3 | None (conservative) | Medium |
| 2 | Blend only sites within $G$ of the frustum | 0 | 0 | 1.0 to 2.2 | 1.0 to 2.2 | None | Medium to high |
| 3 | Single-pass splat word (depth, style, light) | 1.2 to 1.5 | 1.4 to 1.7 | 0 | 0 | Depth $R/2^{20}$ (0.0004 A); light 0.2 per cent; about 4 tied pixels a frame | Medium |
| 4 | Blend from packed 16-bit frames | 0.7 | 0.8 | 0.4 to 0.8 | 0.4 to 0.8 | Position 1.6e-5 A; frees 53 to 88 MB | High |
| 5 | Linear tween where $sA/8 \le 0.5$ px | 0.7 | 0.7 | 0 | 0 | 0.5 px | Low to medium |
| 6 | Capsule stick test; no repeated coarse pyramid read; affine depth | 0 | 0 | 0.3 to 0.6 | 0.4 to 0.8 | None | Low |
| 7 | Point splat under 0.7 px with phase-law light | 0.3 to 0.5 | 0.3 to 0.5 | 0 | 0 | Position 0.5 px an axis; coverage 1 px for 0.79 to 1.54 | Low |
| 8 | Per-site analytic occlusion under 4 px, in the splat's light | 0.2 to 0.35 | 0.2 to 0.35 | 0 to 0.3 | 0 to 0.3 | Visibility 0.05 | Medium |

[^morton]: Morton, G. M. "A Computer Oriented Geodetic Data Base and a New Technique in File Sequencing." IBM Ltd., Ottawa, 1966. https://dominoweb.draco.res.ibm.com/reports/Morton1966.pdf
[^niedermeier]: Niedermeier, Rolf, Klaus Reinhardt, and Peter Sanders. "Towards Optimal Locality in Mesh-Indexings." Discrete Applied Mathematics, vol. 117, no. 1-3, 2002, pp. 211-237. https://doi.org/10.1016/S0166-218X(00)00326-7
[^skilling]: Skilling, John. "Programming the Hilbert Curve." AIP Conference Proceedings, vol. 707, 2004, pp. 381-387. https://doi.org/10.1063/1.1751381
[^catmull]: Catmull, Edwin, and Raphael Rom. "A Class of Local Interpolating Splines." Computer Aided Geometric Design, edited by Robert E. Barnhill and Richard F. Riesenfeld, Academic Press, 1974, pp. 317-326. https://doi.org/10.1016/B978-0-12-079050-8.50020-5
[^moore]: Moore, Ramon E., R. Baker Kearfott, and Michael J. Cloud. Introduction to Interval Analysis. Society for Industrial and Applied Mathematics, 2009. https://doi.org/10.1137/1.9780898717716
[^mara]: Mara, Michael, and Morgan McGuire. "2D Polyhedral Bounds of a Clipped, Perspective-Projected 3D Sphere." Journal of Computer Graphics Techniques, vol. 2, no. 2, 2013, pp. 70-83. https://jcgt.org/published/0002/02/05/
[^zeux]: Kapoulkine, Arseny. "Approximate Projected Bounds." zeux.io, 12 Jan. 2023. https://zeux.io/2023/01/12/approximate-projected-bounds/
[^arvo]: Arvo, James. "Transforming Axis-Aligned Bounding Boxes." Graphics Gems, edited by Andrew S. Glassner, Academic Press, 1990, pp. 548-550. https://dl.acm.org/doi/10.5555/90767.90922
[^boolean]: Chiu, Sung Nok, Dietrich Stoyan, Wilfrid S. Kendall, and Joseph Mecke. Stochastic Geometry and Its Applications. 3rd ed., Wiley, 2013. https://doi.org/10.1002/9781118658222
[^greene]: Greene, Ned, Michael Kass, and Gavin Miller. "Hierarchical Z-Buffer Visibility." Proceedings of SIGGRAPH 93, ACM, 1993, pp. 231-238. https://doi.org/10.1145/166117.166147
[^luebke]: Luebke, David, et al. Level of Detail for 3D Graphics. Morgan Kaufmann, 2003. https://www.sciencedirect.com/book/9781558608382/level-of-detail-for-3d-graphics
[^schuetz]: Schuetz, Markus, Bernhard Kerbl, and Michael Wimmer. "Rendering Point Clouds with Compute Shaders and Vertex Order Optimization." Computer Graphics Forum, vol. 40, no. 4, 2021, pp. 115-126. https://doi.org/10.1111/cgf.14345
[^records]: Myers, Amy N., and Herbert S. Wilf. "Left-to-Right Maxima in Words and Multiset Permutations." Israel Journal of Mathematics, vol. 166, 2008, pp. 167-183. https://arxiv.org/abs/math/0701078
[^botsch]: Botsch, Mario, Alexander Hornung, Matthias Zwicker, and Leif Kobbelt. "High-Quality Surface Splatting on Today's GPUs." Eurographics Symposium on Point-Based Graphics, 2005, pp. 17-24. https://doi.org/10.2312/SPBG/SPBG05/017-024
[^higham]: Higham, Nicholas J. Accuracy and Stability of Numerical Algorithms. 2nd ed., Society for Industrial and Applied Mathematics, 2002. https://doi.org/10.1137/1.9780898718027
[^allen]: Allen, Michael P., and Dominic J. Tildesley. Computer Simulation of Liquids. 2nd ed., Oxford University Press, 2017. https://doi.org/10.1093/oso/9780198803195.001.0001
[^sigg]: Sigg, Christian, Tim Weyrich, Mario Botsch, and Markus Gross. "GPU-Based Ray-Casting of Quadratic Surfaces." Eurographics Symposium on Point-Based Graphics, 2006, pp. 59-65. https://doi.org/10.2312/SPBG/SPBG06/059-065
[^persson]: Persson, Emil. "Geometric Antialiasing Methods." GPU Pro 3, edited by Wolfgang Engel, A K Peters/CRC Press, 2012. https://www.taylorfrancis.com/chapters/edit/10.1201/b11642-8/geometric-antialiasing-methods-emil-persson
[^gtao]: Jimenez, Jorge, Xian-Chun Wu, Angelo Pesce, and Adrian Jarabo. "Practical Realtime Strategies for Accurate Indirect Occlusion." SIGGRAPH 2016 course notes, Activision technical report ATVI-TR-16-01. https://www.activision.com/cdn/research/PracticalRealtimeStrategiesTRfinal.pdf
[^kopf]: Kopf, Johannes, Michael F. Cohen, Dani Lischinski, and Matt Uyttendaele. "Joint Bilateral Upsampling." ACM Transactions on Graphics, vol. 26, no. 3, 2007, article 96. https://doi.org/10.1145/1276377.1276497
[^quilez]: Quilez, Inigo. "Sphere Ambient Occlusion." iquilezles.org, 2006. https://iquilezles.org/articles/sphereao/
[^ramamoorthi]: Ramamoorthi, Ravi, and Pat Hanrahan. "An Efficient Representation for Irradiance Environment Maps." Proceedings of SIGGRAPH 2001, ACM, 2001, pp. 497-500. https://doi.org/10.1145/383259.383317
[^tarini]: Tarini, Marco, Paolo Cignoni, and Claudio Montani. "Ambient Occlusion and Edge Cueing to Enhance Real Time Molecular Visualization." IEEE Transactions on Visualization and Computer Graphics, vol. 12, no. 5, 2006, pp. 1237-1244. https://doi.org/10.1109/TVCG.2006.115
