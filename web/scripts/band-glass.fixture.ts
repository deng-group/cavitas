import { WebGLRenderer, Vector4 } from 'three';
import { bandGlassFor } from '../src/viewer/gl/band-glass';
import { pixelDifference } from './pixels.fixture';

const renderer = new WebGLRenderer({ antialias: true, alpha: true, stencil: true, preserveDrawingBuffer: true });
renderer.autoClear = false;
document.body.append(renderer.domElement);
(window as any).checkGlass = async (round: number) => {
  const ratio = [1, 1.5, 2][round % 3];
  renderer.setPixelRatio(ratio); renderer.setSize(321, 274);
  const gl = renderer.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
  const raw = () => {
    renderer.setRenderTarget(null); renderer.setScissorTest(false);
    renderer.setClearColor(round % 2 ? '#151515' : '#ffffff', 1); renderer.clear(true, true, true);
    renderer.setScissorTest(true);
    renderer.setScissor(24, 218, 60, 48); renderer.setClearColor('#b53a65', 1); renderer.clear(true, true, true);
    // A different pane, which no blur of the left pane may sample or paint.
    renderer.setScissor(162, 0, 159, 274); renderer.setClearColor('#35ac70', 1); renderer.clear(true, true, true);
    renderer.setViewport(0, 0, 159, 274); renderer.setScissor(0, 0, 159, 274);
  };
  const read = () => {
    const pixels = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels;
  };
  raw();
  const before = read(), savedViewport = renderer.getViewport(new Vector4()).clone(), savedScissor = renderer.getScissor(new Vector4()).clone();
  const glass = bandGlassFor(renderer);
  const began = performance.now(); glass.draw(34); const after = read(); const ms = performance.now() - began;
  const band = Math.round(34 * ratio);
  const body = pixelDifference(before, after, W, H, { x: 0, y: band, width: W, height: H - band });
  const changedBand = pixelDifference(before, after, W, H, { x: 0, y: 0, width: Math.floor(159 * ratio), height: band });
  const neighbour = pixelDifference(before, after, W, H, { x: Math.ceil(159 * ratio), y: 0, width: W - Math.ceil(159 * ratio), height: H });
  const state = renderer.getViewport(new Vector4()).equals(savedViewport) && renderer.getScissor(new Vector4()).equals(savedScissor)
    && renderer.getScissorTest() && renderer.getRenderTarget() === null;
  raw(); const warmBegan = performance.now(); glass.draw(34);
  const repeated = pixelDifference(after, read(), W, H, { x: 0, y: 0, width: W, height: H });
  const warmMs = performance.now() - warmBegan;
  // A deliberate nine-pixel loss proves that the comparison detects defects, including bottom-up GL row order.
  const damaged = after.slice();
  for (let x = 0; x < 9; x++) damaged[((H - 1) * W + x) * 4] ^= 255;
  const positive = pixelDifference(after, damaged, W, H, { x: 0, y: 0, width: W, height: band }).changed === 9
    && pixelDifference(after, damaged, W, H, { x: 0, y: band, width: W, height: H - band }).changed === 0;
  const error = gl.getError();
  await new Promise(resolve => setTimeout(resolve, 300));
  const idleTextures = renderer.info.memory.textures;
  const idlePicture = pixelDifference(after, read(), W, H, { x: 0, y: 0, width: W, height: H });
  const pattern = (phase: number) => {
    renderer.setScissorTest(false); renderer.setClearColor('#ffffff', 1); renderer.clear(true, true, true);
    renderer.setScissorTest(true); renderer.setClearColor('#b53a65', 1);
    for (let x = phase; x < 159; x += 8) {
      renderer.setScissor(x, 0, 1, 274); renderer.clear(true, true, true);
    }
    renderer.setViewport(0, 0, 159, 274); renderer.setScissor(0, 0, 159, 274);
    glass.draw(34);
    return read();
  };
  const first = pattern(0);
  const phaseSamples = [];
  let phaseDelta = 0;
  for (const phase of [1, 4, 7]) {
    const pixels = pattern(phase);
    const at = ((H - 1 - Math.round(16 * ratio)) * W + Math.round(80 * ratio)) * 4;
    phaseSamples.push({ phase, before: Array.from(first.subarray(at, at + 4)), after: Array.from(pixels.subarray(at, at + 4)) });
    phaseDelta = Math.max(phaseDelta, pixelDifference(first, pixels, W, H, { x: Math.ceil(52 * ratio), y: 0,
      width: Math.floor(55 * ratio), height: band }).max_delta);
  }
  glass.dispose();
  return { round, ratio, ms, warmMs, phaseDelta, phaseSamples, body, changedBand, neighbour, repeated, state, positive, error, idleTextures, idlePicture, textures: renderer.info.memory.textures };
};
