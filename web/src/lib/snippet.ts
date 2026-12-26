import type { CavityOverride, PartDocument, Pose, SceneDocument, Settings, Vec3 } from "../types";
import { pythonKeyword } from "../state/python-parameters";
import { cameraIsMoved, type CameraFrame } from "../viewer/frame";
import { round } from "./math";

export const python = (value: unknown): string => {
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "number") return String(round(value, 4));
  if (Array.isArray(value)) return `(${value.map(python).join(", ")})`;
  if (typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .map(([key, entry]) => `${JSON.stringify(key)}: ${python(entry)}`)
      .join(", ")}}`;
  }
  return JSON.stringify(value);
};

/** One resolved scene part written back in the public `parts=` vocabulary. */
function pythonPart(part: PartDocument): Record<string, unknown> {
  const edge = part.edge;
  return {
    sites: part.sites,
    ...(part.bonds?.length
      ? { bonds: part.bonds.map((bond) => bond.image
        ? [bond.start, bond.end, bond.image]
        : [bond.start, bond.end]) }
      : {}),
    ...(edge === null
      ? { edge: false }
      : edge
        ? {
            edge_color: edge.color,
            edge_width: edge.width,
            edge_through: edge.through,
            edge_opacity: edge.opacity,
          }
        : {}),
    ...(part.style?.opacity === undefined ? {} : { opacity: part.style.opacity }),
    ...(part.style?.periodicOpacity === undefined
      ? {}
      : { periodic_opacity: part.style.periodicOpacity }),
    ...(part.style?.fog === undefined ? {} : { fog: part.style.fog }),
    ...(part.style?.atomRadii === undefined ? {} : { atom_radii: part.style.atomRadii }),
    ...(part.style?.atomScale === undefined ? {} : { atom_scale: part.style.atomScale }),
    ...(part.style?.stickRadius === undefined ? {} : { stick_radius: part.style.stickRadius }),
    ...(part.style?.color === undefined ? {} : { color: part.style.color }),
    ...(part.style?.polyhedraColor === undefined ? {} : { polyhedra_color: part.style.polyhedraColor }),
    ...(part.style?.polyhedra === undefined ? {} : { polyhedra: part.style.polyhedra }),
  };
}

/** What a view holds besides its settings, each written back as the keyword that sets it. */
export interface SnippetScene {
  /** The live camera, taken when the button is pressed. */
  camera?: CameraFrame;
  /** Python's `cavity_overrides`: what the panel holds per cavity, keyed by label at `tolerance`. */
  cavityOverrides?: Record<string, CavityOverride>;
  /**
   * The grouping tolerance, when it is not the one the search wrote. Every cavity and guest below is keyed by the
   * label the grouping at this tolerance gives it, so the call has to say which tolerance it is.
   */
  tolerance?: number;
  /** The structure-local sets, including any sparse style edits made in the panel. */
  parts?: readonly PartDocument[];
  /** Where the settings of features stand. */
  featureSettings?: Record<string, Record<string, unknown>>;
  /** Python's `poses`: the guests moved from where they opened. */
  poses?: Record<string, Pose>;
}

/**
 * The `cavitas.View` call that reproduces what is currently on screen.
 *
 * Fiddling with sliders is how a figure gets found, and a script is how it gets
 * kept. Only the settings that differ from the defaults are written, so the
 * snippet says what was decided rather than restating everything. Every keyword
 * is the one the registry names (`state/python-parameters.ts`).
 */
export function settingsSnippet(settings: Settings, defaults: Settings, scene: SnippetScene = {}): string {
  const skip = new Set(["panelOpen", "panelWidth", "spin"]);
  const lines = ["cavitas.View(", "    framework,", "    cavities=analysis,"];
  if (scene.parts?.length) {
    lines.push(`    parts=${python(Object.fromEntries(scene.parts.map((part) => [part.name, pythonPart(part)])))},`);
  }
  for (const [key, value] of Object.entries(settings)) {
    if (skip.has(key)) continue;
    if (JSON.stringify(value) === JSON.stringify(defaults[key as keyof Settings])) continue;
    if (key === "repeat") {
      lines.push(`    repeat=${JSON.stringify(value)},`.replace(/"/g, "'"));
      continue;
    }
    if (key === "axes") {
      lines.push(`    axes=${pythonAxes(value as Settings["axes"], defaults.axes)},`);
      continue;
    }
    lines.push(`    ${pythonKeyword(key as keyof Settings)}=${python(value)},`);
  }
  if (scene.tolerance !== undefined) lines.push(`    cavity_tolerance=${python(scene.tolerance)},`);
  const styled: Record<string, CavityOverride> = {};
  for (const [label, style] of Object.entries(scene.cavityOverrides ?? {})) {
    if (Object.keys(style).length) styled[label] = style;
  }
  if (Object.keys(styled).length) lines.push(`    cavity_overrides=${python(styled)},`);
  if (scene.poses && Object.keys(scene.poses).length) lines.push(`    poses=${python(scene.poses)},`);
  if (scene.featureSettings) lines.push(`    feature_settings=${python(scene.featureSettings)},`);
  if (scene.camera && cameraIsMoved(scene.camera)) {
    for (const line of cameraSnippet(scene.camera).split("\n")) lines.push(`    ${line}`);
  }
  lines.push(")");
  return lines.join("\n");
}

/**
 * The three keywords that frame the view, ready to paste into a call.
 *
 * A camera found by dragging is kept by typing, and the fields say what to type
 * — but reading six numbers off the screen and retyping them into a notebook is
 * where a figure stops being reproducible. These are the same numbers in the
 * spelling `cavitas.View` takes, so they go straight into the call the notebook
 * already has rather than replacing it: the settings snippet on the Export tab
 * is the whole call, and this is the framing alone.
 */
export function cameraSnippet(camera: CameraFrame): string {
  return [
    `camera_angles=${python(camera.angles)},`,
    `camera_offset=${python(camera.offset)},`,
    `camera_zoom=${python(camera.zoom)},`,
  ].join("\n");
}

/**
 * The call that pins one guest to the pose now on screen.
 *
 * Which call it is depends on where the guest came from. A guest a search
 * placed is written as the `insert_guest` that puts it there again. A guest the
 * structure already held cannot be inserted — it is in the file — so it is
 * written as the `adjust_guest` that turns the one already sitting in that
 * cavity, which is the same six numbers read the same way.
 *
 * A sequence adds the one thing the fields on screen cannot carry: which image
 * they describe. The panel reads a pose against the frame in front of it, so
 * the call is addressed to that image and says so on its first line, and the
 * offset is written out as the distance from the cavity centre that
 * `adjust_guest` measures rather than as the nudge that was typed.
 */
export function poseSnippet(
  document: SceneDocument,
  label: string,
  pose: Pose,
  frame?: { index: number; caption?: string; center: Vec3 },
): string {
  const guest = document.guests.find((entry) => entry.label === label);
  if (!guest) return "";
  if (frame) {
    const shift = frame.center.map(
      (value, axis) => value + pose.shift[axis] - guest.center[axis],
    ) as Vec3;
    return [
      `# image ${frame.index}${frame.caption ? ` (${frame.caption})` : ""} of this sequence,`,
      `# as the panel has it. The offset is from cavity ${label}'s own centre.`,
      "adjust_guest(",
      "    image,",
      `    ${JSON.stringify(label)},`,
      "    cavities=analysis,",
      `    angles=${python(pose.angles)},`,
      `    shift=${python(shift)},`,
      ")",
    ].join("\n");
  }
  if (guest.source === "structure") {
    return [
      "adjust_guest(",
      "    structure,",
      `    ${JSON.stringify(label)},`,
      "    cavities=analysis,",
      `    angles=${python(pose.angles)},`,
      `    shift=${python(pose.shift)},`,
      ")",
    ].join("\n");
  }
  return [
    "insert_guest(",
    "    framework,",
    '    "GUEST",',
    `    cavity=${JSON.stringify(label)},`,
    "    cavity_analysis=analysis,",
    `    angles=${python(pose.angles)},`,
    `    shift=${python(pose.shift)},`,
    ")",
  ].join("\n");
}

/** The `axes=` a display is written back as, in the short forms Python takes. */
export function pythonAxes(axes: Settings["axes"], defaults: Settings["axes"]): string {
  if (!axes.show) return "False";
  const at =
    axes.anchor === "point" ? axes.point : axes.anchor === "box" ? `box ${axes.corner}` : axes.corner;
  const given: Record<string, unknown> = {};
  if (axes.anchor !== defaults.anchor || axes.corner !== defaults.corner || axes.anchor === "point") given.at = at;
  if (axes.size !== defaults.size || axes.unit !== defaults.unit) {
    given.size = axes.unit === "box" ? `${round(axes.size * 100, 2)}%` : axes.unit === "view" ? `${round(axes.size * 100, 2)}vmin` : axes.size;
  }
  if (axes.margin !== defaults.margin) given.margin = axes.margin;
  if (JSON.stringify(axes.labels) !== JSON.stringify(defaults.labels)) {
    given.labels = typeof axes.labels === "string" ? axes.labels : axes.labels.map((entry) => [entry.label, entry.vector]);
  }
  const keys = Object.keys(given);
  if (keys.length === 1 && keys[0] === "at" && typeof at === "string") return JSON.stringify(at);
  return python(given);
}
