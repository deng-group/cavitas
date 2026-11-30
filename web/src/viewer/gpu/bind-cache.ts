/**
 * Bind groups made once and reused while what they hold stands (`spec/rendering/md60.md`): a frame asks for the same
 * groups as the frame before, and making one a draw a pass fed the collector. A group is found by its layout and the
 * identity of every resource in it, with a buffer range's offset and size; a resource replaced (a buffer made again)
 * has a new identity, so a stale group is never found. The map is emptied past `LIMIT` groups, and by `clear`.
 */

/** What one entry of a group holds: a buffer whole, a range of one, a texture view or a sampler. */
export type BindResource = GPUBuffer | { buffer: GPUBuffer; offset?: number; size?: number } | GPUTextureView | GPUSampler;

/** Groups kept before the map is emptied: a few frames' worth for a scene of many meshes. */
const LIMIT = 2048;

export interface BindCache {
  /**
   * The group of `layout` whose entries hold `resources` in order, at binding 0 up or at the binding numbers
   * `bindings` gives (a layout of sparse bindings); made the first time it is asked for.
   */
  groupOf(layout: GPUBindGroupLayout, resources: readonly BindResource[], bindings?: readonly number[]): GPUBindGroup;
  /** The default view of `texture`, made once. */
  viewOf(texture: GPUTexture): GPUTextureView;
  /** Forget every group (the device's resources given back). */
  clear(): void;
  /** Groups held now, for a check. */
  readonly size: number;
}

/** Whether `resource` is a range of a buffer, written as `{ buffer, offset, size }`. */
const isRange = (resource: BindResource): resource is { buffer: GPUBuffer; offset?: number; size?: number } =>
  typeof (resource as { buffer?: unknown }).buffer === "object" && (resource as { buffer?: unknown }).buffer !== null;

/** Whether `resource` is a buffer (it has a size and a usage; a view and a sampler have neither). */
const isBuffer = (resource: BindResource): resource is GPUBuffer =>
  typeof (resource as { usage?: unknown }).usage === "number" && typeof (resource as { size?: unknown }).size === "number";

/** A bind group cache for `device`. */
export function bindCacheFor(device: GPUDevice): BindCache {
  const ids = new WeakMap<object, number>();
  let next = 1;
  const groups = new Map<string, GPUBindGroup>();
  const views = new WeakMap<GPUTexture, GPUTextureView>();
  const idOf = (object: object): number => {
    let id = ids.get(object);
    if (id === undefined) ids.set(object, (id = next++));
    return id;
  };
  /** The key of one group: the layout's identity, then each resource's, a range with its offset and size. */
  const keyOf = (layout: GPUBindGroupLayout, resources: readonly BindResource[]): string => {
    let key = String(idOf(layout));
    for (const resource of resources) {
      key += isRange(resource) ? ` ${idOf(resource.buffer)}@${resource.offset ?? 0}+${resource.size ?? -1}` : ` ${idOf(resource)}`;
    }
    return key;
  };
  /** The entry for `resource` at `binding`, in the form `createBindGroup` takes. */
  const entryOf = (resource: BindResource, binding: number): GPUBindGroupEntry => ({
    binding, resource: isRange(resource) ? resource : isBuffer(resource) ? { buffer: resource } : (resource as GPUTextureView | GPUSampler),
  });
  return {
    groupOf(layout, resources, bindings) {
      const key = keyOf(layout, resources);
      let group = groups.get(key);
      if (group) return group;
      if (groups.size >= LIMIT) groups.clear();
      group = device.createBindGroup({ layout, entries: resources.map((resource, at) => entryOf(resource, bindings?.[at] ?? at)) });
      groups.set(key, group);
      return group;
    },
    viewOf(texture) {
      let view = views.get(texture);
      if (!view) views.set(texture, (view = texture.createView()));
      return view;
    },
    clear: () => groups.clear(),
    get size() {
      return groups.size;
    },
  };
}
