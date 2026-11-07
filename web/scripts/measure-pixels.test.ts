import { describe, expect, it } from 'vitest';
import { pixelDifference } from '../../desktop/src/measure-pixels';

describe('same-view flicker evidence', () => {
  it('detects a lost band while keeping the body independent of GL row order', () => {
    const exact = new Uint8Array(4 * 6 * 4).fill(255), budgeted = exact.slice();
    // GL's final two rows are the top two rows of the displayed picture.
    for (let y = 4; y < 6; y++) for (let x = 0; x < 4; x++) budgeted[(y * 4 + x) * 4] = 0;
    expect(pixelDifference(budgeted, exact, 4, 6, { x: 0, y: 0, width: 4, height: 2 }))
      .toEqual({ changed: 8, max_delta: 255, pixels: 8 });
    expect(pixelDifference(budgeted, exact, 4, 6, { x: 0, y: 2, width: 4, height: 4 }).changed).toBe(0);
  });
  it('does not count a legitimate coverage change when each budgeted view matches its own exact view', () => {
    const axis = new Uint8Array(100 * 4).fill(255), turned = axis.slice();
    for (let at = 0; at < 97; at++) turned[at * 4] = 32;
    const area = { x: 0, y: 0, width: 100, height: 1 };
    expect(pixelDifference(axis, axis, 100, 1, area).changed).toBe(0);
    expect(pixelDifference(turned, turned, 100, 1, area).changed).toBe(0);
    expect(pixelDifference(axis, turned, 100, 1, area).changed).toBe(97);
  });
});
