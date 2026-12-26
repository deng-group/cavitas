import { Eye, EyeOff, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { layerPrefix, plainLayers, useFeatures, type Command } from "../../feature/registry";
import { useContributed } from "../../feature/settings";
import type { FeaturePage as Pages } from "../../feature/types";
import { drawnByFeature } from "../../lib/feature-id";
import { layersFor, showLayer, useLayerList, type ListedLayer } from "../../state/layers";
import { useRuntime } from "../../state/runtime";
import { sceneLayersFor, useSceneLayerRevision } from "../../state/scene-layers";
import { Button, IconButton, Section } from "../../ui/controls";
import { ContributedRow } from "../settings/SettingRow";
import { InstalledDetails, InstalledTrouble } from "./FeaturesTab";
import { LayerCharts } from "./LayerCharts";

/** A feature's page: its layers, its settings, its commands, its charts, what it draws itself, then, where it was installed, what it is and Remove. */
export function FeaturePage({ id }: { id: string }) {
  const feature = useFeatures((state) => state.features.find((each) => each.id === id));
  const runtime = useRuntime();
  const listed = useLayerList((state) => state.layers).filter((layer) => layer.id.startsWith(layerPrefix(id)));
  useSceneLayerRevision((state) => state.revision);
  const followed = sceneLayersFor(runtime), answers = new Map(followed.now().map(({ id: layer, layer: drawn }) => [layer, drawn]));
  const worked = followed.ids().filter((layer) => layer.startsWith(layerPrefix(id)) && !listed.some((each) => each.id === layer) && (answers.has(layer) || !followed.visible(layer)));
  const layers = [...listed, ...worked.map((layer) => ({ id: layer, visible: followed.visible(layer) }))].filter((layer) => !answers.get(layer.id)?.passing);
  if (!feature) return null;
  if (feature.page) return <feature.page.Page />;
  return (
    <>
      <InstalledTrouble id={id} />
      {feature.slow && <p role="status" className="pb-1 text-[12px] leading-[1.45] text-ink">{feature.slow}</p>}
      <LayerRows layers={layers} prefix={layerPrefix(id)} />
      <SettingRows namespaces={[feature.namespace]} layers={layers} />
      {feature.commands.length > 0 && (
        <Section>
          {feature.commands.map((command) => <CommandButton key={command.title} command={command} />)}
        </Section>
      )}
      <LayerCharts of={layers} />
      {feature.element && <Drawn element={feature.element} />}
      <InstalledDetails id={id} />
    </>
  );
}

/** What the features put on one of the viewer's own pages. */
export function FeatureParts({ of: page }: { of: keyof NonNullable<Pages["parts"]> }) {
  const features = useFeatures((state) => state.features);
  return features.map(({ id, page: drawn }) => {
    const Part = drawn?.parts?.[page];
    return Part && <Part key={id} />;
  });
}

/** The layers no running feature drew: set from Python, by an agent or by the host, or come with the scene from a feature that is not here, which can be removed since nothing else would. */
export function LayersPage() {
  const layers = plainLayers(useLayerList((state) => state.layers), useFeatures((state) => state.features));
  return (
    <>
      <LayerRows layers={layers} prefix="" />
      <SettingRows namespaces={layers.flatMap(({ namespace }) => namespace ?? [])} layers={layers} />
      <LayerCharts of={layers} />
    </>
  );
}

/** A layer's name as its row says it: what it is called, in words. */
export function layerName(id: string): string {
  const words = id.split(":").at(-1)!.replace(/[._-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function LayerRows({ layers, prefix }: { layers: readonly ListedLayer[]; prefix: string }) {
  const runtime = useRuntime();
  if (!layers.length) return null;
  return (
    <Section>
      {layers.map(({ id, visible }) => {
        const name = layerName(id.slice(prefix.length));
        return (
          <div key={id} className="touch-row flex min-h-8 items-center justify-between gap-3" data-layer={id}>
            <span className="min-w-0 truncate text-[13px] text-ink">{name}</span>
            <span data-python="layers">
              <IconButton title={visible ? `Hide ${name}` : `Show ${name}`} size={28} onClick={() => void showLayer(runtime, id, !visible)}>
                {visible ? <Eye size={14} strokeWidth={1.75} /> : <EyeOff size={14} strokeWidth={1.75} />}
              </IconButton>
              {!prefix && drawnByFeature(id) && (
                <IconButton title={`Remove ${name}`} size={28} onClick={() => void layersFor(runtime).remove(id)}>
                  <X size={14} strokeWidth={1.75} />
                </IconButton>
              )}
            </span>
          </div>
        );
      })}
    </Section>
  );
}

/** The settings of `namespaces`, but for those that show and hide a layer, whose own row does. */
function SettingRows({ namespaces, layers }: { namespaces: readonly string[]; layers: readonly ListedLayer[] }) {
  const settings = useContributed((state) => state.settings);
  const own = [...settings.values()].filter((setting) => namespaces.includes(setting.namespace) && !layers.some(({ shownBy }) => shownBy === setting.key));
  return own.length > 0 && <Section>{own.map((setting) => <ContributedRow key={setting.key} setting={setting} />)}</Section>;
}

function CommandButton({ command }: { command: Command }) {
  const [working, setWorking] = useState(false);
  const run = async () => {
    setWorking(true);
    await command.run();
    setWorking(false);
  };
  return (
    <span className="grid" data-python="feature" aria-busy={working || undefined}>
      <Button variant="outline" disabled={working} onClick={() => void run()}>{command.title}</Button>
    </span>
  );
}

/** The element a feature draws in, stood on its page while that is open and kept as it was in between. */
function Drawn({ element }: { element: () => HTMLElement }) {
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const drawn = element();
    place.current?.append(drawn);
    return () => drawn.remove();
  }, [element]);
  return <div ref={place} className="py-2" data-python="feature" />;
}
