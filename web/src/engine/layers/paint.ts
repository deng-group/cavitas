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
export const channelNumber = (channel: any, value: number): number => channel.target === 'visibility' ? Number(value >= channel.threshold) :
  channel.output[0] + fraction(value, channel.range) * (channel.output[1] - channel.output[0]);
