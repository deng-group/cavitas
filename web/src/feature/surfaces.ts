/** What features put beside their pages: work shown on the loading badge, and what an agent may ask them. */
import { createStore } from "zustand/vanilla";
import { paneSlot, paneStore } from "../state/runtime";

/** Something a feature is busy with, as the badge lists it. */
export interface Work {
  said: string;
  progress?: { done: number; total: number };
}

export const useWork = paneStore(() => createStore<{ works: ReadonlyMap<string, Work> }>(() => ({ works: new Map() })));

/** What a feature answers an agent. A refusal is `{error, fix}`: what was missing, and the command that supplies it. */
export interface AgentAnswers {
  /** Joined to `view.state`, each under its name. */
  state?: Record<string, () => unknown>;
  /** Called as `view.<name>`. */
  methods?: Record<string, (parameters: Record<string, unknown>) => Record<string, unknown> | Promise<Record<string, unknown>>>;
}

export const agentAnswers = paneSlot(() => new Set<AgentAnswers>());
