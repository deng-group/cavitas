/** A feature's id, and what stands under it: its layers and its settings (`spec/engine/extensions.md`). */
export const FEATURE_ID = /^[A-Za-z0-9][A-Za-z0-9-]*(\.[A-Za-z0-9][A-Za-z0-9-]*)+$/;

/** The layers of a feature stand under its id, so two features may each have a `path`. */
export const layerPrefix = (id: string): string => `${id}:`;

/** Whether a layer is one a feature drew, here or where the scene was made. */
export const drawnByFeature = (layer: string): boolean => layer.includes(":") && FEATURE_ID.test(layer.slice(0, layer.indexOf(":")));

/** The namespace a feature's settings stand under: its id, as a Python name is written. A namespace is its own. */
export const namespaceOf = (id: string): string => id.toLowerCase().replaceAll("-", "_").replace(/(^|\.)(\d)/g, "$1n$2");
