import { pixelDifference } from './pixels.fixture';
// Exercise the real shared refiner: two panes finish slices independently, then copy only their bodies.
import { BufferAttribute, BufferGeometry, Mesh, MeshBasicMaterial, OrthographicCamera, Scene } from 'three';
import { sharedCanvasFor, type SharedPane } from '../src/viewer/gl/shared';
import { runOnUp } from '../src/viewer/gl/camera-math';
(window as any).checkSharedRefine = async (round: number) => {
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: [1, 1.5, 2][round % 3] });
  const host = document.createElement('div');
  Object.assign(host.style, { position: 'relative', width: '321px', height: '180px' });
  document.body.append(host);
  const page = sharedCanvasFor(host); page.resize(321, 180, 34);
  const gl = page.renderer.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
  const meshes: Mesh[] = [], panes: SharedPane[] = [], cameras: OrthographicCamera[] = [], scenes: Scene[] = [];
  const grounds = [{ color: '#ffffff', alpha: 1 }, { color: round % 2 ? '#202020' : '#ffffff', alpha: 1 }];
  const read = () => { const p = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, p); return p; };
  for (let i = 0; i < 2; i++) {
    const scene = new Scene(), camera = new OrthographicCamera(-160, 160, 160, -160, 0.1, 100);
    camera.position.z = 10; camera.updateMatrixWorld();
    const vertices: number[] = [];
    for (let row = 2; row >= 0; row--) for (let col = 0; col < 4; col++) {
      const x = -145 + col * 74, y = -110 + row * 120;
      vertices.push(x,y,0, x+40,y,0, x+40,y+80,0, x,y,0, x+40,y+80,0, x,y+80,0);
    }
    const geometry = new BufferGeometry(); geometry.setAttribute('position', new BufferAttribute(Float32Array.from(vertices), 3));
    const mesh = new Mesh(geometry, new MeshBasicMaterial({ color: i ? '#35ac70' : '#b53a65' }));
    mesh.frustumCulled = false; mesh.rotation.z = 0.137 + i * 0.097; scene.add(mesh);
    const key = {}, rect = { x: i * 162, y: 0, width: 159, height: 180, above: 34 };
    page.place(key, rect);
    let pane: SharedPane | null = null;
    const draw = () => { if (!pane) return; const restore = runOnUp(camera, 180, 34); try { pane.render(scene, camera, grounds[i], 34); } finally { restore(); } };
    pane = page.attach(key, { scene, camera: () => camera, subject: mesh, orientation: mesh, redraw: draw,
      details: () => [{ meshes: [mesh], full: () => geometry.setDrawRange(0, vertices.length / 3) }] })!;
    panes.push(pane); meshes.push(mesh); cameras.push(camera); scenes.push(scene);
    geometry.setDrawRange(0, 6 * 6); draw();
  }
  const budgeted = read();
  for (let i = 0; i < 2; i++) {
    meshes[i].geometry.setDrawRange(0, 72);
    panes[i].render(scenes[i], cameras[i], grounds[i], 0);
  }
  const exactBody = read();
  for (let i = 0; i < 2; i++) {
    meshes[i].geometry.setDrawRange(0, 36);
    const restore = runOnUp(cameras[i], 180, 34);
    try { panes[i].render(scenes[i], cameras[i], grounds[i], 34); } finally { restore(); }
  }
  let presented = 0;
  const render = page.renderer.render.bind(page.renderer);
  page.renderer.render = (scene, camera) => {
    render(scene, camera);
    if (page.renderer.getRenderTarget() === null && (scene.children[0] as Mesh)?.material
        && 'uniforms' in ((scene.children[0] as Mesh).material as object)) presented++;
  };
  panes[0].refine(5.5); panes[1].refine(7.5);
  const deadline = performance.now() + 5000;
  while (presented < 2 && performance.now() < deadline) await new Promise(requestAnimationFrame);
  const refined = read(), band = Math.round(34 * page.renderer.getPixelRatio());
  const body = pixelDifference(exactBody, refined, W, H, { x: 0, y: band, width: W, height: H - band });
  const keptBand = pixelDifference(budgeted, refined, W, H, { x: 0, y: 0, width: W, height: band });
  const error = gl.getError(), actualRatio = page.renderer.getPixelRatio();
  for (const pane of panes) pane.dispose();
  for (const mesh of meshes) { mesh.geometry.dispose(); (mesh.material as MeshBasicMaterial).dispose(); }
  page.dispose(); host.remove();
  return { round, ratio: actualRatio, body, keptBand, presented, error };
};
