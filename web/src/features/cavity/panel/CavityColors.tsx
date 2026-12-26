import { colormaps, type Settings } from "../../../feature/public";
import { ui, useScene } from "../../../feature/ui";
import type { CavityDocument } from "../document";
import { paintMarks } from "../by-hand";
import { admitted } from "../marks";
import { cavityPaint, type PaintScale, type SizeScale } from "../paint";
import { useCavities } from "./context";

const { scaleGradient } = colormaps;
const { Button, Fold, Note, NumberField, Row, Segmented, SliderRow, Toggle } = ui;

const COLOR_BY: { value: Settings["cavityColorBy"]; label: string; title: string }[] = [
  { value: "group", label: "Group", title: "One colour per symmetry family" },
  { value: "size", label: "Size", title: "A colour read off each cavity's free radius" },
];

const SPACINGS: { value: Settings["cavitySizeSpacing"]; label: string; title: string }[] = [
  { value: "linear", label: "Linear", title: "Colour in proportion to the radius" },
  { value: "log", label: "Log", title: "Equal steps per ratio: small radii spread out, large ones gather" },
  { value: "rank", label: "Rank", title: "One equal step per distinct radius, however close two of them are" },
];

const SCALES: { value: SizeScale; label: string; title: string }[] = [
  { value: "viridis", label: "Gradient", title: "Viridis: even steps of lightness, readable in any colour vision" },
  { value: "plasma", label: "Warm", title: "Plasma: deep blue through magenta to orange, saturated enough for a light fill" },
  { value: "turbo", label: "Rainbow", title: "Turbo: more distinct hues across the same range" },
];

/**
 * What a marker's colour says: which family the cavity belongs to, or a
 * quantity read off a continuous scale.
 *
 * The scheme is `cavityPaint`'s, so this fold only chooses it and draws what
 * the chosen paint reports: a scheme with a scale gets the scale's choice and
 * its legend, whatever quantity it reads.
 */
export function CavityColors() {
  const document = useScene((state) => state.document);
  const settings = useScene((state) => state.settings);
  const { api } = useCavities();
  const paint = (values: Partial<Settings>) => paintMarks(api.scene, values);
  const { scale } = cavityPaint(document, settings);

  return (
    <Fold id="cavities.colors" title="Colour" value={`by ${settings.cavityColorBy}`}>
      <Row settingKey="cavityColorBy">
        <Segmented
          value={settings.cavityColorBy}
          options={COLOR_BY}
          onChange={(cavityColorBy) => paint({ cavityColorBy })}
          ariaLabel="Colour cavities by"
        />
      </Row>
      {scale && (
        <>
          <Row settingKey="cavityColorScale">
            <Segmented
              value={settings.cavityColorScale}
              options={SCALES}
              onChange={(cavityColorScale) => paint({ cavityColorScale })}
              ariaLabel="Colour scale"
            />
          </Row>
          {settings.cavityColorBy === "size" && (
            <Row settingKey="cavitySizeSpacing">
              <Segmented
                value={settings.cavitySizeSpacing}
                options={SPACINGS}
                onChange={(cavitySizeSpacing) => paint({ cavitySizeSpacing })}
                ariaLabel="Size spacing"
              />
            </Row>
          )}
          <ScaleLegend scale={scale} cavities={admitted(document.cavities, settings)} />
          <ColorRange scale={scale} />
          {settings.cavityColorBy === "size" && <SizeRangePin scale={scale} />}
        </>
      )}
    </Fold>
  );
}

/**
 * The bar a colour in the scene is read off: its ends are the values the scale
 * spans, and each tick under it is a cavity on show.
 */
function ScaleLegend({ scale, cavities }: { scale: PaintScale; cavities: CavityDocument[] }) {
  const [low, high] = scale.range;
  const values = [...new Set(cavities.map(scale.valueOf))];
  return (
    <div data-scale-legend className="grid gap-0.5 py-1">
      <div className="h-2.5 rounded-full" style={{ backgroundImage: scaleGradient(scale.scale, scale.window) }} />
      <div className="relative mx-[5px] h-1.5">
        {values.map((value) => (
          <span
            key={value}
            className="absolute inset-y-0 w-px -translate-x-1/2 bg-ink-faint"
            style={{ left: `${100 * scale.position(value)}%` }}
          />
        ))}
      </div>
      <div className="flex justify-between font-mono text-[11px] tabular-nums text-ink-faint">
        <span>{low.toFixed(2)} {scale.unit}</span>
        <span>{high.toFixed(2)} {scale.unit}</span>
      </div>
    </div>
  );
}

/**
 * Which part of the scale the colours are taken from. It opens on the part that
 * stands out from the background, and moving either end sets both.
 */
function ColorRange({ scale }: { scale: PaintScale }) {
  const { api } = useCavities();
  const paint = (values: Partial<Settings>) => paintMarks(api.scene, values);
  const [from, to] = scale.window;
  return (
    <>
      <SliderRow settingKey="cavityColorRange"
        label="Colour from"
        hint="Where on the scale the smallest radius is coloured"
        value={from}
        onChange={(value) => paint({ cavityColorRange: [Math.min(value, to), to] })}
      />
      <SliderRow settingKey="cavityColorRange"
        label="Colour to"
        hint="Where on the scale the largest radius is coloured"
        value={to}
        onChange={(value) => paint({ cavityColorRange: [from, Math.max(value, from)] })}
      />
      {scale.automatic ? (
        <Note>Chosen so each end stands out from the background at 3:1.</Note>
      ) : (
        <Row label="Set by hand" hint="Go back to the range chosen for the background">
          <Button onClick={() => paint({ cavityColorRange: null })}>Auto</Button>
        </Row>
      )}
    </>
  );
}

/** Holding the size scale's ends at chosen radii rather than the ones the scenes span. */
function SizeRangePin({ scale }: { scale: PaintScale }) {
  const settings = useScene((state) => state.settings);
  const { api } = useCavities();
  const paint = (values: Partial<Settings>) => paintMarks(api.scene, values);
  const [low, high] = scale.range;
  const pinned = settings.cavitySizeRange !== null;
  return (
    <>
      <Row settingKey="cavitySizeRange"
        label="Pin range"
        hint="Hold the ends of the scale at fixed radii; otherwise they are the smallest and largest cavity over every frame, and over every framework shown with this one"
      >
        <Toggle
          checked={pinned}
          onChange={(pin) =>
            paint({ cavitySizeRange: pin ? [low, high] : null })
          }
          ariaLabel="Pin the size scale's range"
        />
      </Row>
      {pinned ? (
        <Row settingKey="cavitySizeRange" label="Range · Å" hint="The free radii at the two ends of the scale">
          <NumberField
            value={low}
            onChange={(value) => paint({ cavitySizeRange: [value, high] })}
            min={0}
            decimals={2}
            ariaLabel="Smallest radius on the scale"
            className="w-16"
          />
          <NumberField
            value={high}
            onChange={(value) => paint({ cavitySizeRange: [low, value] })}
            min={0}
            decimals={2}
            ariaLabel="Largest radius on the scale"
            className="w-16"
          />
        </Row>
      ) : (
        scale.linked && <Note>The ends are shared with every framework shown with this one.</Note>
      )}
    </>
  );
}
