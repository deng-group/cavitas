/** Production planner and sphere shader, with an independent whole-scene rendering oracle. */
import { Scene, WebGLRenderer, Object3D, OrthographicCamera, PerspectiveCamera } from "three";
import { detailFor } from "../src/viewer/gl/detail";
import { positionsFor } from "../src/viewer/gl/positions";
import { sphereMaterial } from "../src/viewer/gl/imposters";
import { atomMesh } from "../src/viewer/gl/instances";
import type { AtomRow } from "../src/viewer/rows";

const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1); renderer.setClearColor(0x101010, 1);
document.body.append(renderer.domElement);

(window as any).checkBurial = (kind: string, round: number) => {
  const small = kind === "corners" || kind === "covered";
  const width = small ? 80 : 320, height = small ? 80 : 240;
  renderer.setSize(width, height, false);
  const xyz: number[] = [], radii: number[] = [];
  if (small) {
    const centre = kind === "corners" ? -36 : -20;
    xyz.push(centre, centre, 0); radii.push(2);
    for (let i = 0; i < 4; i++) { xyz.push(centre, centre, kind === "corners" ? 20 + i * 4 : 35 + i * 5); radii.push(kind === "corners" ? 0.6 : 20); }
  } else {
    for (let z = -8; z <= 8; z++) for (let y = -8; y <= 8; y++) for (let x = -8; x <= 8; x++) {
      const jitter = kind === "disordered" ? Math.sin(x * 17 + y * 31 + z * 13) * 0.21 : 0;
      xyz.push(x * 1.2 + y * 0.37 + z * 0.13 + jitter, y * 1.2 + z * 0.29 - jitter, z * 1.2 + jitter);
      radii.push(1.25 + (x + 8) % 3 * 0.07);
    }
  }
  const flat = Float32Array.from(xyz), positions = positionsFor(radii.length); positions.hold(flat);
  const scene = new Scene(), space = new Object3D(); scene.add(space);
  const material = sphereMaterial({ positionsBefore: positions.before, positionsFrom: positions.from,
    positionsTo: positions.to, positionsAfter: positions.after, positionsShape: positions.shape,
    lightFloor: 1, hideAtomBelow: 0.5 });
  material.uniforms.pixel.value.set(2 / width, 2 / height);
  const rows: AtomRow[] = radii.map((radius, site) => ({ site, radius, offset: [0, 0, 0], alpha: 1,
    color: site === 0 ? 0xff0000 : site % 2 ? 0x3080df : 0x40ba80 }));
  const mesh = atomMesh(rows, material); space.add(mesh);
  const tiles = small ? Int32Array.from(radii, (_, i) => i) : undefined;
  const detail = detailFor(flat, positions, space, tiles); detail.group(1).atoms(rows, [mesh]);
  const camera = !small && round % 2 ? new PerspectiveCamera(35, width / height, 1, 500)
    : new OrthographicCamera(-width / 2, width / 2, height / 2, -height / 2, 1, 500);
  if (!small && camera instanceof OrthographicCamera) {
    camera.left = -4.5; camera.right = 4.5; camera.top = 3.375; camera.bottom = -3.375; camera.updateProjectionMatrix();
  }
  camera.position.set(small ? 0 : round * 2.3, small ? 0 : round * 1.7, small ? 100 : 18);
  camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
  if (small && round) { camera.position.x += round * 0.017; camera.updateMatrixWorld(); }
  const planned = detail.plan({ camera, height, budget: 1, floor: 1 });
  const read = () => {
    renderer.render(scene, camera);
    const pixels = new Uint8Array(width * height * 4);
    const gl = renderer.getContext(); gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    if (gl.getError()) throw new Error("WebGL readback failed");
    return pixels;
  };
  const budgeted = read(); detail.full(); const exact = read();
  // The hardware cost model disables burial but still permits frustum lists.
  const fastPlan = detail.plan({ camera, height, budget: 1, floor: 1, price: 2e-5 });
  const fast = read();
  let fastChanged = 0;
  for (let i = 0; i < exact.length; i += 4) {
    if ([0, 1, 2, 3].some(axis => fast[i + axis] !== exact[i + axis])) fastChanged++;
  }
  let changed = 0, red = 0, visible = 0;
  for (let i = 0; i < exact.length; i += 4) {
    if ([0, 1, 2, 3].some(axis => budgeted[i + axis] !== exact[i + axis])) changed++;
    if (exact[i] > 100 && exact[i] > exact[i + 1] * 2 && exact[i] > exact[i + 2] * 2) red++;
    if (exact[i] !== exact[0] || exact[i + 1] !== exact[1] || exact[i + 2] !== exact[2]) visible++;
  }
  // Compare against frustum-only selection to prove that the dense checks exercised real burial too.
  const frustum = detailFor(flat, positions, space, tiles); frustum.group(1, false).atoms(rows, [mesh]);
  const frustumCost = frustum.plan({ camera, height, budget: 1, floor: 1 }).cost;
  frustum.dispose(); detail.dispose(); positions.dispose(); material.uniforms.instanceRows.value.dispose();
  material.dispose(); mesh.geometry.dispose(); renderer.renderLists.dispose();
  const gl = renderer.getContext(), info = gl.getExtension("WEBGL_debug_renderer_info");
  const adapter = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  return { adapter, kind, round, fastChanged, fastPlan, changed, red, visible, planned, frustumCost, samples: renderer.getContext().getParameter(renderer.getContext().SAMPLES) };
};
