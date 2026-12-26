/** What the cavities' pages stand on: the viewer's `api` and its search. */
import { createContext, useContext } from "react";
import type { StoreApi } from "zustand/vanilla";
import type { FeatureApi } from "../../../feature/public";
import { ui } from "../../../feature/ui";
import type { CavitySearch } from "../search";

export const CavityContext = createContext<{ api: FeatureApi; search: StoreApi<CavitySearch> } | null>(null);
export const useCavities = () => useContext(CavityContext)!;
export const useCavitySearch = <T>(read: (state: CavitySearch) => T): T => ui.useStore(useCavities().search, read);
/** Whether this viewer can search at all, which is what decides the button. */
export const useCanSearch = (): boolean => useCavities().api.canCompute() !== null;
