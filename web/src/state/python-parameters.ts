import type { Settings } from "../settings/schema";
import { pythonName } from "../settings/registry";

/**
 * How Python reaches each control of the panel (`spec/panel/python-parameters.md`).
 *
 * A settings row is reached through its setting's keyword. Every other control carries `data-python="<name>"` naming
 * an entry here, and the browser check `scripts/python-parameters.test.mjs` fails on any control that has neither.
 *
 * - `setting`: writes settings, through the keywords listed.
 * - `scene`: state of this scene that is not a setting, through its own keyword.
 * - `camera`: the opening camera.
 * - `panel`: moves around the panel, copies, saves, searches or reads out; there is nothing for Python to name.
 */
export type ControlKind = "setting" | "scene" | "camera" | "panel";

export interface PanelControl {
  kind: ControlKind;
  python: readonly string[];
  app: string;
  label: string;
  help: string;
  /** The keyword's Python annotation, for a `scene` or `camera` keyword; a setting's comes from the schema. */
  type?: string;
}

export function pythonKeyword(key: keyof Settings): string {
  return pythonName(key);
}

const panel = (app: string, label: string, help: string): PanelControl => ({ kind: "panel", python: [], app, label, help });

export const PANEL_CONTROLS = {
  "atom-drawing": {
    kind: "setting", python: ["atom_radii", "atom_scale", "stick_radius"], app: "Structure", label: "Atoms and bonds",
    help: "The drawing presets and the atom and bond switches write these three settings.",
  },
  "axes-show": {
    kind: "setting", python: ["axes"], app: "Scene", label: "Axes",
    help: "axes=False hides the axis display; a corner name or a mapping places it.",
  },
  theme: {
    kind: "setting", python: ["theme"], app: "Scene", label: "Theme",
    help: "Sets the background, cell edges and guest edges at once.", type: "Literal[\"light\", \"dark\", \"print\"]",
  },
  "cavity-overrides": {
    kind: "scene", python: ["cavity_overrides"], app: "Cavities", label: "Group and cavity style",
    help: "Colour, fill opacity and visibility per family (\"A\") or per cavity (\"A1\"); a cavity's entry wins over its family's.",
    type: "Mapping[str, CavityOverride]",
  },
  "cavity-tolerance": {
    kind: "scene", python: ["cavity_tolerance"], app: "Cavities", label: "Tolerance",
    help: "The symmetry tolerance in ångström the cavities are grouped into families at; one of the values the search measured.",
    type: "float",
  },
  "guest-pose": {
    kind: "scene", python: ["poses"], app: "Cavities", label: "Guest pose",
    help: "Each guest's rotation in degrees and shift in ångström, keyed by the cavity label it sits in.",
    type: "Mapping[str, Pose]",
  },
  title: {
    kind: "scene", python: ["title"], app: "Scene", label: "Title",
    help: "The caption drawn on the scene.", type: "str",
  },
  box: {
    kind: "setting", python: ["box"], app: "Structure", label: "Lattice box",
    help: "Where the lattice box stands, as an origin, a site to centre on, or the box mapping the Lattice box page shows.",
    type: "Any",
  },
  cut: {
    kind: "setting", python: ["cut"], app: "Structure", label: "Cut plane",
    help: "The plane that clips the drawn structure, as (h, k, l) or a mapping with hkl and distance.",
    type: "Any",
  },
  camera: {
    kind: "camera", python: ["camera_angles", "camera_offset", "camera_zoom"], app: "Scene", label: "Camera",
    help: "The view the scene opens at, measured from the framing it would otherwise open at.",
  },
  "camera-view": {
    kind: "camera", python: ["camera_view"], app: "Scene", label: "Look along",
    help: "Open looking down x, y or z, or at the isometric view; camera_angles, when given, are used instead.",
    type: "Literal[\"x\", \"y\", \"z\", \"iso\"]",
  },
  "camera-fit": {
    kind: "camera", python: ["camera_fit"], app: "Scene", label: "Fit",
    help: "Open framing everything drawn, or only the central cell.",
    type: "Literal[\"all\", \"central\"]",
  },
  search: panel("Panel", "Search all settings", "Finds a setting; it changes nothing."),
  navigate: panel("Panel", "Pages and lists", "Opens a page, a cavity or a list; it changes nothing."),
  explain: panel("Panel", "Help", "Shows what a control does."),
  copy: panel("Panel", "Copy", "Copies a reading or a Python call to the clipboard."),
  save: panel("Export", "Save and download", "Writes a file through the browser; Python has save_structure and save_model."),
  "restore-defaults": panel("Scene", "Restore defaults", "Resets every setting; a call that names nothing opens at the defaults."),
  selection: panel("Selection", "Picking and finding atoms", "Picks and measures atoms on screen; Python reads them with view.selection."),
  layers: panel("Layers", "Layers", "Shows or hides one layer; Python has view.layers."),
  feature: panel("Features", "A feature's own controls", "Runs a feature's command or stands in what it draws on its page."),
  playback: panel("Scene", "Transition", "How a step between frames is drawn, set with transition and the playback settings."),
} as const satisfies Record<string, PanelControl>;

export type PanelControlName = keyof typeof PANEL_CONTROLS;

/** The `data-python` attribute a control carries. */
export const pythonControl = (name: PanelControlName) => ({ "data-python": name });
