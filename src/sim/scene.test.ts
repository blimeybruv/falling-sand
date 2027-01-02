import { describe, expect, it } from 'vitest';
import { EXAMPLES, M, World, applyScene, captureScene, decodeScene, encodeScene, applySettings, captureSettings } from './index';
import { applySnapshot, captureSnapshot } from './snapshot';

function sample(): World {
  const w = new World(50, 30, 1);
  for (let x = 0; x < 50; x++) w.set(x, 29, M.Stone);
  for (let x = 10; x < 40; x++) for (let y = 20; y < 29; y++) w.set(x, y, x % 3 ? M.Water : M.Sand);
  w.set(25, 5, M.Lava);
  return w;
}

describe('scenes', () => {
  it('round-trips through encode and decode', () => {
    const w = sample();
    const bytes = encodeScene(captureScene(w));
    const scene = decodeScene(bytes);
    expect(scene.width).toBe(50);
    expect(scene.height).toBe(30);
    expect(Array.from(scene.mat)).toEqual(Array.from(w.mat));
  });

  it('keeps pinned powders pinned, and still writes version 1 when nothing is pinned', () => {
    const w = sample();
    expect(encodeScene(captureScene(w))[2]).toBe(1);
    w.drawFixed = true;
    w.paint(10, 5, 2, M.Sand);
    w.paint(0, 0, 0, M.Gunpowder);
    const bytes = encodeScene(captureScene(w));
    expect(bytes[2]).toBe(2);
    const copy = new World(50, 30, 2);
    applyScene(copy, decodeScene(bytes));
    expect(Array.from(copy.mat)).toEqual(Array.from(w.mat));
    expect(Array.from(copy.pinned)).toEqual(Array.from(w.pinned));
    expect(copy.pinned[0]).toBe(1);
    // Loaded, they stay where they were put.
    for (let f = 0; f < 100; f++) copy.step();
    expect(copy.get(10, 5)).toBe(M.Sand);
    expect(() => decodeScene(bytes.slice(0, bytes.length - 1))).toThrow(/truncated|corrupt/);
  });

  it('is compact for mostly-empty scenes', () => {
    const bytes = encodeScene(captureScene(sample()));
    expect(bytes.length).toBeLessThan(400); // 1500 cells
    const empty = encodeScene(captureScene(new World(400, 200)));
    expect(empty.length).toBeLessThan(12);
  });

  it('loads into a world of the same size exactly', () => {
    const w = sample();
    const copy = new World(50, 30, 2);
    applyScene(copy, decodeScene(encodeScene(captureScene(w))));
    expect(Array.from(copy.mat)).toEqual(Array.from(w.mat));
  });

  it('centres and floors a scene in a bigger world, and crops in a smaller one', () => {
    const scene = captureScene(sample());
    const big = new World(70, 40, 3);
    expect(applyScene(big, scene)).toBe(false);
    expect(big.get(10, 39)).toBe(M.Stone); // floor row lands on the bottom, offset by (70 - 50) / 2
    expect(big.get(9, 39)).toBe(M.Stone); // and the floor carries on to the walls
    expect(big.count(M.Lava)).toBe(1);
    const small = new World(20, 10, 4);
    expect(applyScene(small, scene)).toBe(true);
    expect(small.count(M.Stone)).toBe(20);
    expect(small.count(M.Lava)).toBe(0); // cropped off the top
  });

  it('rejects data that is not a scene', () => {
    expect(() => decodeScene(new Uint8Array([1, 2, 3]))).toThrow(/Not a falling-sand scene/);
    const bytes = encodeScene(captureScene(sample()));
    expect(() => decodeScene(bytes.slice(0, bytes.length - 3))).toThrow(/truncated|corrupt/);
    const bad = bytes.slice();
    bad[2] = 99;
    expect(() => decodeScene(bad)).toThrow(/version/);
  });

  it('loads unknown materials (from a newer version) as empty', () => {
    const bytes = Uint8Array.from([0x46, 0x53, 1, 2, 0, 1, 0, 250, 1, M.Sand, 1]);
    const scene = decodeScene(bytes);
    expect(Array.from(scene.mat)).toEqual([M.Empty, M.Sand]);
  });
});

describe('undo snapshots', () => {
  it('a restored snapshot keeps fires burning, warm things warm and a vent its reservoir', () => {
    const w = new World(60, 40, 3);
    for (let x = 0; x < 60; x++) w.set(x, 39, M.Stone);
    for (let x = 10; x < 50; x++) for (let y = 30; y < 39; y++) w.set(x, y, M.Wood);
    for (let x = 10; x < 50; x++) w.set(x, 29, M.Fire);
    w.set(5, 38, M.VolcanicVent);
    for (let k = 0; k < 200; k++) w.step();
    const burning = (): number => w.burn.reduce((n, b) => n + (b > 0 ? 1 : 0), 0);
    const before = { burning: burning(), hot: w.temp[w.idx(30, 35)], vent: w.life[w.idx(5, 38)], shade: w.shade.slice() };
    expect(before.burning).toBeGreaterThan(20);
    const snap = captureSnapshot(w);
    w.clear();
    applySnapshot(w, snap);
    expect(burning()).toBe(before.burning);
    expect(Math.abs(w.temp[w.idx(30, 35)] - before.hot)).toBeLessThan(1);
    expect(w.life[w.idx(5, 38)]).toBe(before.vent);
    expect(w.shade).toEqual(before.shade);
    // And the fire carries on (it burns itself out in about 150 frames anyway).
    for (let k = 0; k < 30; k++) w.step();
    expect(burning()).toBeGreaterThan(5);
  });
});

describe('scene settings (version 4)', () => {
  it('keep the wind, sun, edges and collapse, and put them back', () => {
    const a = new World(40, 30, 1);
    a.paint(20, 28, 3, M.Stone);
    a.wind = -0.4;
    a.sun = 0.5;
    a.openEdges = true;
    a.collapse = true;
    const scene = captureScene(a);
    scene.settings = captureSettings(a);
    const bytes = encodeScene(scene);
    expect(bytes[2]).toBe(4);
    const back = decodeScene(bytes);
    const b = new World(40, 30, 2);
    b.gusty = true;
    applyScene(b, back);
    applySettings(b, back.settings);
    expect([b.wind, b.gusty, b.sun, b.openEdges, b.collapse]).toEqual([-0.4, false, 0.5, true, true]);
    expect(Array.from(b.mat)).toEqual(Array.from(a.mat));
  });

  it('keep gusts, and the time of day and year when they cycle', () => {
    const a = new World(40, 30, 1);
    a.gusty = true;
    a.dayLength = 10800;
    a.dayClock = 4321;
    a.yearLength = 64800;
    a.yearClock = 12345;
    const back = decodeScene(encodeScene({ ...captureScene(a), settings: captureSettings(a) }));
    const b = new World(40, 30, 2);
    applySettings(b, back.settings);
    expect([b.gusty, b.dayLength, b.dayClock, b.yearLength, b.yearClock]).toEqual([true, 10800, 4321, 64800, 12345]);
  });

  it('are written only when one is changed, so plain scenes stay readable by older copies', () => {
    const a = new World(40, 30, 1);
    a.paint(20, 28, 3, M.Stone);
    expect(captureSettings(a)).toBeUndefined();
    expect(encodeScene(captureScene(a))[2]).toBe(1);
  });

  it('go back to the defaults for an older scene, saved without them', () => {
    const a = new World(40, 30, 1);
    a.paint(20, 28, 3, M.Stone);
    const old = decodeScene(encodeScene(captureScene(a)));
    const b = new World(40, 30, 2);
    b.wind = 1;
    b.openEdges = true;
    b.sun = -1;
    applySettings(b, old.settings);
    expect([b.wind, b.openEdges, b.sun, b.gusty, b.collapse]).toEqual([0, false, 0, false, false]);
  });

  it('come with figures and pins in the same scene', () => {
    const a = new World(60, 40, 1);
    a.paint(30, 38, 2, M.Sand);
    a.pinned[a.idx(30, 38)] = 1;
    a.collapse = true;
    const scene = { ...captureScene(a), settings: captureSettings(a) };
    const back = decodeScene(encodeScene(scene));
    expect(back.pinned?.[a.idx(30, 38)]).toBe(1);
    expect(back.settings?.collapse).toBe(true);
    expect(back.figures).toBeUndefined();
  });
});

describe('a scene opened in a wider world', () => {
  it('carries its ground and water on to the walls, pins and all, but not what lives or stands on them', () => {
    const w = new World(20, 20, 1);
    for (let x = 0; x < 20; x++) {
      w.set(x, 19, M.Stone);
      w.set(x, 18, M.Sand);
      w.pinned[w.idx(x, 18)] = 1;
      for (let y = 14; y < 18; y++) w.set(x, y, M.SaltWater);
    }
    w.set(0, 16, M.Fish);
    w.set(19, 13, M.Wood); // floating on the sea at the very edge
    w.set(19, 5, M.Stone); // and a stone in the sky
    const wide = new World(60, 30, 2);
    expect(applyScene(wide, captureScene(w))).toBe(false);
    for (const x of [0, 10, 45, 59]) {
      expect(wide.get(x, 29)).toBe(M.Stone);
      expect(wide.get(x, 28)).toBe(M.Sand);
      expect(wide.pinned[wide.idx(x, 28)]).toBe(1);
      for (let y = 24; y < 28; y++) expect(wide.get(x, y)).toBe(M.SaltWater);
      expect(wide.get(x, 22)).toBe(M.Empty);
    }
    expect(wide.count(M.Fish)).toBe(1);
    expect(wide.count(M.Wood)).toBe(1);
  });

  it("Pond life from a phone keeps its pond on a laptop's grid", { timeout: 30000 }, () => {
    const phone = new World(130, 153, 1);
    EXAMPLES.find((e) => e.id === 'pond')!.build(phone);
    const laptop = new World(414, 192, 1);
    applyScene(laptop, captureScene(phone));
    const water = laptop.count(M.Water);
    for (let f = 0; f < 600; f++) laptop.step();
    // Still a pond in the middle, and none of it off to the sides.
    let aside = 0;
    for (let y = 0; y < 192; y++) for (const x of [20, 60, 100, 314, 354, 394]) if (laptop.get(x, y) === M.Water) aside++;
    expect(aside).toBe(0);
    expect(laptop.count(M.Water)).toBeGreaterThan(water * 0.9);
  });
});
