import { describe, expect, it } from 'vitest';
import { FlashLimiter } from './flash';

const FRAME = 1000 / 60;

describe('the whole-screen flash', () => {
  it('follows a single blast as it fades', () => {
    const l = new FlashLimiter();
    for (let f = 0, flash = 24; flash >= 0; f++, flash--) expect(l.next(flash, f * FRAME)).toBe(flash);
  });

  it('starts at most three times a second, however many blasts there are', () => {
    const l = new FlashLimiter();
    const rises: number[] = [];
    let flash = 0;
    let shown = 0;
    for (let f = 0; f < 600; f++) {
      flash = f % 7 === 0 ? 24 : Math.max(0, flash - 1);
      const s = l.next(flash, f * FRAME);
      if (s > shown) rises.push(f);
      shown = s;
    }
    expect(rises.length).toBeGreaterThan(10);
    for (const r of rises) expect(rises.filter((q) => q >= r && q < r + 60).length).toBeLessThanOrEqual(3);
  });

  it('holds still while paused, and a flash held back does not start on its own', () => {
    const l = new FlashLimiter();
    l.next(24, 0);
    l.next(0, 50);
    l.next(24, 100); // too soon: held back
    for (let f = 0; f < 200; f++) expect(l.next(24, 120 + f * FRAME)).toBe(0);
  });
});
