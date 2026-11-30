# Million-atom MD at 60 fps: baseline and proposed shared engine

## Baseline on this laptop

**The 1.1 million atom ALF run misses 60 fps in both views today, and the close view is the worse one.** The run is `M2` (ALF at 300 K, tiled 22 x 22 x 22, 1,107,392 sites, 64 frames), served by `cavitas.View(Trajectory(..., stream=True), cavities=())` from the repository at `53d85287`. It was drawn in Chrome 158 by WebGPU on an Intel Iris Xe (gen-12lp) at 2496 x 1664 device pixels, with default settings, while turning the camera. The table gives the measured display frame intervals.

| View | fps | p50 interval (ms) | p95 interval (ms) | GPU rows + shapes (MB) |
| --- | --- | --- | --- | --- |
| Far (whole crystal, zoom 1) | 43.5 | 18.3 | 37.0 | 72 |
| Close (zoom 10) | 20.0 | 53.9 | 90.1 | 299 |

**Memory and loading are as serious a problem as speed.** The page took 309 s to become ready. Chrome peaked at 4.7 GB of working set and the Python server at 1.3 GB, so free RAM fell to 1.0 GB. A first attempt fell to 593 MB and was stopped by a watchdog. The close view holds 2.8 times the far view's row and shape buffers, because rows are kept per drawn copy rather than once per site.

**The million-site run does not use the points path.** That path starts at 2,000,000 sites (`points/eligible.ts`) and refuses outlines, polyhedra, repeats and cuts. So M2 takes the ordinary WebGPU path: a shape pass, last frame's survivors, a depth pyramid, an exact cull, then quads for every kept atom and bond with 4x MSAA.

## What this device offers

**The adapter has subgroups, timestamp queries and shader-f16, but no 64-bit atomics.** The feature `atomic-vec2u-min-max` is absent even with unsafe WebGPU enabled. So a compute rasteriser must use the 32-bit two-pass form (depth first, then the colour of the winning depth) described by Schuetz et al.[^1] It cannot use the 64-bit packed form.[^1][^2]

## Proposed shared engine

**Every opaque object type passes through one shared pipeline of stages, and each type supplies only its own shape function.** This replaces the per-type paths in `gpu/` and `points/`. Spheres, cylinders, polyhedron faces, cell lines and markers all register as primitive types. The type supplies a bound and a ray-hit function. The stages below are shared, so an improvement to one stage improves every type. This organisation is this project's own construction, built from the published methods named in each stage.

| Stage | What it does | Source of the method |
| --- | --- | --- |
| Positions | Interpolates the frame ring once a frame in compute into one shared position buffer | This project (existing Catmull-Rom blend, moved) |
| Brick cull | Bounds each 8 A brick from the frame, then frustum and two-phase Hi-Z occlusion test of the bricks, then of the rows | Two-phase occlusion culling (Haar and Aaltonen[^3]; Mol* PR 2061[^4]) |
| Size binning | Sorts each surviving primitive by projected radius into three bins | This project, after Mol*[^4] |
| Small bin | Rasterises primitives under about 1.5 px in compute with 32-bit atomics | Compute software rasterisation (Schuetz et al.[^1][^2]) |
| Mid and large bins | Draws ray-cast imposters with tight analytic bounds, by indirect draw | Sphere imposters (Tarini et al.[^5]); projected sphere bounds (Mara and McGuire[^6]) |
| Effects | Applies fog, outline and optional ambient occlusion as screen passes over one depth and id buffer | Visibility buffer (Burns and Hunt, as reviewed by Hable[^7]); GTAO (Jimenez et al.[^8]) |

**The far view gains most from the small bin, because almost every atom there covers about one pixel.** Pixel shaders run in 2 x 2 quads, so a one-pixel imposter wastes most of its lanes.[^9] Mol* measured 61.9 ms falling to 11.5 ms on an integrated GPU when small spheres went to compute.[^4]

**The close view gains most from fewer and cheaper fragments.** Writing fragment depth disables early depth rejection, and WebGPU's conservative depth extension is not yet enabled in Chrome.[^10] The proposal draws the survivors front to back after the Hi-Z pass, so occluded imposters are rejected before shading. It replaces 4x MSAA on imposters with analytic edge coverage where the device profile measures that as faster.

**Memory falls when rows are stored once per site and copies become transforms.** Copies are drawn as a site index plus a lattice translation, a technique known as instancing of a repeated unit.[^11] Rows, shapes and cull lists then scale with sites, not with drawn copies.

## Generality across devices

**Every choice is detected or measured at run time, so the design also serves Apple GPUs and discrete cards.** It uses only core WebGPU plus optional features with fallbacks: subgroups, timestamp queries and the 64-bit atomic form where present. The existing device profile (`cavitas device test`, `~/.config/cavitas/devices.json`) picks the bin thresholds and the antialiasing method per machine. Apple GPUs keep MSAA in tile memory cheaply, so they may keep 4x MSAA. Iris Xe is bandwidth-bound, and Intel advises against MSAA there.[^12]

## Decisions needed

**Three existing spec rules decide how far this can go.** `full-view.md` forbids level of detail, splats and dynamic resolution. Compute rasterisation of sub-pixel atoms is exact and is already used by the points path, so it fits the rule. The same file says "multisample antialiasing stays on". It also says the complete picture wins over speed.

[^1]: Schuetz, Markus, Bernhard Kerbl, and Michael Wimmer. "Rendering Point Clouds with Compute Shaders and Vertex Order Optimization." Computer Graphics Forum, vol. 40, no. 4, 2021, pp. 115-126. DOI 10.1111/cgf.14345. https://arxiv.org/abs/2104.07526
[^2]: Schuetz, Markus, Bernhard Kerbl, and Michael Wimmer. "Software Rasterization of 2 Billion Points in Real Time." Proceedings of the ACM on Computer Graphics and Interactive Techniques, vol. 5, no. 3, 2022. DOI 10.1145/3543863. https://arxiv.org/abs/2204.01287
[^3]: Haar, Ulrich, and Sebastian Aaltonen. "GPU-Driven Rendering Pipelines." Advances in Real-Time Rendering in Games, SIGGRAPH 2015. https://advances.realtimerendering.com/s2015/
[^4]: Mol* project. "v6 graphics: sphere raster, two-phase culling." Pull request 2061, molstar/molstar, GitHub, 2026. https://github.com/molstar/molstar/pull/2061
[^5]: Tarini, Marco, Paolo Cignoni, and Claudio Montani. "Ambient Occlusion and Edge Cueing to Enhance Real Time Molecular Visualization." IEEE Transactions on Visualization and Computer Graphics, vol. 12, no. 5, 2006. DOI 10.1109/TVCG.2006.115.
[^6]: Mara, Michael, and Morgan McGuire. "2D Polyhedral Bounds of a Clipped, Perspective-Projected 3D Sphere." Journal of Computer Graphics Techniques, vol. 2, no. 2, 2013, pp. 70-83. https://jcgt.org/published/0002/02/05/
[^7]: Hable, John. "Visibility Buffer Rendering with Material Graphs." Filmic Worlds. https://filmicworlds.com/blog/visibility-buffer-rendering-with-material-graphs/
[^8]: Jimenez, Jorge, et al. "Practical Realtime Strategies for Accurate Indirect Occlusion." SIGGRAPH 2016 course notes. https://www.activision.com/cdn/research/Practical_Real_Time_Strategies_for_Accurate_Indirect_Occlusion_NEW%20VERSION_COLOR.pdf
[^9]: Fatahalian, Kayvon, et al. "Reducing Shading on GPUs using Quad-Fragment Merging." ACM Transactions on Graphics, 2010. https://graphics.stanford.edu/papers/fragmerging/shade_sig10.pdf
[^10]: Chrome for Developers. "What's New in WebGPU (Chrome 155-156)." https://developer.chrome.com/blog/new-in-webgpu-155-156
[^11]: Falk, Martin, Michael Krone, and Thomas Ertl. "Atomistic Visualization of Mesoscopic Whole-Cell Simulations Using Ray-Casted Instancing." Computer Graphics Forum, vol. 32, no. 8, 2013, pp. 195-206. DOI 10.1111/cgf.12197.
[^12]: Intel. "Intel Processor Graphics Xe-LP API Developer and Optimization Guide." https://www.intel.com/content/www/us/en/developer/articles/guide/lp-api-developer-optimization-guide.html
