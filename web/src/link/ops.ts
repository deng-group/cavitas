/**
 * The agent channel's Workspace messages, carried out on a replica (`spec/desktop/cloud-link.md`, "The two sides").
 *
 * The cloud service answers `tab.open`, `group.split` and the rest with these, so an agent asks it exactly what it
 * asks the Mac app, and gets the same shape back. Each message turns into changes of the replica's fields, which the
 * caller passes to its links. The strip and its splits move with the Workspace model the app itself uses
 * (`workspace/model.ts`), so a split means the same thing on every side.
 */
import {
  addTab, allTabs, entryGroups, focusTab, focusedTab, groupOf, layoutOf, publicLayout, removeTab, stripGroups,
  type Model,
} from "../workspace/model";
import { FIELD, type Change, type Replica, type Source, type TabRecord } from "./replica";
import { checkValue, pythonName, settingByName } from "../settings";

/** The frame mode and the links of a Workspace, as `group.set` takes them. */
export interface GroupSettings {
  distribution: "leading" | "normalize";
  link: { rotation: boolean; pan: boolean; zoom: boolean; playhead: boolean };
}

const DEFAULT_LINK: GroupSettings["link"] = { rotation: true, pan: true, zoom: true, playhead: true };

/** A refusal in the agent channel's shape: what was wrong, and the call that fixes it. */
export class Refusal extends Error {
  constructor(readonly missing: string, readonly fix: string) {
    super(missing);
  }
}

export class WorkspaceOps {
  constructor(readonly replica: Replica, readonly ws: string, readonly by?: string) {}

  private set(field: string, value: unknown, out: Change[]): void {
    out.push(this.replica.set(this.ws, field, value, this.by));
  }

  private model(): Model {
    return this.replica.layout(this.ws);
  }

  private need(tab: unknown): string {
    if (typeof tab === "string" && this.replica.tabs(this.ws).has(tab)) return tab;
    const known = [...this.replica.tabs(this.ws).keys()];
    throw new Refusal(`no tab is called ${String(tab ?? "(none)")}; the tabs are ${known.join(", ") || "none"}`, "cavitas state");
  }

  /** The Workspace as `app.state` gives it on the Mac: tabs named by their shared ids. */
  state(): Record<string, unknown> {
    const model = this.model();
    const tabs = this.replica.tabs(this.ws);
    const group = (this.replica.get(this.ws, FIELD.distribution) as GroupSettings["distribution"] | null) ?? "leading";
    return {
      workspace: this.ws,
      peer: this.replica.peer,
      groups: stripGroups(model).map((record) => ({ id: record.id, tabs: record.tabs.slice(), active: record.active })),
      layout: publicLayout(layoutOf(model)),
      strip: model.entries.map((entry) => ({
        id: entry.id, tabs: entryGroups(model, entry).flatMap((record) => record.tabs), layout: publicLayout(entry.layout),
      })),
      showing: model.showing,
      tabs: allTabs(model).filter((tab) => tabs.has(tab)).map((tab) => {
        const record = tabs.get(tab)!;
        return { pane: tab, id: sourceName(record.source), title: record.title, source: record.source,
          frame: (this.replica.get(this.ws, FIELD.frame(tab)) as number | null) ?? 0 };
      }),
      distribution: group,
      link: { ...DEFAULT_LINK, ...(this.replica.get(this.ws, FIELD.link) as Partial<GroupSettings["link"]> | null) },
      focused: focusedTab(model),
    };
  }

  /** Open a source as a tab: a lone tab after the one showing, or beside a tab's group with `split`. */
  open(source: Source, title: string, place: { group?: string; split?: "right" | "down" } = {}): { pane: string; changes: Change[] } {
    const out: Change[] = [];
    const tab = this.replica.newTab();
    const record: TabRecord = { source, title };
    this.set(FIELD.tab(tab), record, out);
    const side = place.split === "down" ? "down" : place.split === "right" ? "right" : undefined;
    this.set(FIELD.layout, addTab(this.model(), tab, { group: place.group, side }), out);
    return { pane: tab, changes: out };
  }

  close(tab: unknown): Change[] {
    const pane = this.need(tab);
    const out: Change[] = [];
    this.set(FIELD.layout, removeTab(this.model(), pane), out);
    this.set(FIELD.tab(pane), null, out);
    return out;
  }

  focus(tab: unknown): Change[] {
    const pane = this.need(tab);
    const out: Change[] = [];
    this.set(FIELD.layout, focusTab(this.model(), pane), out);
    return out;
  }

  /** The tab beside itself in a split, as the app's `group.split`: a second tab on the same source. */
  split(tab: unknown, direction: unknown): { pane: string; changes: Change[] } {
    const pane = this.need(tab);
    if (direction !== "right" && direction !== "down") throw new Refusal("group.split takes direction right or down", "cavitas split PANE right");
    const record = this.replica.tabs(this.ws).get(pane)!;
    const group = groupOf(this.model(), pane);
    const opened = this.open(record.source, record.title, { group: group?.id, split: direction });
    return opened;
  }

  setGroup(params: { distribution?: unknown; link?: unknown }): Change[] {
    const out: Change[] = [];
    if (params.distribution !== undefined) {
      if (params.distribution !== "leading" && params.distribution !== "normalize")
        throw new Refusal(`frames are leading or normalize, not ${String(params.distribution)}`, "cavitas frames normalize");
      this.set(FIELD.distribution, params.distribution, out);
    }
    if (params.link !== undefined) {
      const now = { ...DEFAULT_LINK, ...(this.replica.get(this.ws, FIELD.link) as Partial<GroupSettings["link"]> | null) };
      for (const [key, value] of Object.entries(params.link as Record<string, unknown>)) {
        if (!(key in DEFAULT_LINK) || typeof value !== "boolean")
          throw new Refusal(`a link is rotation, pan, zoom or playhead, on or off; not ${key}=${String(value)}`, "cavitas link rotation=on");
        now[key as keyof GroupSettings["link"]] = value;
      }
      this.set(FIELD.link, now, out);
    }
    return out;
  }

  /**
   * A tab's frame, camera and settings, as `view.set` sets them. Each setting is a field of its own, so two sides
   * changing two settings both keep theirs. `options` is checked by the settings component before it gets here.
   */
  view(tab: unknown, params: { frame?: unknown; camera?: unknown; options?: unknown; selection?: unknown }): Change[] {
    const pane = this.need(tab);
    const out: Change[] = [];
    if (params.frame !== undefined) {
      if (!Number.isInteger(params.frame) || (params.frame as number) < 0) throw new Refusal(`a frame is a whole number from 0, not ${String(params.frame)}`, "cavitas set --frame 0");
      this.set(FIELD.frame(pane), params.frame, out);
    }
    if (params.camera !== undefined) this.set(FIELD.camera(pane), params.camera, out);
    if (params.selection !== undefined) this.set(FIELD.selection(pane), params.selection, out);
    if (params.options !== undefined) {
      if (typeof params.options !== "object" || params.options === null || Array.isArray(params.options))
        throw new Refusal("options is a record of keyword = value", "cavitas keywords");
      // Checked at the link's door, every option or none: each is stored under its one Python name, so every side
      // reads it the same whichever name the agent used (`background`, `background_color`, `backgroundColor`).
      const checked: [string, unknown][] = [];
      for (const [name, value] of Object.entries(params.options)) {
        const key = settingByName(name);
        if (!key) throw new Refusal(`${name} is not a setting`, "cavitas keywords  # every keyword and its type");
        const read = checkValue(key, value);
        if (!read.ok) throw new Refusal(`${name}: ${read.reason}`, "cavitas keywords");
        checked.push([pythonName(key), read.value]);
      }
      for (const [python, value] of checked) this.set(FIELD.setting(pane, python), value, out);
    }
    return out;
  }

  /** A tab's frame, camera, selection and settings, each with who set it last. */
  viewState(tab: unknown): Record<string, unknown> {
    const pane = this.need(tab);
    const prefix = `pane/${pane}/setting/`;
    const options: Record<string, unknown> = {};
    const setBy: Record<string, unknown> = {};
    for (const change of this.replica.changes(this.ws)) {
      if (!change.field.startsWith(prefix)) continue;
      const key = change.field.slice(prefix.length);
      options[key] = change.value;
      setBy[key] = { by: change.by ?? null, at: change.at };
    }
    return {
      pane,
      frame: this.replica.get(this.ws, FIELD.frame(pane)) ?? 0,
      camera: this.replica.get(this.ws, FIELD.camera(pane)),
      selection: this.replica.get(this.ws, FIELD.selection(pane)),
      options,
      set_by: setBy,
    };
  }
}

/** What the app calls a tab's file: its path, or the linked page's address. */
export function sourceName(source: Source): string {
  return source.kind === "file" ? source.path : `linked:${source.url}`;
}
