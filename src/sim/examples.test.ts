import { describe, expect, it } from 'vitest';
import { EXAMPLES, M, MATERIALS, World, type Example } from './index';
import { LOAM_TREE, PALM_TIP, PINE_TIP, WILLOW_TIP } from './behaviours';
import { tree } from './examples';

function load(id: string, width = 373, height = 214): World {
  const w = new World(width, height, 1);
  (EXAMPLES.find((e) => e.id === id) as Example).build(w);
  return w;
}

function run(w: World, frames: number): void {
  for (let f = 0; f < frames; f++) w.step();
}

describe('example scenes', () => {
  it('every example builds at phone, laptop and wide sizes, and none counts as discovered', () => {
    for (const example of EXAMPLES) {
      for (const [width, height] of [[130, 190], [373, 214], [420, 110]]) {
        const w = new World(width, height, 2);
        example.build(w);
        let filled = 0;
        for (let i = 0; i < w.size; i++) if (w.mat[i] !== M.Empty) filled++;
        expect(filled, `${example.name} at ${width}×${height}`).toBeGreaterThan(w.size * 0.05);
        expect(w.created.every((n) => n === 0)).toBe(true);
      }
      expect(example.hint.length).toBeGreaterThan(20);
    }
  });

  it('fuse and charges: the battery lights the fuse and all three charges go off', { timeout: 30000 }, () => {
    const w = load('charges');
    expect(w.count(M.Dynamite)).toBeGreaterThan(0);
    run(w, 600);
    // The dynamite itself, not just the fuse's own little pops (which once passed for it).
    expect(w.count(M.Dynamite)).toBe(0);
  });

  it('volcano island: lava meets the sea, boiling it and crusting', { timeout: 30000 }, () => {
    const w = load('volcano');
    run(w, 1500);
    expect(w.created[M.Steam] + w.created[M.Basalt] + w.created[M.Stone]).toBeGreaterThan(0);
  });

  it('thunderstorm: the storm strikes', { timeout: 30000 }, () => {
    const w = load('storm');
    for (let f = 0; f < 4000 && w.noise.strikes === 0; f++) w.step();
    expect(w.noise.strikes).toBeGreaterThan(0);
  });

  it('thunderstorm: the dunes keep their crests out of the rain, and strikes still make fulgurite after 30 s', { timeout: 60000 }, () => {
    // Once the rain had covered all but a few columns of the sand by then.
    for (const [width, height, seeds] of [[130, 153, 3], [414, 192, 1]]) {
      let late = 0;
      for (let seed = 1; seed <= seeds; seed++) {
        const w = new World(width, height, seed);
        (EXAMPLES.find((e) => e.id === 'storm') as Example).build(w);
        run(w, 1800);
        const before = w.created[M.Fulgurite];
        let dry = 0;
        for (let x = 0; x < width; x++) {
          let y = 0;
          // Down past the sky, the cloud, the bolts and the falling rain.
          while (y < height - 1 && (w.mat[y * width + x] !== M.Water || w.mat[(y + 1) * width + x] === M.Empty) && MATERIALS[w.mat[y * width + x]].kind !== 'powder' && MATERIALS[w.mat[y * width + x]].kind !== 'static') y++;
          if (w.mat[y * width + x] !== M.Water) dry++;
        }
        expect(dry / width, `${width}×${height}, seed ${seed}`).toBeGreaterThan(0.2);
        run(w, 1800);
        late += w.created[M.Fulgurite] - before;
      }
      expect(late, `${width}×${height}`).toBeGreaterThan(0);
    }
  });

  it('forest: set alight at one end, it all burns and drops pine cones', { timeout: 30000 }, () => {
    const w = load('forest');
    for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Needles && i % w.width < 20) w.ignite(i);
    const before = w.count(M.Needles);
    run(w, 900);
    expect(w.created[M.PineCone]).toBeGreaterThan(0);
    // Lit at one end, the fire has run through the whole wood.
    expect(w.count(M.Needles)).toBeLessThan(before * 0.2);
  });

  it('primordial wilderness: every part is there at every size, and it differs each time', () => {
    for (const [width, height] of [[130, 190], [373, 214], [420, 110]]) {
      const w = load('wilderness', width, height);
      for (const m of [M.SaltWater, M.Sand, M.Seaweed, M.Grass, M.Loam, M.Peat, M.Wood, M.Lava, M.Fumarole, M.Coal, M.Oil, M.Stalactite, M.Cloud, M.Basalt]) {
        expect(w.count(m), `${MATERIALS[m].name} at ${width}×${height}`).toBeGreaterThan(0);
      }
      expect(w.count(M.IronOre) + w.count(M.CopperOre)).toBeGreaterThan(0);
    }
    const a = new World(373, 214, 1);
    const b = new World(373, 214, 2);
    (EXAMPLES.find((e) => e.id === 'wilderness') as Example).build(a);
    (EXAMPLES.find((e) => e.id === 'wilderness') as Example).build(b);
    let differ = 0;
    for (let i = 0; i < a.size; i++) if (a.mat[i] !== b.mat[i]) differ++;
    expect(differ).toBeGreaterThan(a.size * 0.05);
  });

  it('volcano island erupts: lava runs down into the sea within 20 s, from phone to wide sizes', { timeout: 60000 }, () => {
    for (const [width, height] of [[130, 190], [373, 214], [420, 110]]) {
      const w = new World(width, height, 3);
      (EXAMPLES.find((e) => e.id === 'volcano') as Example).build(w);
      // A row of vents under the crater, more on a wider grid.
      const vents: number[] = [];
      for (let i = 0; i < w.size; i++) if (w.mat[i] === M.VolcanicVent) vents.push(i);
      expect(vents.length).toBeGreaterThanOrEqual(width >= 300 ? 6 : 3);
      const held = w.life[vents[0]];
      run(w, 1200);
      // Their reservoirs are being spent in bursts of 15 to 30, and some of it is ash.
      const spent = vents.reduce((n, i) => n + (w.mat[i] === M.VolcanicVent ? held - w.life[i] : held), 0);
      expect(spent).toBeGreaterThan(vents.length * 40);
      expect(w.created[M.Ash]).toBeGreaterThan(5);
      // Lava (or the basalt it crusts into) down the flanks and in the sea, well away from the throat.
      let flows = 0;
      for (let y = Math.round(0.45 * height); y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (Math.abs(x - width / 2) < 0.08 * width) continue;
          const m = w.mat[y * width + x];
          if (m === M.Lava || (m === M.Basalt && Math.abs(x - width / 2) > 0.13 * width)) flows++;
        }
      }
      expect(flows, `${width}×${height}`).toBeGreaterThan(15);
      expect(w.created[M.Steam]).toBeGreaterThan(100);
    }
  });

  it('volcano island: much of the sea is still there after a minute, and few new vents open', { timeout: 60000 }, () => {
    // Once every bit of stone the lava set to could become another vent (over 200 of them in two
    // minutes), which boiled a phone's sea dry in 40 s.
    // How much is left varies from one eruption to the next, so a phone's is the average of three.
    for (const [width, height, seeds] of [[130, 153, 3], [414, 192, 1]]) {
      let left = 0;
      for (let seed = 1; seed <= seeds; seed++) {
        const w = new World(width, height, seed);
        (EXAMPLES.find((e) => e.id === 'volcano') as Example).build(w);
        const sea = w.count(M.SaltWater);
        run(w, 3600);
        left += w.count(M.SaltWater) / sea / seeds;
        expect(w.created[M.VolcanicVent]).toBeLessThan(8);
      }
      expect(left, `${width}×${height}`).toBeGreaterThan(0.4);
    }
  });

  it('pond life: both trees grow', { timeout: 30000 }, () => {
    for (const [width, height] of [[130, 153], [414, 192]]) {
      const w = load('pond', width, height);
      run(w, 2400);
      let left = 0;
      let right = 0;
      for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Wood) {
        if (i % width < width / 2) left++;
        else right++;
      }
      expect(left, `${width}×${height}`).toBeGreaterThan(10);
      expect(right, `${width}×${height}`).toBeGreaterThan(10);
    }
  });

  it('primordial wilderness: its trees are still standing after a minute', { timeout: 60000 }, () => {
    // Once the volcano's lava ran down onto the grass, and in ten runs out of ten not a leaf was left.
    for (const [width, height, seeds] of [[130, 153, 3], [414, 192, 1]]) {
      let left = 0;
      for (let seed = 1; seed <= seeds; seed++) {
        const w = new World(width, height, seed);
        (EXAMPLES.find((e) => e.id === 'wilderness') as Example).build(w);
        const leaves = w.count(M.Leaf);
        run(w, 3600);
        left += w.count(M.Leaf) / leaves / seeds;
      }
      expect(left, `${width}×${height}`).toBeGreaterThan(0.6);
    }
  });

  it('primordial wilderness: it does not flood', { timeout: 60000 }, () => {
    // Once a fumarole's own steam opened more fumaroles in the volcano's basalt, each with a fresh
    // reservoir, and in five minutes a third of a phone's grid was water, ice and cloud.
    const w = new World(130, 153, 1);
    (EXAMPLES.find((e) => e.id === 'wilderness') as Example).build(w);
    run(w, 10800);
    let wet = 0;
    for (const m of [M.Water, M.Ice, M.Snow, M.Cloud, M.StormCloud, M.Cirrus, M.Vapour, M.Steam]) wet += w.count(m);
    expect(wet).toBeLessThan(w.size * 0.12);
    expect(w.count(M.Fumarole)).toBeLessThan(4);
  });

  it('primordial wilderness: it runs, and the volcano smoulders', { timeout: 30000 }, () => {
    const w = load('wilderness');
    run(w, 900);
    expect(w.count(M.Lava)).toBeGreaterThan(0);
    expect(w.created[M.Steam] + w.created[M.Smoke] + w.created[M.Basalt] + w.created[M.StormCloud]).toBeGreaterThan(0);
  });

  it('primordial wilderness: lightning striking the sea crosses it and dies out, and the sea stays', { timeout: 60000 }, () => {
    // Once, a pulse could circle round the grains and weed in a struck sea for ever, and its heat
    // boiled the whole sea away into salt within a few seconds.
    const w = new World(373, 214, 5);
    (EXAMPLES.find((e) => e.id === 'wilderness') as Example).build(w);
    const sea = w.count(M.SaltWater);
    let strikes = 0;
    for (let f = 0; f < 1200; f++) {
      w.step();
      strikes += w.noise.strikes;
      w.noise.strikes = 0;
    }
    expect(strikes).toBeGreaterThan(3);
    expect(w.count(M.SaltWater)).toBeGreaterThan(sea * 0.9);
    expect(w.count(M.Salt)).toBeLessThan(30);
  });

  it('five kinds of tree: all five grow, whatever the size', { timeout: 60000 }, () => {
    // Once the seeds were placed by fractions of the width, and no size grew all five: a willow or a
    // broadleaf came up twice, as which one grows depends on how many cells away the water is.
    for (const [width, height] of [[106, 121], [130, 153], [162, 99], [256, 249], [414, 192]]) {
      for (let seed = 1; seed <= 4; seed++) {
        const w = new World(width, height, seed);
        (EXAMPLES.find((e) => e.id === 'grove') as Example).build(w);
        const kinds = new Set<string>();
        // A growing tip's life says what it's growing into.
        for (let f = 0; f < 3000 && kinds.size < 5; f++) {
          w.step();
          for (let i = 0; i < w.size; i++) {
            const life = w.life[i];
            if (w.mat[i] !== M.Seed || life <= 0) continue;
            if (life >= WILLOW_TIP) kinds.add('willow');
            else if (life >= PALM_TIP) kinds.add('palm');
            else if (life >= PINE_TIP) kinds.add('pine');
            else if (life >= LOAM_TREE && life < 2 * LOAM_TREE) kinds.add('flowering');
            else if (life < LOAM_TREE) kinds.add('broadleaf');
          }
        }
        expect([...kinds].sort(), `${width}×${height}, seed ${seed}`).toEqual(['broadleaf', 'flowering', 'palm', 'pine', 'willow']);
      }
    }
  });

  it('pond life: the fish and worms are there to draw birds', () => {
    const w = load('pond');
    expect(w.count(M.Fish)).toBeGreaterThan(3);
    expect(w.count(M.Earthworm)).toBeGreaterThan(3);
  });
});

describe('example trees', () => {
  it('a big tree has a trunk three cells thick under a crown wider than it is tall', () => {
    const w = new World(80, 60, 211);
    tree(w, 40, 55, 34);
    for (let x = 39; x <= 41; x++) expect(w.get(x, 54)).toBe(M.Wood);
    expect(w.get(38, 54)).toBe(M.Empty);
    expect(w.get(42, 54)).toBe(M.Empty);
    let minX = 99, maxX = 0, minY = 99, maxY = 0;
    for (let y = 0; y < 60; y++) for (let x = 0; x < 80; x++) if (w.get(x, y) === M.Leaf) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    expect(maxX - minX).toBeGreaterThan(maxY - minY);
  });

  it('small trees keep a one-cell trunk', () => {
    const w = new World(40, 30, 212);
    tree(w, 20, 28, 10);
    expect(w.get(20, 27)).toBe(M.Wood);
    expect(w.get(19, 27)).toBe(M.Empty);
    expect(w.get(21, 27)).toBe(M.Empty);
  });
});
