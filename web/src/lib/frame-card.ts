import type { CellIndex, SceneDocument, Settings, Vec3 } from "../types";
import { cameraIsMoved, type CameraFrame } from "../viewer/frame";
import { formatMeasurement, measure } from "./measure";
import { python } from "./snippet";
import { pythonKeyword } from "../state/python-parameters";
import { sitesOf } from "../document/sites";

/**
 * The frame card: which frame of which file is on screen and how it is looked
 * at, as text for a reader who has neither the screen nor the notebook
 * (`spec/panel/frame-card.md`).
 *
 * One fact a line, the key padded to a column. `cavitas.View(card)` reads back
 * `file`, `sha256`, `frame`, `title`, `select` and `view`
 * (`cavitas/studio/frame_card.py`); the other lines are for the reader. The
 * view says where the scene is looked from and through, and only where that
 * differs from the default: the figure's style is Export's to copy.
 *
 * The card opens with how cavitas was launched -- the notebook and its cell,
 * or the script and its line -- so a reader can find the code that built the
 * view; `file` and `sha256` follow only for a scene read from a file. The
 * frame's coordinates are never copied: a hundred lines of them is not what a
 * person or an agent reading the card needs.
 */

export const HEADER = "cavitas frame v1";
export const VIEW_SETTINGS = ["projection", "repeat", "window", "cut"] as const;

type ViewSettings = Pick<Settings, (typeof VIEW_SETTINGS)[number]>;

export interface CardInput {
  document: SceneDocument;
  title?: string;
  /** The frame on screen, 0-based. */
  frame: number;
  atoms: readonly { site: number; image: CellIndex; at: Vec3 }[];
  camera?: CameraFrame;
  settings: ViewSettings;
  defaults: ViewSettings;
}

const line = (key: string, value: string) => `${key.padEnd(8)} ${value}`;
/** Rounded to `digits` decimals, with no negative zero. */
const to = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits + 0;
const signed = (value: number, digits: number) => `${value >= 0 ? "+" : ""}${value.toFixed(digits)}`;

export function frameCard({ document, title, frame, atoms, camera, settings, defaults }: CardInput): string {
  const lines = [HEADER];
  const { source } = document;
  const count = document.frames?.count ?? 1;
  const { launch } = document;
  if (launch) {
    lines.push(line("from", `${launch.kind} ${launch.host}:${launch.path}${launch.line ? `:${launch.line}` : ""}`));
    if (launch.code) lines.push(line(launch.kind === "script" ? "line" : "cell", launch.code.split("\n").join(`\n${" ".repeat(9)}`)));
  }
  if (source) lines.push(line("file", `${source.host}:${source.path}`), line("sha256", source.sha256));
  if (source ? source.frames !== undefined : count > 1) lines.push(line("frame", `${frame} of ${source?.frames ?? count}`));
  if (title) lines.push(line("title", title));
  const label = document.frames?.labels[frame];
  if (label && !(/^\d+$/.test(label) && Number(label) === frame)) lines.push(line("label", label));

  const series = document.properties?.series;
  const energy = series?.energy?.[frame];
  const first = series?.energy?.[0];
  if (typeof energy === "number") {
    const relative = frame > 0 && typeof first === "number" ? `, ${signed(energy - first, 3)} eV relative to frame 0` : "";
    lines.push(line("energy", `${energy.toFixed(6)} eV${relative}`));
  }
  const fmax = series?.fmax?.[frame];
  if (typeof fmax === "number") lines.push(line("fmax", `${fmax.toFixed(3)} eV/Å`));

  if (atoms.length) {
    const named = atoms.map(({ site, image }) => {
      const cell = image.some((value) => value !== 0) ? ` (cell ${image.join(" ")})` : "";
      return `#${site} ${site < sitesOf(document).length ? sitesOf(document).symbol(site) : "X"}${cell}`;
    });
    lines.push(line("select", named.join(", ")));
    const measured = measure(atoms.map((atom) => atom.at), document.lattice);
    if (measured) {
      const chain = atoms.map((atom) => `#${atom.site}`).join("–");
      lines.push(line("measure", `${measured.kind} ${chain}: ${formatMeasurement(measured)}`));
    }
  }

  const framing = camera && {
    angles: camera.angles.map((value) => to(value, 1)) as Vec3,
    offset: camera.offset.map((value) => to(value, 1)) as Vec3,
    zoom: to(camera.zoom, 2),
  };
  const view = framing && cameraIsMoved(framing)
    ? [`camera_angles=${python(framing.angles)}`, `camera_offset=${python(framing.offset)}`, `camera_zoom=${python(framing.zoom)}`]
    : [];
  for (const key of VIEW_SETTINGS) {
    if (JSON.stringify(settings[key]) !== JSON.stringify(defaults[key])) view.push(`${pythonKeyword(key)}=${python(settings[key])}`);
  }
  if (document.featureSettings) view.push(`feature_settings=${python(document.featureSettings)}`);
  if (view.length) lines.push(line("view", view.join(", ")));
  if (document.layers && Object.keys(document.layers).length) lines.push(line("layers", JSON.stringify(document.layers)));
  return lines.join("\n");
}
