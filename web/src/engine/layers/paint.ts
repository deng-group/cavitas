/** One transfer for layer geometry, atom channels and legend keys. */
import { scaleColor } from '../colormaps';
export const rgb = (color: string): number[] => [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16) / 255);
export function fraction(value: number, range: readonly number[], logarithmic = false): number {
  const [low, high] = range;
  return Math.min(1, Math.max(0, high === low ? 0 : logarithmic ? Math.log(value / low) / Math.log(high / low) : (value - low) / (high - low)));
}
export function mappedColor(value: number, mapping: any): string {
  const t = fraction(value, mapping.range, mapping.scale === 'log'), [low, high] = mapping.window ?? [0, 1];
  return scaleColor(mapping.map, low + t * (high - low));
}
/** A value's colour, through its map or its palette. */
export const paintedColor = (value: number, paint: any): string =>
  paint.mapping ? mappedColor(value, paint.mapping) : paint.palette.find((entry: any) => entry.value === value)?.color ?? paint.palette[0].color;
/** `held` with every declared setting in its numbers read by `value`. */
export function read(held: any, value: <T>(held: T) => unknown): any {
  const numbers = (pair?: readonly unknown[]) => pair?.map(value);
  return { ...held, ...(held.mapping?.range ? { mapping: { ...held.mapping, range: numbers(held.mapping.range) } } : {}),
    ...(held.range ? { range: numbers(held.range), output: numbers(held.output) } : {}), ...('threshold' in held ? { threshold: value(held.threshold) } : {}) };
}
export const channelNumber = (channel: any, value: number): number => channel.target === 'visibility' ? Number(value >= channel.threshold) :
  channel.output[0] + fraction(value, channel.range) * (channel.output[1] - channel.output[0]);
