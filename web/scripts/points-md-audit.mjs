/** Test-only browser instrumentation. No renderer or public API changes. */
export function installDashAudit() {
  const names = ['positionsBefore', 'positionsFrom', 'positionsTo', 'positionsAfter'];
  const records = new Map();
  const buffers = new WeakMap();
  const sources = new WeakMap();
  // The position buffers of every draw made, by their numbers: a draw's rows may be the shared store's encoding, so it is
  // told by the positions it reads (`gpu/row-store.ts`).
  const bindings = new Map();
  // What a group of seven bindings reads at 1..4 and writes at 5: the shared positions stage's blends (`gpu/positions-stage.ts`).
  const written = new Map(), blends = new Set();
  let nextBuffer = 0, nextSource = 0;
  function sourceOf(data) {
    const key = ArrayBuffer.isView(data) ? data.buffer : data;
    if (!key || typeof key !== 'object') return null;
    if (!sources.has(key)) sources.set(key, ++nextSource);
    return sources.get(key);
  }
  const create = GPUDevice.prototype.createBuffer;
  GPUDevice.prototype.createBuffer = function (descriptor) {
    const buffer = create.call(this, descriptor);
    const record = { id: ++nextBuffer, bytes: descriptor.size, source: null, destroyed: false };
    records.set(record.id, record); buffers.set(buffer, record);
    return buffer;
  };
  const destroy = GPUBuffer.prototype.destroy;
  GPUBuffer.prototype.destroy = function () {
    const record = buffers.get(this); if (record) record.destroyed = true;
    return destroy.call(this);
  };
  const write = GPUQueue.prototype.writeBuffer;
  GPUQueue.prototype.writeBuffer = function (buffer, offset, data, ...rest) {
    const record = buffers.get(buffer); if (record) record.source = sourceOf(data);
    return write.call(this, buffer, offset, data, ...rest);
  };
  const bind = GPUDevice.prototype.createBindGroup;
  GPUDevice.prototype.createBindGroup = function (descriptor) {
    const entries = new Map(Array.from(descriptor.entries, entry => [entry.binding, entry.resource?.buffer]));
    const idsAt = first => names.map((_, i) => buffers.get(entries.get(first + i))?.id ?? null);
    if (entries.size === 7 && entries.has(5)) written.set(buffers.get(entries.get(5))?.id, idsAt(1));
    // The actual draw layout binds the four positions at 7..10, or their blend at 8.
    if (entries.has(10)) {
      const drawn = idsAt(7);
      if (written.has(drawn[1])) blends.add(drawn[1]);
      bindings.set(drawn.join(), drawn);
    }
    return bind.call(this, descriptor);
  };
  window.__pointsDashAudit = () => {
    const viewer = window.cavitas.renderer();
    const meshes = []; viewer.subject.traverse(mesh => { if (mesh.material) meshes.push(mesh); });
    const points = meshes.find(mesh => mesh.userData.points);
    if (!points) throw new Error('audit: no points scene');
    const runTextures = names.map(name => points.material.uniforms[name].value);
    const dashMeshes = meshes.filter(mesh => mesh.material.userData.imposter === 'cylinder');
    if (!dashMeshes.length) throw new Error('audit: no generated dash geometry');
    const indices = new Set(), ownTextures = new Set(), rows = [];
    const groups = dashMeshes.map(mesh => {
      const u = mesh.material.uniforms;
      const textures = names.map(name => u[name].value);
      textures.forEach(texture => ownTextures.add(texture));
      const rowTexture = u.instanceRows.value;
      const data = rowTexture.image.data;
      const count = mesh.geometry.drawRange.count / mesh.userData.corners;
      if (!Number.isInteger(count) || data.length < count * 28) throw new Error('audit: missing generated bond rows');
      for (let i = 0; i < count; i++) {
        indices.add(data[i * 28]); indices.add(data[i * 28 + 1]);
        if (data[i * 28 + 11] >= 0) indices.add(data[i * 28 + 11]);
      }
      rows.push(count);
      const weights = u.curved.value ? u.weights.value.toArray() : [0, 1 - u.phase.value, u.phase.value, 0];
      const reads = ids => ids.every((id, slot) => !weights[slot] || records.get(id)?.source === sourceOf(textures[slot].image.data));
      // A blend's buffer is kept as the frames it is made from change, so what it was last made from is read now.
      const ids = [...bindings.values()].map(drawn => written.get(drawn[1]) ?? drawn).findLast(reads);
      return { weights, textures: textures.map(texture => ({ id: texture.uuid, source: sourceOf(texture.image.data),
        width: texture.image.width, height: texture.image.height, packed: Boolean(texture.userData.packed),
        aliasesRun: runTextures.some(run => run === texture || run.image.data.buffer === texture.image.data.buffer) })), buffers: ids ?? null,
        bindingsMatch: Boolean(ids) };
    });
    const ownSources = new Set([...ownTextures].map(texture => sourceOf(texture.image.data)));
    const kept = [...records.values()].filter(record => !record.destroyed && ownSources.has(record.source));
    const blended = [...blends].map(id => records.get(id)).filter(record => !record.destroyed).map(record => record.bytes);
    const active = new Set(groups.flatMap(group => group.buffers?.filter((_, slot) => group.weights[slot] !== 0) ?? []));
    const live = kept.filter(record => active.has(record.id));
    const spare = kept.filter(record => !active.has(record.id));
    return { sites: points.userData.points.source.sites, unique: indices.size, maximumIndex: [...indices].reduce((maximum, index) => Math.max(maximum, index), -1),
      validIndices: [...indices].every(index => Number.isInteger(index) && index >= 0), rows,
      groups, live, spare, blended, bytes: kept.reduce((sum, record) => sum + record.bytes, 0), card: window.cavitas.webGpuBytes() };
  };
}

/** Force the same four-sample phase on every backend, after each required frame is exact. */
export async function interiorDashSample(page) {
  for (const frame of [4, 5, 6, 7]) {
    await page.evaluate(frame => window.cavitas.setFrame(frame), frame);
    await page.waitForFunction(frame => window.cavitas.frameStream().exact(frame), frame, { timeout: 60_000 });
  }
  await page.evaluate(() => window.cavitas.setFrame(5));
  return page.evaluate(async () => {
    const viewer = window.cavitas.renderer();
    for (let attempt = 0; attempt < 120; attempt++) {
      if (window.cavitas.setPhase(5, 6, 0.5)) {
        viewer.draw();
        const sample = window.__pointsDashAudit();
        // setPhase may draw the chord while the fourth frame is still composing.
        if (sample.groups.every(group => group.weights.every(weight => weight !== 0))) return sample;
      }
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    throw new Error('four exact frames did not compose an interior phase');
  });
}

/** Account for the generated compact geometry, padded textures and retained GPU spares together. */
export function compactDashChecks(sample) {
  const width = Math.min(2048, Math.max(1, sample.unique));
  const height = Math.ceil(Math.max(1, sample.unique) / width);
  const frameBytes = 16 * width * height;
  const bound = 4 * frameBytes;
  const held = [...sample.live, ...sample.spare];
  const textures = sample.groups.flatMap(group => group.textures);
  return {
    bound,
    compact: sample.unique > 0 && sample.validIndices && sample.maximumIndex === sample.unique - 1 &&
      textures.every(texture => !texture.aliasesRun && !texture.packed && texture.width === width && texture.height === height),
    bindings: sample.groups.every(group => group.bindingsMatch),
    bounded: held.length <= 4 && sample.spare.length <= 2 && held.every(buffer => buffer.bytes === frameBytes) &&
      sample.bytes > 0 && sample.bytes <= bound && sample.blended.length <= 2 && sample.blended.every(bytes => bytes <= frameBytes) &&
      sample.card.positions === sample.bytes + sample.blended.reduce((sum, bytes) => sum + bytes, 0),
    detail: JSON.stringify({ sites: sample.unique, rows: sample.rows, shape: [width, height],
      weights: sample.groups.map(group => group.weights), live: sample.live.length, spare: sample.spare.length, blended: sample.blended,
      bytes: sample.card.positions, bound, pointFrames: sample.card.pointFrames }),
  };
}
