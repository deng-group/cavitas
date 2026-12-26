/** The cavities as the space each one owns, and as the channels a solid leaves empty (`spec/rendering/cavities.md`). */
import { motionDamping, type FrameRegions, type Regions, type SceneInputs } from "../../feature/public";
import type { CavityDocument } from "./document";
import { cavityPaint } from "./paint";
import { cavitiesOnFrame, cavityTrack, searchedFrame, standsFor } from "./track";

/**
 * In region mode, every cavity's region: a followed sequence's frame by frame, each region in the colour its cavity has
 * on that frame, or else the regions of the frame the scene opened on.
 *
 * In channel mode the same regions turned inside out: the cell is filled with one solid wherever no drawn region is, so
 * each cavity is the empty channel it cuts through it, the solid in `channelWallColor`.
 */
export function cavityRegions({ document, settings, overrides }: SceneInputs): Regions | null {
  if (!settings.showCavities || settings.cavityMode === "spheres") return null;
  const opacity = Math.max(settings.cavityOpacity, 0.05);
  const inverse = settings.cavityMode === "channels" ? { color: settings.channelWallColor } : undefined;
  // A region is its lead cavity's colour under the scheme the panel chose, as its badge is: by size, the free radius read
  // off the scale. A cavity hidden or recoloured on the Cavities page is hidden or recoloured in its region too, and drawn
  // at its own opacity there. The channels have no list to hide one from, so every one is cut: a cavity hidden before the
  // switch is not filled.
  const scheme = cavityPaint(document, settings);
  const paint = (label: string | null | undefined, lead: CavityDocument | undefined, color: string | null | undefined) => {
    if (inverse) return { tone: "#ffffff", opacity };
    const own = label ? overrides[label] : undefined;
    const drawn = own?.color ?? (lead ? scheme.colorOf(lead) : color);
    return { tone: own?.hidden || !drawn ? null : drawn, opacity: own?.opacity ?? opacity };
  };
  const shared = {
    opacity,
    copies: { cells: settings.showPeriodicCavities, opacity: settings.periodicCavityOpacity },
    // Outlined on the screen as a drawing outlines a 3-D shape, by their own settings and not the spheres' rim.
    outline: settings.regionOutline === "none" ? null : {
      edges: settings.regionOutline === "edges",
      creases: settings.regionCrease,
      width: Math.min(8, Math.max(0.5, settings.regionOutlineWidth)),
      color: settings.regionOutlineColor,
      opacity: Math.min(1, Math.max(0, settings.regionOutlineOpacity)),
    },
    ...(inverse ? { inverse } : {}),
  };
  const perFrame = cavityTrack(document)?.regions;
  if (perFrame) {
    const frames = Array.from({ length: document.frames?.count ?? perFrame.length }, (_, frame): FrameRegions | null => {
      const regions = perFrame[searchedFrame(document, frame)];
      if (!regions) return null;
      const onFrame = new Map(cavitiesOnFrame(document, frame, motionDamping(settings)).map((cavity) => [cavity.label, cavity]));
      const painted = regions.labels.map((label) => {
        const lead = label ? onFrame.get(label) : undefined;
        return paint(label, lead, lead?.color);
      });
      return { grid: regions.grid, labels: regions.labels, colors: painted.map((one) => one.tone), opacities: painted.map((one) => one.opacity) };
    });
    return { ...shared, frames, standsFor: standsFor(document, true) };
  }
  const own = document.cavityRegions;
  if (!own?.grid) return null;
  const leads = new Map(document.cavities.map((cavity) => [cavity.label, cavity]));
  const painted = own.regions.map((region) => paint(region.label, leads.get(region.label), region.color));
  return { ...shared, frames: [{ grid: own.grid, colors: painted.map((one) => one.tone), opacities: painted.map((one) => one.opacity) }], standsFor: standsFor(document, false) };
}

/** What the regions are drawn from: the same parts, the same regions. */
export const regionsReadFrom = ({ document, settings, overrides }: SceneInputs): readonly unknown[] => [
  document.cavities, document.cavityRegions, document.frames?.cavityTrack, document.frames?.count, document.lattice, overrides, cavityPaint(document, settings).key,
  JSON.stringify([settings.showCavities, settings.cavityMode, settings.cavityOpacity, settings.channelWallColor, settings.showPeriodicCavities, settings.periodicCavityOpacity,
    settings.regionOutline, settings.regionCrease, settings.regionOutlineWidth, settings.regionOutlineColor, settings.regionOutlineOpacity, motionDamping(settings)]),
];
