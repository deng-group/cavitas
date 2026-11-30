/**
 * The WebGPU atoms, bonds and every other mesh drawn with `gl/imposters.ts`'s
 * `sphereMaterial` or `cylinderMaterial`, line for line in WGSL, for an
 * orthographic camera, and the passes that leave out exactly what a frame
 * cannot show.
 *
 * Every number the GL shaders read is read the same way here, off the same
 * material: the same rows (`ATOM_TEXELS` and `BOND_TEXELS` vec4s a row,
 * `gl/instances.ts`), the same four position frames weighed by `phase`,
 * `curved` and `weights` (`gl/positions.ts`), the same view and projection
 * matrices, the same pixel size, light, fog, veil, tint, marker profile and
 * back face. The GL clip depth (−1 to 1) is written as the same 0-to-1 value
 * GL's depth buffer would hold under an orthographic camera, and a depth
 * linear in distance under perspective (`depthOf`, `spec/rendering/webgpu.md`).
 *
 * A row's shape is computed once a frame by the shape pass (`SHAPE`) and read
 * by both its vertex shader and the culling test, so the test judges exactly
 * what is drawn, and a quad's four vertices do not each sample the positions.
 */
export { FRAME_BYTES, GROUP_BYTES, GROUP_SIZE, LEVELS, BLOCK, FRAME_GROUP, VIEW, viewFor, positionsAt } from "./shader-common";
export { SHAPE, BADGE, SURFACE, VERTEX_FLOATS, STORED } from "./shader-shapes";
export { LIGHTING, DRAW, sphereShader, stickShader } from "./shader-draw";
export { PYRAMID, PYRAMID_SINGLE, CULL_TESTS, CULL } from "./shader-cull";
