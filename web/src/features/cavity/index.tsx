/** Cavity: finding the empty space of a structure and drawing it. A feature like any other, given to every viewer. */
import type { ComponentType } from "react";
import type { Feature, FeatureApi, FeaturePage } from "../../feature/public";
import type { CavityDocument, SceneDocument } from "./document";
import { cavityLayer } from "./layer";
import { CavityContext } from "./panel/context";
import { CavityEyeButton, CavityPage, CavityPageHeading } from "./panel/CavityPage";
import { CavityCopies, CavitySettings } from "./panel/CavitySettings";
import { CavityTab } from "./panel/CavityTab";
import { awaited, cavitySearch, searchUnasked } from "./search";

export const cavity: Feature = {
  id: "cavitas.cavity",
  name: "Cavities",
  engineApi: ">=0.2 <0.3",
  // The Circle of the icon set the other tiles are drawn with.
  icon: "M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0",
  activate(api) {
    const { scene } = api, search = cavitySearch(api);
    const drawAgain = api.layers.follow("cavities", cavityLayer(awaited(api, search)));
    search.subscribe(({ failed, running, following, progress }, before) => {
      if (failed !== before.failed) drawAgain();
      api.working("search", running ? { said: "Searching cavities…" } : null);
      api.working("cavities", following
        ? { said: progress ? `Cavities: ${progress.done} of ${progress.total} frames searched` : "Following cavities…", ...(progress ? { progress } : {}) } : null);
    });
    searchUnasked(api, search);
    api.panel(pagesOf(api, search));
    api.agent({
      state: {
        cavities: () => {
          const { document } = scene.get(), { running, following, progress, failed } = search.getState();
          return {
            count: document.cavities.length, running, following,
            ...(progress ? { progress } : {}), ...(failed ? { failed } : {}),
            followed: Boolean(document.frames?.cavityTrack) || document.cavities.some((one) => one.source !== undefined),
          };
        },
      },
      methods: {
        // Find cavities as the panel's button runs it, on the frame on screen; a run's frames are then followed in the
        // background. `view.state` says how far it has got (`cavities`).
        findCavities({ min_radius: minRadius, min_separation: minSeparation }) {
          if (search.getState().running) return { error: "a cavity search is already running in this view", fix: "cavitas state  # cavities.running" };
          void search.getState().run({
            ...(typeof minRadius === "number" ? { minRadius } : {}),
            ...(typeof minSeparation === "number" ? { minSeparation } : {}),
          });
          return { result: { started: true, frame: Math.round(scene.frame()) } };
        },
      },
    });
  },
};

function pagesOf(api: FeatureApi, search: ReturnType<typeof cavitySearch>): FeaturePage {
  const given = { api, search };
  const within = <P extends object>(Part: ComponentType<P>) => (props: P) => <CavityContext.Provider value={given}><Part {...props} /></CavityContext.Provider>;
  /** One cavity's part of its page, by name; nothing once the scene no longer has it. */
  const named = (Part: ComponentType<{ cavity: CavityDocument }>) => within(({ name }: { name: string }) => {
    const found = api.ui.useScene(({ document }) => cavityNamed(name, document));
    return found ? <Part cavity={found} /> : null;
  });
  return {
    Page: within(CavityTab),
    item: {
      holds: (name, scene) => cavityNamed(name, scene.document) !== undefined,
      Heading: named(CavityPageHeading),
      Actions: named(CavityEyeButton),
      Page: named(CavityPage),
    },
    parts: { structure: within(CavitySettings), neighbours: within(CavityCopies) },
  };
}

const cavityNamed = (name: string, document: SceneDocument): CavityDocument | undefined => document.cavities.find(({ label }) => label === name);
