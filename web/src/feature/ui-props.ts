/**
 * What the panel's controls take, for a feature that draws a page of its own with `api.ui`. `ui.ts` holds the controls to
 * it. Children and whatever else React draws are `any`, so that the package needs no React types beside it.
 */
import type { Settings } from "../types";

/** What stands inside: text, elements made with `ui.React.createElement`, or a list of them. */
type Children = any;

/** A component of the viewer's React (`api.ui.React`). */
export type Component<P = any> = (props: P) => any;

/** The panel's controls. Every one that is pressed or moved takes `ariaLabel`, what it is called where it is not seen. */
export interface Controls {
  /** A group of rows with room around it. */
  Section: Component<{ children: Children }>;
  /** A quiet sentence under a control. */
  Note: Component<{ children: Children }>;
  /** A name at the left and a control at the right; `info` stands behind an info mark, `hint` under the row. `quiet` is for a row that belongs to the one above. */
  Row: Component<{ label?: string; hint?: string; info?: Children; tone?: "plain" | "quiet"; children: Children }>;
  /** A row with a slider and its number; `steps` lists the values it may take, in place of `step`. */
  SliderRow: Component<{ label: string; value: number; onChange(value: number): void; min?: number; max?: number; step?: number; steps?: readonly number[]; decimals?: number; unit?: string; hint?: string; info?: Children; tone?: "plain" | "quiet" }>;
  /** A part of the page that opens and shuts. `id` is remembered, so begin it with your feature's id. `control` and `value` stand at its right; `inactive` dims it, or says why nothing in it applies. */
  Fold: Component<{ id: string; title?: Children; summary?: Children; value?: Children; control?: Children; info?: Children; flush?: boolean; inactive?: boolean | string; children: Children }>;
  /** A row that opens a page of its own; `label` says what a press does. */
  PageRow: Component<{ summary: Children; label: string; onOpen(): void; aside?: Children; nested?: boolean }>;
  /** Words that go to a fold of one of the viewer's own pages. */
  SectionLink: Component<{ tab: "structure" | "selection" | "summary" | "properties" | "scene" | "export"; fold: string; children: Children }>;
  Button: Component<{ children: Children; onClick?(): void; variant?: "solid" | "outline" | "quiet"; type?: "button" | "submit"; disabled?: boolean; className?: string }>;
  /** A button of one icon, `size` px wide; `title` is what it is called, shown beside it where `tooltip` names a side. */
  IconButton: Component<{ children: Children; title: string; onClick?(): void; active?: boolean; disabled?: boolean; size?: number; tooltip?: "left" | "right" | "bottom"; className?: string }>;
  /** An info mark whose text shows when it is pressed or pointed at; `of` names what it explains. */
  InfoButton: Component<{ text: Children; of: string }>;
  /** On or off. */
  Toggle: Component<{ checked: boolean; onChange(value: boolean): void; ariaLabel: string; disabled?: boolean }>;
  /** A box to tick, with a word beside it. */
  Check: Component<{ checked: boolean; onChange(value: boolean): void; label: string; ariaLabel: string; disabled?: boolean }>;
  Slider: Component<{ value: number; onChange(value: number): void; min?: number; max?: number; step?: number; ariaLabel: string; className?: string }>;
  /** One of a few choices; `wide` fills the row. */
  Segmented: Component<{ value: string; options: { value: string; label: Children; title?: string }[]; onChange(value: any): void; ariaLabel: string; wide?: boolean }>;
  NumberField: Component<{ value: number; onChange(value: number): void; min?: number; max?: number; decimals?: number; prefix?: string; suffix?: string; label?: string; ariaLabel?: string; className?: string }>;
  TextField: Component<{ value: string; onChange(value: string): void; ariaLabel: string; placeholder?: string; className?: string }>;
  /** A square of the colour that opens a picker; colours are `#rrggbb`. */
  ColorField: Component<{ value: string; onChange(value: string): void; ariaLabel: string; swatch?: string }>;
  /** A colour and an opacity side by side; `drawn` is the colour on screen where that is another. */
  Appearance: Component<{ name: string; color: string; opacity: number; onColor(value: string): void; onOpacity(value: number): void; drawn?: string }>;
  /** A name on a colour, as a mark's badge shows it. */
  Tag: Component<{ label: string; color: string; hidden?: boolean; ariaLabel?: string }>;
  /** A small word in a pill. */
  Badge: Component<{ tone: "solid" | "outline"; children: Children }>;
  /** The changed mark and the reset of one of the viewer's own settings, around what heads it. */
  SettingHeader: Component<{ settingKey: keyof Settings; also?: (keyof Settings)[]; children: Children }>;
  /** The six numbers and the handles that turn and move one molecule, by its name. */
  MoleculePose: Component<{ label: string }>;
}
