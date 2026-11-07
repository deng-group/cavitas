/** Bounded measured choices; exclude each cold sample and retain the baseline when repeated ranges overlap. */
export interface CostRange { readonly low: number; readonly median: number; readonly high: number }
export interface CostTrial<T> { readonly key: string; readonly generation: number; readonly index: number; readonly value: T }
export interface CostChoice<T> { readonly value: T; readonly ready: boolean; readonly trial?: CostTrial<T>; readonly costs?: ReadonlyMap<T, CostRange> }
interface Model<T> {
  generation: number;
  issued: number;
  received: Set<number>;
  samples: Map<T, number[]>;
  winner: T | null;
  costs?: Map<T, CostRange>;
}

export function costPolicy<T extends string | number>(choices: readonly T[], capacity = 16) {
  if (!choices.length || new Set(choices).size !== choices.length || !Number.isInteger(capacity) || capacity < 1) throw new Error("invalid cost policy options");
  const baseline = choices[0], plan = [...choices, ...choices, ...[...choices].reverse(), ...choices];
  const models = new Map<string, Model<T>>();
  let generation = 0, disposed = false;
  const range = (values: number[]): CostRange => {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 === 1
      ? sorted[middle]
      : (sorted[middle - 1] + sorted[middle]) / 2;
    return { low: sorted[0], median, high: sorted[sorted.length - 1] };
  };
  return {
    choose(key: string, timed: boolean): CostChoice<T> {
      if (disposed) return { value: baseline, ready: true };
      let model = models.get(key);
      if (!model) {
        if (models.size >= capacity) models.delete(models.keys().next().value as string);
        model = { generation: ++generation, issued: 0, received: new Set(), samples: new Map(choices.map(value => [value, []])), winner: null };
      }
      models.delete(key); models.set(key, model);
      const value = model.winner ?? plan[model.issued] ?? baseline;
      const trial = timed && model.winner === null && model.issued < plan.length
        ? { key, generation: model.generation, index: model.issued++, value } : undefined;
      return { value, ready: model.winner !== null, trial, costs: model.costs };
    },
    wantsTiming(key: string): boolean {
      const model = models.get(key);
      return !disposed && Boolean(model && model.winner === null && model.issued < plan.length);
    },
    record(trial: CostTrial<T>, ms: number): boolean {
      const model = models.get(trial.key);
      if (disposed || !model || model.generation !== trial.generation || model.winner !== null ||
        trial.index < 0 || trial.index >= model.issued || plan[trial.index] !== trial.value || model.received.has(trial.index)) return false;
      model.received.add(trial.index);
      if (!Number.isFinite(ms) || ms <= 0) { model.winner = baseline; return true; }
      if (trial.index >= choices.length) model.samples.get(trial.value)?.push(ms);
      if (model.received.size === plan.length) {
        model.costs = new Map(choices.map(value => [value, range(model.samples.get(value) as number[])]));
        model.winner = baseline;
        for (const candidate of choices.slice(1)) {
          const cost = model.costs.get(candidate) as CostRange;
          if (cost.high < (model.costs.get(baseline) as CostRange).low &&
            cost.median < (model.costs.get(model.winner) as CostRange).median) model.winner = candidate;
        }
      }
      return true;
    },
    dispose(): void { disposed = true; models.clear(); },
  };
}
