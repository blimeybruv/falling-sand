import { describe, expect, it } from 'vitest';
import { addFigure, HUNGRY, seasonAt, seasonName, daylightAt, GROWN_AT, SPIRIT_PER_FIGURE, AMBIENT_TEMP, CHARGE_ACTIVE, M, MATERIALS, MAX_BLAST_RADIUS, MAX_CHARGE_RADIUS, MAX_EXPLOSIONS_PER_FRAME, PALETTE, World, gustAt, sunAt, type MaterialId } from './index';
import { FALLING_ICE, GIANT_TIP, PINE_SEED } from './behaviours';

function run(world: World, frames: number): void {
  for (let f = 0; f < frames; f++) world.step();
}

function fillRect(world: World, x0: number, y0: number, w: number, h: number, m: MaterialId): void {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) world.set(x, y, m);
}

/** Height of the column of material m resting at the bottom of column x. */
function columnCount(world: World, x: number, m: MaterialId): number {
  let n = 0;
  for (let y = 0; y < world.height; y++) if (world.get(x, y) === m) n++;
  return n;
}

describe('lava under stone', () => {
  const sealed = (depth: number): World => {
    const w = new World(40, 20, 77);
    for (let x = 0; x < 40; x++) {
      w.set(x, 19 - depth, M.Stone);
      for (let y = 20 - depth; y < 20; y++) w.set(x, y, M.Lava);
    }
    for (let f = 0; f < 2400; f++) w.step();
    return w;
  };
  it('breaks through as a vent where it lies deep, but not where a trickle runs under its own crust', () => {
    expect(sealed(6).created[M.VolcanicVent]).toBeGreaterThan(0);
    expect(sealed(3).created[M.VolcanicVent]).toBe(0);
  });
});

describe('material table', () => {
  it('is indexed by id and no two palette entries share a shortcut', () => {
    MATERIALS.forEach((def, id) => expect(def.id).toBe(id));
    const keys = PALETTE.map((d) => d.key).filter((k) => k !== ''); // some have no shortcut
    expect(new Set(keys).size).toBe(keys.length);
    expect(PALETTE.some((d) => d.id === M.Empty)).toBe(false);
  });

  it('has sane values for every material', () => {
    const inRange = (p: number): boolean => p >= 0 && p <= 1;
    for (const def of MATERIALS) {
      const where = def.name;
      expect(inRange(def.flammability), where).toBe(true);
      expect(inRange(def.extinguishChance), where).toBe(true);
      expect(inRange(def.viscosity), where).toBe(true);
      expect(inRange(def.rise), where).toBe(true);
      expect(def.burnTime[0], where).toBeLessThanOrEqual(def.burnTime[1]);
      // A flammable material with no burn time would "catch" with burn = 0 and never burn.
      if (def.flammability > 0 && !def.explosive) expect(def.burnTime[0], where).toBeGreaterThan(0);
      if (def.lifetime) {
        expect(def.lifetime[0], where).toBeGreaterThan(0);
        expect(def.lifetime[0], where).toBeLessThanOrEqual(def.lifetime[1]);
      }
      if (def.decay) expect(inRange(def.decay.chance), where).toBe(true);
      if (def.explosive) {
        expect(def.explosive.radius, where).toBeGreaterThan(0);
        if (def.explosive.impactSpeed !== undefined) expect(def.explosive.impactSpeed, where).toBeGreaterThan(0);
        if (def.explosive.chance !== undefined) expect(inRange(def.explosive.chance), where).toBe(true);
        expect(def.flammability, where).toBeGreaterThan(0);
      }
      expect(def.conductivity, where).toBeGreaterThanOrEqual(0);
      // Above 0.5 a cell overshoots its neighbours' average, and heat sloshes back and forth between them.
      expect(def.conductivity, where).toBeLessThanOrEqual(0.5);
      expect(inRange(def.cooling), where).toBe(true);
      expect(inRange(def.wind), where).toBe(true);
      if (def.drifts !== undefined) expect(inRange(def.drifts) && def.kind === 'powder', where).toBe(true);
      if (def.heat) expect(inRange(def.heat.rate), where).toBe(true);
      if (def.ignitesAt !== undefined) expect(def.flammability, where).toBeGreaterThan(0);
      // Something that sets solid when cold must not also be produced by melting below that point.
      if (def.below && def.startTemp !== undefined) expect(def.startTemp, where).toBeGreaterThan(def.below.temp);
      if (def.kind === 'liquid') expect(def.dispersion, where).toBeGreaterThan(0);
    }
  });
});

describe('movement', () => {
  it('moves each cell at most once per frame', () => {
    const w = new World(5, 10, 1);
    w.set(2, 0, M.Sand);
    w.set(2, 9, M.Smoke);
    w.step();
    expect(w.get(2, 1)).toBe(M.Sand);
    let smokeY = -1;
    for (let y = 0; y < 10; y++) for (let x = 0; x < 5; x++) if (w.get(x, y) === M.Smoke) smokeY = y;
    expect(smokeY).toBeGreaterThanOrEqual(8);
  });

  it('sand falls to the bottom', () => {
    const w = new World(10, 40, 1);
    w.set(5, 0, M.Sand);
    run(w, 60);
    expect(w.get(5, 39)).toBe(M.Sand);
    expect(w.count(M.Sand)).toBe(1);
  });

  it('sand piles up rather than stacking in a column', () => {
    const w = new World(41, 40, 2);
    for (let f = 0; f < 200; f++) {
      w.set(20, 0, M.Sand);
      w.step();
    }
    run(w, 200);
    expect(w.count(M.Sand)).toBe(200);
    expect(columnCount(w, 20, M.Sand)).toBeLessThan(30);
    expect(columnCount(w, 14, M.Sand)).toBeGreaterThan(0);
    expect(columnCount(w, 26, M.Sand)).toBeGreaterThan(0);
  });

  it('sand sinks through water', () => {
    const w = new World(10, 20, 3);
    fillRect(w, 0, 10, 10, 10, M.Water);
    fillRect(w, 0, 6, 10, 2, M.Sand);
    run(w, 300);
    for (let x = 0; x < 10; x++) {
      expect(w.get(x, 19)).toBe(M.Sand);
      expect(w.get(x, 18)).toBe(M.Sand);
    }
    expect(w.count(M.Water)).toBe(100);
  });

  it('water levels out', () => {
    const w = new World(40, 30, 4);
    fillRect(w, 0, 10, 8, 20, M.Water);
    run(w, 1000);
    expect(w.count(M.Water)).toBe(160);
    const heights = Array.from({ length: 40 }, (_, x) => columnCount(w, x, M.Water));
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
  });

  it('oil floats on water', () => {
    const w = new World(20, 24, 5);
    fillRect(w, 0, 16, 20, 8, M.Oil);
    fillRect(w, 0, 8, 20, 8, M.Water);
    run(w, 1500);
    expect(w.count(M.Oil)).toBe(160);
    expect(w.count(M.Water)).toBe(160);
    for (let x = 0; x < 20; x++) {
      let lowestOil = -1;
      let highestWater = w.height;
      for (let y = 0; y < w.height; y++) {
        if (w.get(x, y) === M.Oil) lowestOil = Math.max(lowestOil, y);
        if (w.get(x, y) === M.Water) highestWater = Math.min(highestWater, y);
      }
      expect(lowestOil).toBeLessThan(highestWater);
    }
  });

  it('smoke rises and fades away', () => {
    const w = new World(10, 30, 6);
    fillRect(w, 3, 25, 4, 4, M.Smoke);
    run(w, 10);
    expect(columnCount(w, 4, M.Smoke) + columnCount(w, 5, M.Smoke)).toBeLessThan(8);
    run(w, 400);
    expect(w.count(M.Smoke)).toBe(0);
  });
});

describe('fire', () => {
  it('burns wood away', () => {
    const w = new World(40, 40, 7);
    fillRect(w, 15, 30, 10, 10, M.Wood);
    w.set(20, 29, M.Fire);
    w.ignite(w.idx(20, 30));
    run(w, 4000);
    expect(w.count(M.Wood)).toBe(0);
  });

  it('a cell that just caught fire does not spread it until the next frame', () => {
    // A box packed with oil (very flammable, and nowhere to flow). Fire must spread at most one
    // ring per frame; without the stamp, cells above the source would ignite their own neighbours
    // in the same frame because the scan reaches them later.
    for (let seed = 1; seed <= 20; seed++) {
      const w = new World(21, 21, seed);
      fillRect(w, 0, 0, 21, 21, M.Oil);
      w.ignite(w.idx(10, 10));
      w.step();
      for (let y = 0; y < 21; y++)
        for (let x = 0; x < 21; x++)
          if (w.burn[w.idx(x, y)] > 0) expect(Math.max(Math.abs(x - 10), Math.abs(y - 10))).toBeLessThanOrEqual(1);
    }
  });

  it('water puts fire out, turning it to steam', () => {
    const w = new World(10, 10, 8);
    fillRect(w, 0, 8, 10, 2, M.Water);
    w.set(5, 7, M.Fire);
    w.step();
    expect(w.count(M.Fire)).toBe(0);
    expect(w.count(M.Steam)).toBe(1);
  });

  it('stone does not burn', () => {
    const w = new World(10, 10, 9);
    fillRect(w, 0, 5, 10, 5, M.Stone);
    w.paint(5, 4, 3, M.Fire);
    run(w, 200);
    expect(w.count(M.Stone)).toBe(50);
  });
});

describe('explosions', () => {
  it('clears exactly its radius; stone near its heart is fractured, stone a gunpowder pop meets is not', () => {
    const size = 80;
    const c = 40;
    const w = new World(size, size, 10);
    fillRect(w, 0, 0, size, size, M.Sand);
    w.set(c + 3, c, M.Stone);
    expect(w.explode(c, c, MAX_BLAST_RADIUS)).toBe(true);
    const pop = new World(20, 20, 10);
    pop.set(11, 10, M.Stone);
    pop.explode(10, 10, 3);
    expect(pop.get(11, 10)).toBe(M.Stone);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const d2 = (x - c) ** 2 + (y - c) ** 2;
        const m = w.get(x, y);
        if (x === c + 3 && y === c) expect(m).not.toBe(M.Stone);
        // (Beyond the stone, in its shadow, sand may be sheltered: see the shielding test.)
        else if (x > c + 3) continue;
        else if (d2 <= MAX_BLAST_RADIUS ** 2) expect([M.Empty, M.Fire]).toContain(m);
        else expect(m).toBe(M.Sand);
      }
    }
  });

  it('caps a blast at the charge radius, and a blast that big cracks stone near its centre', () => {
    const size = 100;
    const c = 50;
    const w = new World(size, size, 10);
    fillRect(w, 0, 0, size, size, M.Sand);
    w.set(c + 3, c, M.Stone);
    expect(w.explode(c, c, 1000)).toBe(true);
    expect(w.get(c + 3, c)).not.toBe(M.Stone);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const d2 = (x - c) ** 2 + (y - c) ** 2;
        const m = w.get(x, y);
        if (m === M.Stone || m === M.Gravel || x > c + 3) continue;
        if (d2 <= MAX_CHARGE_RADIUS ** 2) expect([M.Empty, M.Fire, M.Smoke]).toContain(m);
        else if (d2 > (MAX_CHARGE_RADIUS + 1) ** 2) expect(m).not.toBe(M.Empty);
      }
    }
  });

  it('throws nearby loose particles, which fly and then land', () => {
    const w = new World(120, 80, 12);
    fillRect(w, 50, 50, 21, 21, M.Sand);
    const before = w.count(M.Sand);
    w.explode(60, 60, 6);
    expect(w.count(M.Sand)).toBeLessThan(before); // the middle was destroyed
    let flying = 0;
    for (let i = 0; i < w.size; i++) if (w.vx[i] !== 0 || w.vy[i] !== 0) flying++;
    expect(flying).toBeGreaterThan(0);

    run(w, 10);
    let thrown = 0;
    for (let y = 0; y < 80; y++)
      for (let x = 0; x < 120; x++)
        if (w.get(x, y) === M.Sand && (x < 50 || x > 70 || y < 50)) thrown++;
    expect(thrown).toBeGreaterThan(0); // some debris flew out of the original square

    run(w, 300);
    for (let i = 0; i < w.size; i++) expect(w.vx[i] === 0 && w.vy[i] === 0).toBe(true); // everything landed
  });

  it('a launched particle follows an arc', () => {
    const w = new World(60, 60, 19);
    w.set(5, 50, M.Sand);
    w.launch(w.idx(5, 50), 2, -3);
    let minY = 50;
    let x = 5;
    for (let f = 0; f < 60; f++) {
      w.step();
      for (let i = 0; i < w.size; i++)
        if (w.mat[i] === M.Sand) {
          minY = Math.min(minY, Math.floor(i / w.width));
          x = i % w.width;
        }
    }
    expect(minY).toBeLessThan(40); // went up
    expect(x).toBeGreaterThan(20); // and across
    expect(w.get(x, 59)).toBe(M.Sand); // and came down
  });

  it('limits explosions per frame', () => {
    const w = new World(50, 50, 13);
    for (let k = 0; k < MAX_EXPLOSIONS_PER_FRAME; k++) expect(w.explode(25, 25, 3)).toBe(true);
    expect(w.explode(25, 25, 3)).toBe(false);
    w.step();
    expect(w.explode(25, 25, 3)).toBe(true);
  });

  it('nitroglycerin explodes when it falls hard, but not when set down gently', () => {
    const drop = new World(30, 60, 14);
    fillRect(drop, 0, 55, 30, 5, M.Stone);
    drop.set(15, 0, M.Nitro);
    run(drop, 80);
    expect(drop.count(M.Nitro)).toBe(0);
    // Strong enough to crack the stone floor it landed on.
    expect(drop.count(M.Stone)).toBeLessThan(150);

    const gentle = new World(30, 60, 15);
    fillRect(gentle, 0, 55, 30, 5, M.Stone);
    gentle.set(15, 53, M.Nitro);
    run(gentle, 80);
    expect(gentle.count(M.Nitro)).toBe(1);
  });

  it('nitroglycerin explodes on fire', () => {
    const w = new World(30, 30, 16);
    w.set(15, 29, M.Nitro);
    w.paint(15, 29, 0, M.Fire);
    run(w, 10);
    expect(w.count(M.Nitro)).toBe(0);
  });

  it('a large chain of nitroglycerin stays bounded and burns itself out', () => {
    const w = new World(200, 120, 17);
    fillRect(w, 0, 40, 200, 80, M.Nitro);
    w.paint(100, 40, 2, M.Fire);
    let worst = 0;
    for (let f = 0; f < 600 && w.count(M.Nitro) > 0; f++) {
      const t0 = performance.now();
      w.step();
      worst = Math.max(worst, performance.now() - t0);
    }
    expect(w.count(M.Nitro)).toBe(0);
    // Generous bound for slow CI machines; in practice a frame is a few milliseconds.
    expect(worst).toBeLessThan(250);
  });
});

describe('plant', () => {
  it('grows into neighbouring water', () => {
    const w = new World(20, 20, 18);
    fillRect(w, 0, 10, 20, 10, M.Water);
    w.set(10, 15, M.Grass);
    run(w, 600);
    expect(w.count(M.Grass)).toBeGreaterThan(1);
  });
});

describe('temperature', () => {
  it('relaxes back to room temperature', () => {
    const w = new World(10, 10, 20);
    fillRect(w, 0, 9, 10, 1, M.Stone);
    w.temp[w.idx(5, 9)] = 800;
    run(w, 3000);
    for (let i = 0; i < w.size; i++) expect(Math.abs(w.temp[i] - 20)).toBeLessThan(5);
  });

  it('conducts heat through stone and boils the water above it', () => {
    const w = new World(20, 20, 21);
    fillRect(w, 0, 17, 20, 3, M.Lava);
    fillRect(w, 0, 15, 20, 2, M.Stone);
    fillRect(w, 0, 5, 20, 10, M.Water);
    run(w, 1500);
    expect(w.count(M.Water)).toBeLessThan(200 * 0.8);
  });

  it('wood catches fire from heat alone', () => {
    const w = new World(10, 10, 22);
    w.set(5, 5, M.Wood);
    w.temp[w.idx(5, 5)] = 400;
    w.step();
    expect(w.burn[w.idx(5, 5)]).toBeGreaterThan(0);
  });
});

describe('lava', () => {
  it('sets wood alight', () => {
    const w = new World(30, 30, 23);
    fillRect(w, 0, 25, 30, 5, M.Wood);
    fillRect(w, 10, 22, 10, 3, M.Lava);
    run(w, 1500);
    expect(w.count(M.Wood)).toBeLessThan(150);
  });

  it('meets water: the water boils and the lava sets to stone', () => {
    const w = new World(20, 30, 24);
    fillRect(w, 0, 20, 20, 10, M.Water);
    fillRect(w, 5, 5, 10, 3, M.Lava);
    run(w, 400);
    expect(w.count(M.Lava)).toBeLessThan(30);
    expect(w.count(M.Stone)).toBeGreaterThan(0);
    expect(w.count(M.Water)).toBeLessThan(200);
  });
});

describe('ice', () => {
  it('stays frozen at room temperature', () => {
    const w = new World(20, 20, 25);
    fillRect(w, 5, 15, 10, 5, M.Ice);
    run(w, 2000);
    expect(w.count(M.Ice)).toBe(50);
  });

  it('melts near heat', () => {
    // Full width, so the lava can't flow out from under the ice.
    const w = new World(10, 20, 26);
    fillRect(w, 0, 10, 10, 5, M.Ice);
    fillRect(w, 0, 15, 10, 5, M.Lava);
    run(w, 1500);
    expect(w.count(M.Ice)).toBeLessThan(25);
  });

  it('slowly freezes neighbouring water', () => {
    const w = new World(20, 20, 27);
    fillRect(w, 0, 10, 20, 10, M.Water);
    w.set(10, 15, M.Ice);
    run(w, 1500);
    expect(w.count(M.Ice)).toBeGreaterThan(3);
  });
});

describe('acid', () => {
  it('dissolves what it touches, using itself up, but not stone or water', () => {
    const w = new World(20, 30, 28);
    fillRect(w, 0, 27, 20, 3, M.Stone);
    fillRect(w, 0, 20, 20, 7, M.Wood);
    fillRect(w, 0, 10, 20, 3, M.Acid);
    run(w, 2000);
    expect(w.count(M.Wood)).toBeLessThan(140);
    expect(w.count(M.Acid)).toBeLessThan(60);
    expect(w.count(M.Stone)).toBe(60);

    const pond = new World(20, 20, 29);
    fillRect(pond, 0, 10, 20, 10, M.Water);
    fillRect(pond, 0, 5, 20, 2, M.Acid);
    run(pond, 500);
    expect(pond.count(M.Water)).toBe(200);
  });
});

describe('gunpowder', () => {
  it('burns along a line like a fuse, popping as it goes', () => {
    const w = new World(80, 20, 30);
    fillRect(w, 0, 19, 80, 1, M.Stone);
    fillRect(w, 5, 18, 70, 1, M.Gunpowder);
    w.paint(5, 18, 0, M.Fire);
    run(w, 400);
    expect(w.count(M.Gunpowder)).toBe(0);
  });
});

describe('dunes and drifts', () => {
  const pileCentre = (wind: number, m: MaterialId): number => {
    const w = new World(120, 40, 13);
    for (let x = 0; x < 120; x++) w.set(x, 39, M.Stone);
    for (let y = 30; y < 39; y++) for (let x = 30; x < 50; x++) w.set(x, y, m);
    w.wind = wind;
    for (let f = 0; f < 1500; f++) w.step();
    let n = 0;
    let sx = 0;
    for (let i = 0; i < w.size; i++) if (w.mat[i] === m) { n++; sx += i % 120; }
    return sx / n;
  };

  it('creep downwind in a strong wind, grain by grain; snow drifts faster than sand', () => {
    const still = pileCentre(0, M.Sand);
    expect(pileCentre(1, M.Sand) - still).toBeGreaterThan(3);
    expect(pileCentre(1, M.Snow) - pileCentre(0, M.Snow)).toBeGreaterThan(pileCentre(1, M.Sand) - still);
  });
});

describe('wind', () => {
  it('pushes smoke and falling sand downwind', () => {
    const w = new World(100, 60, 31);
    w.wind = 1;
    fillRect(w, 45, 50, 10, 5, M.Smoke);
    for (let x = 45; x < 55; x++) w.set(x, 0, M.Sand);
    run(w, 60);
    let smokeX = 0;
    let smokeN = 0;
    let sandX = 0;
    let sandN = 0;
    for (let y = 0; y < 60; y++)
      for (let x = 0; x < 100; x++) {
        if (w.get(x, y) === M.Smoke) { smokeX += x; smokeN++; }
        if (w.get(x, y) === M.Sand) { sandX += x; sandN++; }
      }
    expect(smokeX / smokeN).toBeGreaterThan(55);
    expect(sandX / sandN).toBeGreaterThan(51);
  });
});

describe('sunlight', () => {
  function count(w: World, m: number): number {
    let n = 0;
    for (let i = 0; i < w.size; i++) if (w.mat[i] === m) n++;
    return n;
  }
  function fill(w: World, x0: number, y0: number, wd: number, ht: number, m: MaterialId): void {
    for (let y = y0; y < y0 + ht; y++) for (let x = x0; x < x0 + wd; x++) w.set(x, y, m);
  }

  it('warms the first thing it reaches, and nothing in its shade', () => {
    const w = new World(60, 40, 1);
    fill(w, 0, 30, 60, 10, M.Stone);
    fill(w, 30, 10, 30, 1, M.Stone); // a roof over the right half
    w.sun = 1;
    for (let f = 0; f < 1200; f++) w.step();
    expect(w.temp[30 * 60 + 10]).toBeGreaterThan(AMBIENT_TEMP + 10); // sunlit floor (it loses some into the rock)
    expect(w.temp[10 * 60 + 45]).toBeGreaterThan(AMBIENT_TEMP + 10); // the roof
    expect(w.temp[30 * 60 + 45]).toBeLessThan(AMBIENT_TEMP + 5); // floor in the roof's shade
    expect(w.temp[30 * 60 + 10]).toBeLessThanOrEqual(AMBIENT_TEMP + 28.01); // a hot summer surface, no more
  });

  it('shines through glass, like a greenhouse', () => {
    const w = new World(40, 40, 2);
    fill(w, 0, 30, 40, 10, M.Stone);
    fill(w, 0, 10, 40, 1, M.Glass);
    w.sun = 1;
    for (let f = 0; f < 1200; f++) w.step();
    expect(w.temp[30 * 40 + 20]).toBeGreaterThan(AMBIENT_TEMP + 10);
  });

  it('strong sun melts snow in the open but not in the shade; weak sun melts none', () => {
    const run = (sun: number): [number, number] => {
      const w = new World(80, 60, 3);
      fill(w, 0, 50, 80, 10, M.Stone);
      fill(w, 0, 44, 80, 6, M.Snow);
      fill(w, 40, 30, 40, 1, M.Stone);
      w.sun = sun;
      for (let f = 0; f < 1800; f++) w.step();
      let open = 0;
      let shade = 0;
      for (let y = 30; y < 50; y++) {
        for (let x = 0; x < 80; x++) {
          if (w.mat[y * 80 + x] !== M.Snow) continue;
          if (x < 36) open++;
          else if (x >= 44) shade++;
        }
      }
      return [open, shade];
    };
    const [open, shade] = run(1);
    expect(open).toBeLessThan(216 * 0.85);
    expect(shade).toBe(216);
    expect(run(0.5)).toEqual([216, 216]);
  });

  it('burns clouds off from the top, slowly enough that a cloud keeps its body for a while', () => {
    const run = (sun: number, frames: number): number => {
      const w = new World(80, 100, 4);
      fill(w, 0, 22, 80, 6, M.Cloud);
      w.sun = sun;
      for (let f = 0; f < frames; f++) w.step();
      return count(w, M.Cloud);
    };
    // After 10 seconds of strong sun most of the cloud is still there...
    expect(run(1, 600)).toBeGreaterThan(run(0, 600) * 0.8);
    // ...but after a minute the sun has burnt a good part of it away.
    expect(run(1, 3600)).toBeLessThan(run(0, 3600) * 0.6);
  });

  it('evaporates water into vapour, which rises and makes clouds: the water cycle', () => {
    const run = (sun: number): World => {
      const w = new World(120, 100, 5);
      fill(w, 0, 80, 120, 20, M.Water);
      w.sun = sun;
      for (let f = 0; f < 1800; f++) w.step();
      return w;
    };
    const sunny = run(0.5);
    expect(sunny.created[M.Vapour]).toBeGreaterThan(50);
    // Vapour condenses into cloud at the cloud layer, or into cirrus if it climbs above it.
    expect(sunny.created[M.Cloud] + sunny.created[M.Cirrus]).toBeGreaterThan(20);
    const dark = run(0);
    expect(dark.created[M.Vapour]).toBe(0);
    expect(dark.created[M.Cloud]).toBe(0);
  });

  it('dries salt water into salt, and mud into earth', () => {
    const w = new World(80, 40, 6);
    fill(w, 0, 36, 40, 4, M.SaltWater);
    fill(w, 40, 36, 40, 4, M.Mud);
    w.sun = 1;
    for (let f = 0; f < 3600; f++) w.step();
    expect(count(w, M.Salt)).toBeGreaterThan(20);
    expect(count(w, M.Earth)).toBeGreaterThan(40);
  });
});

describe('noise (audible events for the UI)', () => {
  it('counts explosions with their size, acid eating, and fireworks bursting', () => {
    const w = new World(40, 40, 10);
    w.explode(20, 20, 6);
    w.explode(10, 10, 3);
    expect(w.noise.blasts).toBe(2);
    expect(w.noise.blastRadius).toBe(6);
    for (let x = 0; x < 40; x++) w.set(x, 39, M.Sand);
    for (let x = 0; x < 40; x++) w.set(x, 38, M.Acid);
    for (let f = 0; f < 30; f++) w.step();
    expect(w.noise.fizzes).toBeGreaterThan(0);
    const f = new World(20, 40, 11);
    f.set(10, 35, M.Fireworks);
    f.ignite(f.idx(10, 35));
    for (let k = 0; k < 400 && f.noise.bursts === 0; k++) f.step();
    expect(f.noise.bursts).toBe(1);
  });
});

describe('lightning', () => {
  it('builds charge (corona) for most of a second before it strikes', { timeout: 30000 }, () => {
    const w = new World(60, 120, 17);
    for (let y = 22; y < 42; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Cloud);
    let charging = -1;
    let struck = -1;
    // (In some worlds the first charge is lost, when its storm cell clears back into cloud. Not this one.)
    for (let f = 0; f < 8000 && struck < 0; f++) {
      w.step();
      if (charging < 0 && w.noise.corona > 0) charging = f;
      if (w.noise.strikes > 0) struck = f;
      w.noise.corona = w.noise.strikes = 0;
    }
    expect(struck).toBeGreaterThan(0);
    expect(struck - charging).toBeGreaterThanOrEqual(39);
  });
});

describe('lightning rods', () => {
  it('draw strikes from a storm to themselves', () => {
    const w = new World(60, 120, 16);
    for (let y = 22; y < 52; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Cloud);
    for (let y = 100; y < 120; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Stone);
    for (let y = 60; y < 100; y++) w.set(30, y, M.Copper); // a copper spire
    let strikes = 0;
    let hits = 0;
    for (let f = 0; f < 3000; f++) {
      w.step();
      if (w.noise.strikes > 0) {
        strikes += w.noise.strikes;
        // Did this one land on the spire (a copper cell freshly charged)?
        for (let y = 50; y < 100; y++) if (w.mat[y * 60 + 30] === M.Copper && w.charge[y * 60 + 30] === CHARGE_ACTIVE) { hits++; break; }
      }
      w.noise.strikes = 0;
    }
    expect(strikes).toBeGreaterThan(4);
    // The rod reaches about 25 of the 60 columns, so roughly 40% of strikes: well over a fifth.
    expect(hits).toBeGreaterThan(strikes * 0.2);
    // And it survives them: lightning doesn't melt it away.
    let copper = 0;
    for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Copper) copper++;
    expect(copper).toBeGreaterThanOrEqual(38);
  });
});

describe('dynamo', () => {
  // A dynamo at the end of a copper wire; counts frames the middle of the wire is live.
  const pulses = (setup: (w: World) => void): number => {
    const w = new World(40, 30, 16);
    for (let x = 0; x < 40; x++) w.set(x, 29, M.Stone);
    w.set(5, 20, M.Dynamo);
    for (let x = 6; x < 30; x++) w.set(x, 20, M.Copper);
    setup(w);
    let n = 0;
    for (let f = 0; f < 600; f++) {
      w.step();
      if (w.charge[20 * 40 + 18] > 0) n++;
    }
    return n;
  };

  it('pulses a wire while the wind turns it, or water pours onto it', () => {
    expect(pulses((w) => (w.wind = 1))).toBeGreaterThan(10);
    // A water wheel, in still air: a tank on a shelf, draining through a hole above the dynamo.
    expect(
      pulses((w) => {
        for (let x = 0; x < 40; x++) w.set(x, 6, x === 5 ? M.Empty : M.Stone);
        for (let y = 0; y < 6; y++) for (let x = 0; x < 40; x++) w.set(x, y, M.Water);
      }),
    ).toBeGreaterThan(5);
  });

  it('stays still in still air, or walled in out of the wind', () => {
    expect(pulses(() => {})).toBe(0);
    expect(
      pulses((w) => {
        w.wind = 1;
        w.set(4, 20, M.Stone);
        w.set(5, 19, M.Stone);
      }),
    ).toBe(0);
  });
});

describe('electromagnet', () => {
  // A standing iron wire with iron filings lying beside it; returns how far the filings are from it.
  const spread = (powered: boolean): number => {
    const w = new World(40, 40, 17);
    for (let x = 0; x < 40; x++) w.set(x, 39, M.Stone);
    for (let y = 10; y < 39; y++) w.set(10, y, M.Iron);
    if (powered) w.set(9, 38, M.Battery);
    for (let x = 13; x < 20; x++) w.set(x, 38, M.IronFilings);
    for (let f = 0; f < 2000; f++) w.step();
    let n = 0;
    let d = 0;
    for (let i = 0; i < w.size; i++) if (w.mat[i] === M.IronFilings) { n++; d += Math.abs((i % 40) - 10); }
    return d / n;
  };

  it('a live iron wire pulls iron filings towards it; a dead one does not', () => {
    expect(spread(true)).toBeLessThan(spread(false) - 1);
  });
});

describe('solar cell', () => {
  const pulses = (sun: number, roof: MaterialId | null): number => {
    const w = new World(40, 30, 9);
    w.set(5, 20, M.SolarCell);
    for (let x = 6; x < 30; x++) w.set(x, 20, M.Copper);
    if (roof !== null) for (let x = 0; x < 40; x++) w.set(x, 10, roof);
    w.sun = sun;
    let n = 0;
    for (let f = 0; f < 600; f++) {
      w.step();
      if (w.charge[20 * 40 + 20] > 0) n++;
    }
    return n;
  };

  it('sends pulses along a wire while the sun shines on it, even through glass', () => {
    expect(pulses(1, null)).toBeGreaterThan(10);
    expect(pulses(1, M.Glass)).toBeGreaterThan(10);
    expect(pulses(0.5, null)).toBeLessThan(pulses(1, null));
  });

  it('does nothing in the shade or with the sun off', () => {
    expect(pulses(1, M.Stone)).toBe(0);
    expect(pulses(0, null)).toBe(0);
  });
});

describe('sunny plants', () => {
  // Grass on loam, the right half under a stone roof; returns grass grown in the open and in the
  // shade, added up over a few worlds (a single one is too noisy: from 7/14 to 12/8 with the sun off).
  const grow = (sun: number): [number, number] => {
    let open = 0;
    let shade = 0;
    for (let seed = 14; seed < 18; seed++) {
      const w = new World(80, 40, seed);
      for (let x = 0; x < 80; x++) {
        w.set(x, 39, M.Loam);
        w.set(x, 38, M.Loam);
      }
      for (let x = 40; x < 80; x++) w.set(x, 20, M.Stone);
      w.set(10, 37, M.Grass);
      w.set(60, 37, M.Grass);
      w.sun = sun;
      for (let f = 0; f < 1500; f++) w.step();
      for (let i = 0; i < w.size; i++) {
        if (w.mat[i] !== M.Grass) continue;
        if (i % 80 < 40) open++;
        else shade++;
      }
    }
    return [open, shade];
  };

  it('with the sun out, grow faster in sunlight than in shade', () => {
    const [open, shade] = grow(1);
    expect(open).toBeGreaterThan(shade * 1.5);
  });

  it('grow the same in sun and shade when the sun is off', () => {
    const [open, shade] = grow(0);
    expect(Math.abs(open - shade)).toBeLessThan(Math.max(open, shade) * 0.4);
  });
});

describe('sweets', () => {
  it('caramel sets into toffee as it cools, and toffee melts back above 100°', () => {
    const w = new World(20, 20, 18);
    for (let y = 15; y < 20; y++) for (let x = 0; x < 20; x++) w.set(x, y, M.Caramel);
    for (let f = 0; f < 1500; f++) w.step();
    let toffee = 0;
    for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Toffee) toffee++;
    expect(toffee).toBe(100);
    const i = w.idx(10, 17);
    w.temp[i] = 150;
    w.step();
    expect(w.mat[i]).toBe(M.Caramel);
  });

  it('seeds pop into popcorn that jumps into the air, and you can hear it', () => {
    const w = new World(40, 40, 19);
    for (let y = 31; y < 40; y++) for (let x = 0; x < 40; x++) w.set(x, y, M.Lava);
    for (let x = 0; x < 40; x++) w.set(x, 30, M.Stone);
    for (let x = 10; x < 30; x++) w.set(x, 29, M.Seed);
    let pops = 0;
    let highest = 40;
    for (let f = 0; f < 600; f++) {
      w.step();
      pops += w.noise.pops;
      w.noise.pops = 0;
      for (let k = 0; k < w.size; k++) if (w.mat[k] === M.Popcorn) highest = Math.min(highest, Math.floor(k / 40));
    }
    expect(pops).toBeGreaterThan(10);
    expect(highest).toBeLessThan(26); // well up above the plate it popped on
  });
});

describe('icicles', () => {
  it('grow where water drips past ice, but not under the ice of a frozen pond', () => {
    const drip = new World(40, 40, 20);
    for (let x = 0; x < 40; x++) if (x < 18 || x > 22) drip.set(x, 10, M.Ice);
    for (let y = 5; y < 10; y++) for (let x = 0; x < 40; x++) drip.set(x, y, M.Water);
    const pond = new World(40, 40, 20);
    for (let y = 20; y < 40; y++) for (let x = 0; x < 40; x++) pond.set(x, y, M.Water);
    for (let x = 0; x < 40; x++) pond.set(x, 19, M.Ice);
    for (let f = 0; f < 600; f++) {
      drip.step();
      pond.step();
    }
    const count = (w: World): number => w.mat.reduce((n, m) => n + (m === M.Icicle ? 1 : 0), 0);
    expect(count(drip)).toBeGreaterThan(2);
    expect(count(pond)).toBe(0);
  });
});

describe('garden', () => {
  it('a seed on fertiliser grows into a tree with no water anywhere; on dry earth it waits', () => {
    const grow = (ground: MaterialId): number => {
      const w = new World(40, 60, 21);
      for (let x = 0; x < 40; x++) w.set(x, 59, ground);
      w.set(20, 58, M.Seed);
      for (let f = 0; f < 2000; f++) w.step();
      return w.created[M.Wood];
    };
    expect(grow(M.Fertiliser)).toBeGreaterThan(5);
    expect(grow(M.Earth)).toBe(0);
  });

  it('a heap of seeds by a pond grows a tree or two, not one from every seed', { timeout: 30000 }, () => {
    for (const r of [4, 8]) {
      for (let seed = 1; seed <= 4; seed++) {
        const w = new World(200, 120, seed);
        for (let y = 100; y < 120; y++) for (let x = 0; x < 200; x++) w.set(x, y, x > 120 && y < 108 ? M.Water : M.Earth);
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r) w.set(112 + dx, 85 + dy, M.Seed);
        for (let f = 0; f < 1800; f++) w.step();
        // Trunks, counted along the ground (a big one is three cells across).
        let trunks = 0;
        for (let x = 0, last = -9; x < 200; x++) if (w.get(x, 99) === M.Wood) {
          if (x - last > 3) trunks++;
          last = x;
        }
        expect(trunks, `a brush of ${r}, seed ${seed}`).toBeGreaterThanOrEqual(1);
        expect(trunks, `a brush of ${r}, seed ${seed}`).toBeLessThanOrEqual(4);
      }
    }
  });

  it('a heap of seeds on dry earth waits, like a single one', () => {
    const w = new World(60, 60, 3);
    for (let x = 0; x < 60; x++) w.set(x, 59, M.Earth);
    for (let y = 50; y < 55; y++) for (let x = 27; x < 33; x++) w.set(x, y, M.Seed);
    for (let f = 0; f < 2000; f++) w.step();
    expect(w.count(M.Wood)).toBe(0);
  });

  it('compost rots down into loam', () => {
    const w = new World(20, 20, 22);
    for (let y = 16; y < 20; y++) for (let x = 0; x < 20; x++) w.set(x, y, M.Compost);
    for (let f = 0; f < 3200; f++) w.step();
    let loam = 0;
    let compost = 0;
    for (let i = 0; i < w.size; i++) {
      if (w.mat[i] === M.Loam) loam++;
      else if (w.mat[i] === M.Compost) compost++;
    }
    expect(compost).toBe(0);
    expect(loam).toBe(80);
  });
});

describe('paint and neon', () => {
  it('red paint dries where it lies', () => {
    const w = new World(20, 20, 23);
    for (let x = 0; x < 20; x++) w.set(x, 19, M.RedPaint);
    for (let f = 0; f < 1000; f++) w.step();
    let dried = 0;
    for (let i = 0; i < w.size; i++) if (w.mat[i] === M.DriedPaint) dried++;
    expect(dried).toBe(20);
  });

  it('neon in a glass tube carries pulses from a battery', () => {
    const w = new World(30, 10, 24);
    for (let x = 0; x < 30; x++) {
      w.set(x, 3, M.Glass);
      w.set(x, 5, M.Glass);
      w.set(x, 4, M.Neon);
    }
    w.set(0, 4, M.Battery);
    let lit = 0;
    for (let f = 0; f < 600; f++) {
      w.step();
      if (w.charge[w.idx(15, 4)] > 0 && w.mat[w.idx(15, 4)] === M.Neon) lit++;
    }
    expect(lit).toBeGreaterThan(5);
  });
});

describe('vents', () => {
  const count = (w: World, m: number): number => w.mat.reduce((n, v) => n + (v === m ? 1 : 0), 0);

  it('a spring trickles water until its reservoir is spent, then turns to stone', () => {
    const w = new World(30, 30, 25);
    for (let x = 0; x < 30; x++) w.set(x, 29, M.Stone);
    w.set(15, 28, M.Spring);
    w.step();
    const i = w.idx(15, 28);
    w.life[i] = 21; // twenty cells left in the aquifer
    for (let f = 0; f < 3000; f++) w.step();
    expect(w.mat[i]).toBe(M.Stone);
    expect(w.created[M.Water]).toBe(20);
  });

  it('only release into open air: a vent sealed in rock is silent', () => {
    const w = new World(10, 10, 26);
    for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) w.set(x, y, M.Stone);
    w.set(5, 5, M.GasVent);
    for (let f = 0; f < 1000; f++) w.step();
    expect(w.created[M.SwampGas]).toBe(0);
    expect(w.mat[w.idx(5, 5)]).toBe(M.GasVent);
  });

  it('a gusher shoots oil high into the air', () => {
    const w = new World(40, 60, 27);
    for (let x = 0; x < 40; x++) w.set(x, 59, M.Stone);
    w.set(20, 58, M.Gusher);
    let highest = 60;
    for (let f = 0; f < 1500; f++) {
      w.step();
      for (let k = 0; k < w.size; k++) if (w.mat[k] === M.Oil) highest = Math.min(highest, Math.floor(k / 40));
    }
    expect(highest).toBeLessThan(45);
  });

  it('a spring fills its own pond: it keeps flowing up through the water above it', () => {
    const w = new World(20, 30, 28);
    for (let y = 0; y < 30; y++) {
      w.set(0, y, M.Stone);
      w.set(19, y, M.Stone);
    }
    for (let x = 0; x < 20; x++) w.set(x, 29, M.Stone);
    w.set(10, 28, M.Spring);
    for (let f = 0; f < 4000; f++) w.step();
    expect(count(w, M.Water)).toBeGreaterThan(80); // several rows deep over the spring
  });

  it('all together release no more than the per-frame budget', () => {
    const w = new World(100, 40, 29);
    for (let x = 0; x < 100; x++) {
      w.set(x, 39, M.Stone);
      w.set(x, 38, M.VolcanicVent);
    }
    let worst = 0;
    let last = 0;
    for (let f = 0; f < 200; f++) {
      w.step();
      worst = Math.max(worst, w.created[M.Lava] - last);
      last = w.created[M.Lava];
    }
    expect(worst).toBeLessThanOrEqual(48);
    expect(last).toBeGreaterThan(48);
  });

  it('a pot boiled over a wood fire does not open a fumarole', () => {
    const w = new World(40, 40, 3);
    for (let x = 10; x < 30; x++) w.set(x, 30, M.Stone);
    for (let y = 20; y < 30; y++) {
      w.set(10, y, M.Stone);
      w.set(29, y, M.Stone);
    }
    for (let y = 22; y < 30; y++) for (let x = 11; x < 29; x++) w.set(x, y, M.Water);
    for (let y = 31; y < 40; y++) for (let x = 8; x < 32; x++) w.set(x, y, M.Wood);
    for (let x = 8; x < 32; x++) w.ignite(w.idx(x, 39));
    for (let f = 0; f < 3000; f++) w.step();
    expect(w.created[M.Steam]).toBeGreaterThan(100);
    expect(w.created[M.Fumarole]).toBe(0);
  });

  it('a sinkhole drains a pool', () => {
    const w = new World(20, 20, 30);
    for (let y = 0; y < 20; y++) {
      w.set(0, y, M.Stone);
      w.set(19, y, M.Stone);
    }
    for (let x = 0; x < 20; x++) w.set(x, 19, M.Stone);
    w.set(10, 19, M.Sinkhole);
    for (let y = 14; y < 19; y++) for (let x = 1; x < 19; x++) w.set(x, y, M.Water);
    for (let f = 0; f < 3000; f++) w.step();
    expect(count(w, M.Water)).toBe(0);
  });
});

describe('ants, yeast and coral', () => {
  const count = (w: World, m: number): number => w.mat.reduce((n, v) => n + (v === m ? 1 : 0), 0);

  it('ants dig into the earth and carry the grains up into anthills', () => {
    const w = new World(60, 40, 31);
    for (let y = 25; y < 40; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Earth);
    for (let x = 10; x < 60; x += 10) w.set(x, 24, M.Ant);
    for (let x = 3; x < 60; x += 6) w.set(x, 24, M.Sugar); // something to eat
    for (let f = 0; f < 4000; f++) w.step();
    let heaped = 0;
    let below = 0;
    for (let y = 0; y < 25; y++) for (let x = 0; x < 60; x++) if (w.mat[y * 60 + x] === M.Earth) heaped++;
    for (let y = 26; y < 40; y++) for (let x = 0; x < 60; x++) if (w.mat[y * 60 + x] === M.Ant) below++;
    expect(heaped).toBeGreaterThan(3); // mounds above the old ground level (loose earth slumps, so they stay small)
    expect(below).toBeGreaterThan(0); // and ants down in the earth, digging
  });

  it('yeast ferments sugar into alcohol and carbon dioxide; sugar water alone does not', () => {
    const brew = (yeast: boolean): World => {
      const w = new World(30, 30, 32);
      for (let y = 15; y < 30; y++) for (let x = 0; x < 30; x++) w.set(x, y, M.Water);
      for (let x = 0; x < 30; x++) w.set(x, 29, M.Sugar);
      if (yeast) for (let x = 2; x < 30; x += 4) w.set(x, 27, M.Yeast);
      for (let f = 0; f < 3000; f++) w.step();
      return w;
    };
    const brewed = brew(true);
    expect(brewed.created[M.Alcohol]).toBeGreaterThan(3);
    expect(brewed.created[M.CarbonDioxide]).toBeGreaterThan(3);
    const plain = brew(false);
    expect(plain.created[M.Alcohol]).toBe(0);
  });

  it('yeast dies away with no sugar', () => {
    const w = new World(20, 20, 33);
    for (let y = 5; y < 20; y++) for (let x = 0; x < 20; x++) w.set(x, y, M.Water);
    for (let x = 2; x < 20; x += 3) w.set(x, 12, M.Yeast);
    for (let f = 0; f < 4000; f++) w.step();
    expect(count(w, M.Yeast)).toBe(0);
  });

  it('a coral polyp builds a reef in salt water, and bleaches when the water gets too hot', () => {
    const w = new World(40, 40, 34);
    for (let y = 10; y < 40; y++) for (let x = 0; x < 40; x++) w.set(x, y, M.SaltWater);
    w.set(20, 30, M.CoralPolyp);
    for (let f = 0; f < 4000; f++) w.step();
    expect(count(w, M.CoralRock)).toBeGreaterThan(5);
    expect(count(w, M.CoralPolyp)).toBeGreaterThan(0);
    const hot = new World(10, 10, 35);
    for (let i = 0; i < hot.size; i++) hot.setCell(i, M.SaltWater);
    const p = hot.idx(5, 5);
    hot.setCell(p, M.CoralPolyp);
    hot.temp[p] = 50;
    hot.step();
    expect(hot.mat[p]).toBe(M.CoralRock);
  });
});

describe('wind and life', () => {
  it('flowers in the wind send seeds off downwind', () => {
    const blow = (wind: number): number => {
      const w = new World(80, 30, 36);
      for (let x = 0; x < 80; x++) w.set(x, 29, M.Stone);
      for (let x = 10; x < 20; x++) w.set(x, 20, M.Flower);
      w.wind = wind;
      for (let f = 0; f < 3000; f++) w.step();
      let far = 0;
      for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Seed && i % 80 > 25) far++;
      return far;
    };
    expect(blow(1)).toBeGreaterThan(2);
    expect(blow(0)).toBe(0);
  });

  it('a fire races along before the wind', () => {
    const burn = (wind: number): number => {
      const w = new World(100, 20, 37);
      for (let x = 0; x < 100; x++) {
        w.set(x, 19, M.Stone);
        w.set(x, 18, M.Wood);
      }
      w.ignite(w.idx(0, 18));
      w.wind = wind;
      for (let f = 0; f < 400; f++) w.step();
      let reach = 0;
      for (let x = 0; x < 100; x++) if (w.mat[18 * 100 + x] !== M.Wood || w.burn[18 * 100 + x] > 0) reach = x;
      return reach;
    };
    expect(burn(1)).toBeGreaterThan(burn(0) * 1.3);
  });
});

describe('circuits: accumulator, thermocouple, heat lamp', () => {
  it('an accumulator charged by a solar cell keeps a wire pulsing after the sun goes', () => {
    const night = (withAccumulator: boolean): number => {
      const w = new World(40, 30, 38);
      w.set(5, 20, M.SolarCell);
      for (let x = 6; x < 35; x++) w.set(x, 20, M.Copper);
      if (withAccumulator) w.set(10, 20, M.Accumulator);
      w.sun = 1;
      for (let f = 0; f < 2000; f++) w.step();
      w.sun = 0;
      let pulses = 0;
      for (let f = 0; f < 800; f++) {
        w.step();
        if (w.charge[w.idx(25, 20)] === CHARGE_ACTIVE) pulses++;
      }
      return pulses;
    };
    expect(night(true)).toBeGreaterThan(3);
    expect(night(false)).toBe(0);
  });

  it('a thermocouple pulses while one side is far hotter than the other', () => {
    const pulses = (hot: boolean): number => {
      const w = new World(40, 30, 39);
      w.set(10, 20, M.Thermocouple);
      // A cup of lava against its left side (or an empty cup).
      w.set(8, 20, M.Stone);
      w.set(8, 21, M.Stone);
      w.set(9, 21, M.Stone);
      w.set(10, 21, M.Stone);
      if (hot) w.set(9, 20, M.Lava);
      for (let x = 11; x < 35; x++) w.set(x, 20, M.Copper);
      let n = 0;
      for (let f = 0; f < 600; f++) {
        w.step();
        if (w.charge[w.idx(25, 20)] === CHARGE_ACTIVE) n++;
      }
      return n;
    };
    expect(pulses(true)).toBeGreaterThan(3);
    expect(pulses(false)).toBe(0);
  });

  it("a heat lamp's warmth fades with distance", () => {
    const warmth = (gap: number): number => {
      const w = new World(40, 130, 43);
      for (let x = 0; x < 40; x++) w.set(x, 129, M.Stone);
      w.set(20, 128 - gap, M.HeatLamp);
      w.set(19, 128 - gap, M.Battery);
      for (let f = 0; f < 800; f++) w.step();
      let hottest = 0;
      for (let x = 0; x < 40; x++) hottest = Math.max(hottest, w.temp[w.idx(x, 129)]);
      return hottest;
    };
    expect(warmth(10)).toBeGreaterThan(warmth(110) + 30);
  });

  it('a powered heat lamp melts the ice beneath it; an unpowered one does not', () => {
    const ice = (powered: boolean): number => {
      // A lamp about ten cells above a small block of ice.
      const w = new World(30, 40, 40);
      w.set(15, 25, M.HeatLamp);
      if (powered) w.set(14, 25, M.Battery);
      for (let x = 0; x < 30; x++) w.set(x, 39, M.Stone);
      for (let y = 36; y < 39; y++) for (let x = 13; x < 18; x++) w.set(x, y, M.Ice);
      for (let f = 0; f < 2000; f++) w.step();
      let n = 0;
      for (let y = 30; y < 39; y++) if (w.mat[w.idx(15, y)] === M.Ice) n++;
      return n;
    };
    expect(ice(true)).toBeLessThan(3);
    expect(ice(false)).toBe(3);
  });
});

describe('creatures and the elements', () => {
  it('a fish at the edge of a blast is stunned and floats up, then comes round', () => {
    const w = new World(40, 40, 41);
    for (let y = 10; y < 40; y++) for (let x = 0; x < 40; x++) w.set(x, y, M.Water);
    w.set(20, 35, M.Fish);
    w.explode(20, 26, 6);
    let fish = -1;
    for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Fish) fish = i;
    expect(fish).toBeGreaterThanOrEqual(0);
    expect(w.vel[fish]).toBeGreaterThan(0);
    for (let f = 0; f < 300; f++) w.step();
    for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Fish) expect(w.vel[i]).toBe(0);
  });

  it('a dry snail in strong sun withdraws into its shell; in shade it crawls', () => {
    const moved = (sun: number): boolean => {
      const w = new World(40, 30, 42);
      for (let x = 0; x < 40; x++) w.set(x, 29, M.Stone);
      w.set(20, 28, M.Snail);
      w.sun = sun;
      for (let f = 0; f < 400; f++) w.step();
      return w.mat[w.idx(20, 28)] !== M.Snail;
    };
    expect(moved(1)).toBe(false);
    expect(moved(0)).toBe(true);
  });
});

describe('rain', () => {
  it('is the cloud itself coming down, never water from nowhere', () => {
    // A storm-deep cloud (30 rows) pours; every drop costs a cloud cell, so water plus whatever is
    // still cloud or vapour never exceeds the cloud it started as.
    const w = new World(60, 80, 7);
    for (let y = 10; y < 40; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Cloud);
    for (let f = 0; f < 3000; f++) w.step();
    let water = 0, airborne = 0;
    for (let i = 0; i < w.size; i++) {
      const m = w.mat[i];
      if (m === M.Water) water++;
      else if (m === M.Cloud || m === M.StormCloud || m === M.Cirrus || m === M.Vapour || m === M.Steam) airborne++;
    }
    expect(water).toBeGreaterThan(300);
    expect(water + airborne).toBeLessThanOrEqual(1800);
  });

  it('pours from a thick cloud, which rains itself thinner from the bottom up', () => {
    const rain = (rows: number): number => {
      const w = new World(60, 140, 8);
      for (let y = 30; y < 30 + rows; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Cloud);
      for (let f = 0; f < 300; f++) w.step();
      return w.created[M.Water];
    };
    expect(rain(40)).toBeGreaterThan(rain(6) * 3);
  });
});


describe('clouds', () => {
  function count(w: World, m: number): number {
    let n = 0;
    for (let i = 0; i < w.size; i++) if (w.mat[i] === m) n++;
    return n;
  }
  it('a fair-weather cloud keeps its body and gathers into a heap: flat base, domed top, no lightning', () => {
    // Clouds used to have a lifetime and pour from any depth, so a cloud this size was gone in
    // 20 seconds. Now it sits on the cloud base, only drizzling, and heaps up like cumulus.
    const w = new World(80, 80, 1);
    for (let y = 14; y < 24; y++) for (let x = 0; x < 80; x++) w.set(x, y, M.Cloud);
    run(w, 1800);
    expect(count(w, M.Cloud)).toBeGreaterThan(800 * 0.85);
    const column = (x: number): number => {
      let n = 0;
      for (let y = 0; y < 80; y++) if (w.get(x, y) === M.Cloud) n++;
      return n;
    };
    // Domed: thick in the middle, thin at the edges.
    expect(column(40)).toBeGreaterThan(column(8) + 5);
    expect(column(40)).toBeGreaterThan(column(72) + 5);
    // Flat underneath: its base is level to within a few rows across the middle of the heap.
    const baseOf = (x: number): number => {
      for (let y = 79; y >= 0; y--) if (w.get(x, y) === M.Cloud) return y;
      return -1;
    };
    const bases = [25, 32, 40, 48, 55].map(baseOf);
    expect(Math.max(...bases) - Math.min(...bases)).toBeLessThanOrEqual(3);
    expect(w.created[M.StormCloud]).toBe(0);
    expect(w.noise.strikes).toBe(0);
  });

  it('a deep cloud grows a storm base that pours, then clears to fair-weather cloud', { timeout: 20000 }, () => {
    const w = new World(60, 120, 1);
    for (let y = 15; y < 55; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Cloud);
    run(w, 300);
    expect(count(w, M.StormCloud)).toBeGreaterThan(600);
    run(w, 2700);
    expect(w.created[M.Water]).toBeGreaterThan(1000);
    expect(w.noise.strikes).toBeGreaterThan(0);
    // (Torn-off wisps go back to vapour and recondense rather than vanishing, so it takes a while.)
    run(w, 4500);
    expect(count(w, M.StormCloud)).toBeLessThan(30);
    // What's left is a fair-weather cloud of real depth (at least eight rows across 60 columns),
    // not a wisp.
    expect(count(w, M.Cloud)).toBeGreaterThan(8 * 60);
  });

  it('strikes come one at a time, however big the storm', () => {
    const w = new World(200, 120, 2);
    for (let y = 10; y < 60; y++) for (let x = 0; x < 200; x++) w.set(x, y, M.Cloud);
    run(w, 600);
    // At least 40 frames between one strike charging and the next.
    expect(w.noise.strikes).toBeLessThanOrEqual(600 / 40);
    expect(w.noise.strikes).toBeGreaterThan(0);
  });

  it('vapour climbing above the cloud layer becomes cirrus, which fades and falls as drops, or snow in the cold', () => {
    const w = new World(60, 80, 1);
    for (let y = 0; y < 2; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Vapour);
    run(w, 600);
    expect(count(w, M.Cirrus)).toBe(120);
    run(w, 6000);
    expect(count(w, M.Cirrus)).toBeLessThan(10);
    // No water is lost: once the wisps faded for good, and dried up ponds.
    expect(w.count(M.Water) + w.count(M.Cirrus)).toBe(120);

    const cold = new World(60, 80, 1);
    cold.ambient = -4;
    for (let x = 0; x < 60; x++) cold.set(x, 0, M.Cirrus);
    run(cold, 5000);
    expect(cold.created[M.Snow]).toBeGreaterThan(50);
    expect(cold.created[M.Water]).toBeLessThan(5);
  });

  it('lone wisps of cloud evaporate back into vapour, which gathers at the cloud layer', () => {
    const w = new World(80, 80, 1);
    for (let k = 0; k < 40; k++) w.set(4 + (k % 20) * 4, 30 + Math.floor(k / 20) * 10, M.Cloud);
    run(w, 1200);
    // No specks are left where they were...
    let low = 0;
    for (let y = 25; y < 80; y++) for (let x = 0; x < 80; x++) if (w.get(x, y) === M.Cloud) low++;
    expect(low).toBe(0);
    // ...they went back to vapour (water isn't lost), and what gathered recondensed up high.
    expect(w.created[M.Vapour]).toBeGreaterThan(30);
    expect(count(w, M.Cloud) + count(w, M.Vapour)).toBeLessThanOrEqual(40);
  });
});

describe('day and night', () => {
  function fill(w: World, x0: number, y0: number, wd: number, ht: number, m: MaterialId): void {
    for (let y = y0; y < y0 + ht; y++) for (let x = x0; x < x0 + wd; x++) w.set(x, y, m);
  }

  it('the sun rises, peaks at midday, sets, and the night is coldest at midnight', () => {
    const day = 1000;
    expect(sunAt(0, day)).toBe(0);
    expect(sunAt(250, day)).toBe(1);
    expect(sunAt(100, day)).toBeGreaterThan(0.8); // mid-morning is already bright
    expect(sunAt(750, day)).toBe(-1);
    expect(sunAt(600, day)).toBeLessThan(-0.8);
    expect(sunAt(1250, day)).toBe(1); // and again the next day
    const w = new World(10, 10, 1);
    w.dayLength = day;
    for (let f = 0; f < 250; f++) w.step();
    expect(w.sun).toBeGreaterThan(0.99);
    for (let f = 0; f < 500; f++) w.step();
    expect(w.sun).toBeLessThan(-0.99);
  });

  it('a clear night chills open ground below freezing; under a cloud it stays warm', () => {
    const w = new World(60, 60, 1);
    // (Earth: bare stone holds more heat and stays above freezing through a night.)
    fill(w, 0, 45, 60, 15, M.Earth);
    fill(w, 30, 25, 30, 10, M.Cloud);
    w.sun = -1;
    // (Measured before the cloud's drizzle spreads across the flat ground as a puddle.)
    run(w, 450);
    expect(w.temp[45 * 60 + 10]).toBeLessThan(0);
    expect(w.temp[45 * 60 + 45]).toBeGreaterThan(AMBIENT_TEMP - 3);
  });

  it('mist rises off a pond on a clear night and it skins over with thin ice; the morning sun clears both', () => {
    const w = new World(60, 60, 1);
    fill(w, 0, 50, 60, 10, M.Stone);
    fill(w, 0, 44, 60, 6, M.Water);
    w.sun = -1;
    run(w, 1800);
    expect(w.created[M.Fog]).toBeGreaterThan(10);
    expect(w.count(M.ThinIce)).toBeGreaterThan(10);
    // Only a skin: most of the pond stays liquid.
    expect(w.count(M.Water)).toBeGreaterThan(200);
    w.sun = 1;
    run(w, 1800);
    expect(w.count(M.ThinIce)).toBe(0);
    expect(w.count(M.Fog)).toBe(0);
  });

  it('a pond on an ordinary day, or with the sun off, neither mists nor freezes', () => {
    for (const sun of [0, 1]) {
      const w = new World(60, 60, 1);
      fill(w, 0, 50, 60, 10, M.Stone);
      fill(w, 0, 44, 60, 6, M.Water);
      w.sun = sun;
      run(w, 1800);
      expect(w.created[M.Fog]).toBe(0);
      expect(w.created[M.ThinIce]).toBe(0);
    }
  });

  it('thin ice holds no cold of its own: left at room temperature it melts', () => {
    const w = new World(30, 30, 1);
    fill(w, 0, 20, 30, 10, M.Water);
    fill(w, 0, 19, 30, 1, M.ThinIce);
    run(w, 600);
    expect(w.count(M.ThinIce)).toBe(0);
  });

  it('freezing fog settling on frozen ground leaves frost; on warm ground it does not', () => {
    const frost = (groundTemp: number): number => {
      const w = new World(40, 30, 1);
      fill(w, 0, 20, 40, 10, M.Stone);
      fill(w, 0, 18, 40, 2, M.Fog);
      for (let x = 0; x < 40; x++) w.temp[20 * 40 + x] = groundTemp;
      // Keep the ground at that temperature, as a long clear night would.
      for (let f = 0; f < 120; f++) {
        for (let x = 0; x < 40; x++) w.temp[20 * 40 + x] = groundTemp;
        w.step();
      }
      return w.count(M.Frost);
    };
    expect(frost(-6)).toBeGreaterThan(10);
    expect(frost(AMBIENT_TEMP)).toBe(0);
  });

  it('fog evaporates into water vapour rather than vanishing', () => {
    const w = new World(40, 40, 1);
    fill(w, 0, 30, 40, 10, M.Stone);
    fill(w, 0, 28, 40, 2, M.Fog);
    run(w, 1300);
    expect(w.count(M.Fog)).toBe(0);
    expect(w.created[M.Vapour]).toBeGreaterThan(60);
  });

  it('gusty wind swells and drops, and now and then turns round', () => {
    let min = 0, max = 0, strong = 0, calm = 0;
    for (let f = 0; f < 20000; f++) {
      const g = gustAt(f);
      min = Math.min(min, g);
      max = Math.max(max, g);
      if (Math.abs(g) > 0.6) strong++;
      if (Math.abs(g) < 0.15) calm++;
    }
    expect(max).toBeGreaterThan(0.9);
    expect(min).toBeLessThan(-0.9);
    expect(strong).toBeGreaterThan(2000);
    expect(calm).toBeGreaterThan(500);
    const w = new World(10, 10, 1);
    w.gusty = true;
    run(w, 700);
    expect(w.wind).toBeCloseTo(gustAt(700), 5);
  });
});

describe('open edges', () => {
  function fill(w: World, x0: number, y0: number, wd: number, ht: number, m: MaterialId): void {
    for (let y = y0; y < y0 + ht; y++) for (let x = x0; x < x0 + wd; x++) w.set(x, y, m);
  }

  it('with walls (the default) sand piles up on the bottom; with open edges it falls out', () => {
    for (const open of [false, true]) {
      const w = new World(40, 40, 1);
      w.openEdges = open;
      fill(w, 15, 5, 10, 10, M.Sand);
      run(w, 300);
      if (open) expect(w.count(M.Sand)).toBe(0);
      else expect(w.count(M.Sand)).toBe(100);
    }
  });

  it('a floor you draw still holds things up with open edges', () => {
    const w = new World(40, 40, 1);
    w.openEdges = true;
    fill(w, 5, 30, 30, 2, M.Stone);
    fill(w, 15, 10, 10, 5, M.Sand);
    run(w, 400);
    expect(w.count(M.Sand)).toBe(50);
    expect(w.count(M.Stone)).toBe(60);
  });

  it('water flows out of an open side; smoke rises out of the top', () => {
    const w = new World(40, 40, 1);
    w.openEdges = true;
    fill(w, 0, 35, 40, 5, M.Stone);
    fill(w, 0, 30, 20, 5, M.Water);
    fill(w, 25, 5, 5, 5, M.Smoke);
    run(w, 600);
    expect(w.count(M.Water)).toBeLessThan(20);
    expect(w.count(M.Smoke)).toBe(0);
  });

  it('clouds leave only by the side the wind blows them towards', () => {
    const calm = new World(80, 80, 1);
    calm.openEdges = true;
    fill(calm, 0, 14, 80, 6, M.Cloud);
    run(calm, 600);
    expect(calm.count(M.Cloud)).toBeGreaterThan(400);
    const windy = new World(80, 80, 1);
    windy.openEdges = true;
    windy.wind = 1;
    fill(windy, 0, 14, 80, 6, M.Cloud);
    run(windy, 1200);
    expect(windy.count(M.Cloud)).toBeLessThan(40);
    // Blown off the edge, not rained out against it.
    expect(windy.created[M.Water]).toBeLessThan(100);
  });
});

describe('heat conduction', () => {
  it('metals carry heat through a thick plate better than stone, and brick hardly at all', () => {
    const topOf = (m: MaterialId): number => {
      const w = new World(40, 40, 1);
      for (let y = 34; y < 40; y++) for (let x = 0; x < 40; x++) w.set(x, y, M.Lava);
      for (let y = 29; y < 34; y++) for (let x = 0; x < 40; x++) w.set(x, y, m);
      run(w, 1800);
      return w.temp[29 * 40 + 20];
    };
    const copper = topOf(M.Copper);
    const tin = topOf(M.Tin);
    const stone = topOf(M.Stone);
    const brick = topOf(M.Brick);
    expect(copper).toBeGreaterThan(tin);
    expect(tin).toBeGreaterThan(stone + 20);
    // Five cells of tin over lava is still hot enough to pop seeds (180°) on top.
    expect(tin).toBeGreaterThan(180);
    expect(brick).toBeLessThan(AMBIENT_TEMP + 40);
  });
});

describe('after the storm', () => {
  function fill(w: World, x0: number, y0: number, wd: number, ht: number, m: MaterialId): void {
    for (let y = y0; y < y0 + ht; y++) for (let x = x0; x < x0 + wd; x++) w.set(x, y, m);
  }

  it('lightning striking soil leaves saltpetre (nitrates), and grass spreads faster on it', { timeout: 20000 }, () => {
    const w = new World(60, 120, 3);
    fill(w, 0, 112, 60, 8, M.Loam);
    fill(w, 0, 15, 60, 40, M.Cloud);
    for (let f = 0; f < 4000 && w.created[M.Saltpetre] === 0; f++) w.step();
    expect(w.noise.strikes).toBeGreaterThan(0);
    expect(w.created[M.Saltpetre]).toBeGreaterThan(0);
    const spread = (under: MaterialId): number => {
      const g = new World(40, 20, 4);
      fill(g, 0, 19, 40, 1, under);
      fill(g, 0, 18, 40, 1, M.Loam);
      g.set(20, 17, M.Grass);
      run(g, 1200);
      return g.count(M.Grass);
    };
    expect(spread(M.Saltpetre)).toBeGreaterThan(spread(M.Stone));
  });

  it('earthworms come up to the surface when rain soaks the ground, and survive there', () => {
    const surfaced = (rain: boolean): number => {
      const w = new World(40, 40, 5);
      fill(w, 0, 28, 40, 12, M.Loam);
      for (let x = 2; x < 40; x += 4) w.set(x, 36, M.Earthworm);
      for (let f = 0; f < 900; f++) {
        if (rain && f % 6 === 0) w.set(w.rng.int(0, 39), 0, M.Water);
        w.step();
      }
      let n = 0;
      for (let y = 0; y < 31; y++) for (let x = 0; x < 40; x++) if (w.get(x, y) === M.Earthworm) n++;
      return n;
    };
    expect(surfaced(true)).toBeGreaterThan(surfaced(false) + 3);
  });

  it('mushrooms sprout on wet loam in the shade, not in strong sun or on dry loam, and rot into compost', () => {
    const sprouts = (sun: number, wet: boolean): World => {
      const w = new World(60, 30, 6);
      fill(w, 0, 24, 60, 6, M.Loam);
      if (wet) for (let x = 0; x < 60; x += 2) w.set(x, 23, M.Water);
      w.sun = sun;
      run(w, 1500);
      return w;
    };
    expect(sprouts(0, true).created[M.Mushroom]).toBeGreaterThan(2);
    expect(sprouts(1, true).created[M.Mushroom]).toBe(0);
    expect(sprouts(0, false).created[M.Mushroom]).toBe(0);
    const w = new World(10, 10, 7);
    w.set(5, 9, M.Stone);
    w.set(5, 8, M.Mushroom);
    run(w, 3700);
    expect(w.count(M.Mushroom)).toBe(0);
    // Mostly water, few of them leave compost.
    const many = new World(40, 10, 7);
    for (let x = 0; x < 40; x++) {
      many.set(x, 9, M.Stone);
      many.set(x, 8, M.Mushroom);
      many.set(x, 7, M.Mushroom);
    }
    run(many, 3700);
    expect(many.count(M.Mushroom)).toBe(0);
    expect(many.created[M.Compost]).toBeGreaterThan(0);
    expect(many.created[M.Compost]).toBeLessThan(25);
  });

  it('a solar still: a shallow tray of salt water under glass in the sun gives fresh water and leaves salt', { timeout: 20000 }, () => {
    const w = new World(40, 40, 8);
    fill(w, 0, 36, 40, 4, M.Stone);
    fill(w, 0, 33, 40, 3, M.SaltWater);
    fill(w, 0, 20, 40, 1, M.Glass);
    w.sun = 1;
    run(w, 3000);
    expect(w.created[M.Water]).toBeGreaterThan(20);
    expect(w.count(M.Salt)).toBeGreaterThan(5);
  });

  it('the sea in the sun evaporates without filling up with salt (it stays dissolved in deep water)', { timeout: 20000 }, () => {
    const w = new World(40, 40, 9);
    fill(w, 0, 36, 40, 4, M.Stone);
    fill(w, 0, 20, 40, 16, M.SaltWater);
    w.sun = 1;
    run(w, 3000);
    expect(w.created[M.Vapour]).toBeGreaterThan(20);
    // (Before, the same sea left a grain of salt for every other cell that evaporated.)
    expect(w.count(M.Salt)).toBeLessThan(4);
  });
});

describe('birds', () => {
  function fill(w: World, x0: number, y0: number, wd: number, ht: number, m: MaterialId): void {
    for (let y = y0; y < y0 + ht; y++) for (let x = x0; x < x0 + wd; x++) w.set(x, y, m);
  }

  it('a seagull dives for fish and eats them', () => {
    const w = new World(40, 40, 1);
    fill(w, 0, 28, 40, 12, M.Water);
    for (let x = 3; x < 40; x += 5) w.set(x, 29, M.Fish);
    w.set(20, 18, M.Seagull);
    const fish = w.count(M.Fish);
    run(w, 1500);
    expect(w.count(M.Fish)).toBeLessThan(fish);
    expect(w.count(M.Seagull)).toBeGreaterThan(0);
  });

  it('a crow swoops on a worm out on the surface and eats it', () => {
    const w = new World(40, 40, 2);
    fill(w, 0, 30, 40, 10, M.Loam);
    for (let x = 4; x < 40; x += 8) w.set(x, 30, M.Earthworm);
    w.set(20, 22, M.Crow);
    run(w, 1500);
    expect(w.count(M.Earthworm)).toBeLessThan(5);
  });

  it('with nothing to eat, a bird starves within a minute or so and falls as compost', () => {
    for (const bird of [M.Seagull, M.Crow]) {
      const w = new World(30, 30, 3);
      fill(w, 0, 28, 30, 2, M.Stone);
      w.set(15, 10, bird);
      run(w, 3700);
      expect(w.count(bird)).toBe(0);
      expect(w.count(M.Compost)).toBe(1);
    }
  });

  it('no birds come to plain water or bare soil', () => {
    const w = new World(40, 40, 4);
    fill(w, 0, 30, 20, 10, M.Water);
    fill(w, 20, 30, 20, 10, M.Loam);
    run(w, 3000);
    expect(w.created[M.Seagull] + w.created[M.Crow]).toBe(0);
  });
});

describe('after a fire', () => {
  function fill(w: World, x0: number, y0: number, wd: number, ht: number, m: MaterialId): void {
    for (let y = y0; y < y0 + ht; y++) for (let x = x0; x < x0 + wd; x++) w.set(x, y, m);
  }

  it('a burning tree crown drops pine cones, which ride out the fire and open into seeds once it has passed', () => {
    const w = new World(60, 50, 1);
    fill(w, 0, 44, 60, 6, M.Earth);
    fill(w, 29, 26, 2, 18, M.Wood);
    fill(w, 14, 10, 32, 16, M.Leaf);
    for (let x = 14; x < 46; x++) w.ignite(w.idx(x, 25));
    run(w, 600);
    expect(w.created[M.PineCone]).toBeGreaterThan(3);
    run(w, 1800);
    // The cones have opened without their seeds popping in the heat, and the seeds have grown into
    // young pines. (Those can catch from the still-smouldering trunk and drop cones of their own, so
    // cones may still be about.)
    expect(w.created[M.Seed]).toBeGreaterThan(3);
    expect(w.created[M.Needles]).toBeGreaterThan(0);
  });

  it('wood (a plank, a house) burning drops no cones: only a crown does', () => {
    const w = new World(40, 40, 2);
    fill(w, 0, 36, 40, 4, M.Stone);
    fill(w, 5, 26, 30, 10, M.Wood);
    for (let x = 5; x < 35; x++) w.ignite(w.idx(x, 26));
    run(w, 2000);
    expect(w.created[M.PineCone]).toBe(0);
  });

  it('seeds in smoke sprout sooner (smoke-cued germination)', () => {
    const sprouted = (smoky: boolean): number => {
      let n = 0;
      for (let seed = 5; seed < 9; seed++) {
        const w = new World(30, 30, seed);
        fill(w, 0, 26, 30, 4, M.Loam);
        for (let x = 2; x < 30; x += 4) w.set(x, 25, M.Seed);
        for (let f = 0; f < 15; f++) {
          // Keep a haze of smoke beside each seed.
          if (smoky) for (let x = 2; x < 30; x += 4) if (w.get(x + 1, 25) === M.Empty) w.set(x + 1, 25, M.Smoke);
          w.step();
        }
        // Seeds that have started to grow: no longer a dormant seed (one with no height yet).
        for (let x = 2; x < 30; x += 4) if (w.get(x, 25) !== M.Seed || w.life[w.idx(x, 25)] > 0) n++;
      }
      return n;
    };
    expect(sprouted(true)).toBeGreaterThan(sprouted(false));
  });

  it('a seed on ash grows into a tree without water (the ash bed); on dry earth it does not', () => {
    const grows = (ground: MaterialId): number => {
      const w = new World(30, 40, 3);
      fill(w, 0, 34, 30, 6, M.Earth);
      fill(w, 0, 33, 30, 1, ground);
      for (let x = 3; x < 30; x += 6) w.set(x, 32, M.Seed);
      run(w, 1500);
      return w.created[M.Wood];
    };
    expect(grows(M.Ash)).toBeGreaterThan(10);
    expect(grows(M.Earth)).toBe(0);
  });
});

describe('water plants keep their place', () => {
  it('a pond keeps its water and its fish: weeds and algae stay at the surface, in patches', { timeout: 30000 }, () => {
    // A pond dug into loam, its surface level with grassy banks.
    const w = new World(160, 90, 1);
    for (let y = 70; y < 90; y++) for (let x = 0; x < 160; x++) w.set(x, y, M.Loam);
    for (let y = 70; y < 86; y++) for (let x = 30; x < 130; x++) w.set(x, y, M.Water);
    for (let x = 0; x < 30; x++) w.set(x, 70, M.Grass);
    for (let x = 130; x < 160; x++) w.set(x, 70, M.Grass);
    for (let x = 35; x < 125; x += 10) {
      w.set(x, 70, M.Algae);
      w.set(x + 3, 78, M.Fish);
    }
    const water = w.count(M.Water);
    run(w, 7200);
    expect(w.count(M.Water)).toBeGreaterThan(water * 0.9);
    // (The fish count swings a lot with luck: 3 to 26 over a few seeds. The point is they survive.)
    expect(w.count(M.Fish)).toBeGreaterThan(2);
    // Algae drifts in rafts: well short of covering the whole 100-cell surface.
    expect(w.count(M.Algae)).toBeLessThan(70);
  });

  it('kelp grows in slender stalks of mixed heights, not a solid bed', { timeout: 60000 }, () => {
    const w = new World(120, 100, 2);
    for (let y = 30; y < 100; y++) for (let x = 0; x < 120; x++) w.set(x, y, M.SaltWater);
    for (let y = 96; y < 100; y++) for (let x = 0; x < 120; x++) w.set(x, y, M.Sand);
    for (let x = 15; x < 120; x += 18) w.set(x, 95, M.Seaweed);
    run(w, 9000);
    // Six stalks with their fronds: a few hundred cells at most, not the thousands of a solid bed.
    expect(w.count(M.Seaweed)).toBeLessThan(400);
    let tallest = 0;
    for (let x = 0; x < 120; x++) for (let y = 30; y < 96; y++) if (w.get(x, y) === M.Seaweed) { tallest = Math.max(tallest, 95 - y); break; }
    expect(tallest).toBeGreaterThan(15);
  });
});

describe('light powders in the wind', () => {
  const leftInPlace = (m: MaterialId, wind: number, frames: number): number => {
    const w = new World(160, 60, 1);
    for (let x = 0; x < 160; x++) w.set(x, 59, M.Stone);
    for (let y = 47; y < 59; y++) for (let x = 20; x < 32; x++) w.set(x, y, m);
    w.wind = wind;
    run(w, frames);
    let home = 0;
    for (let y = 0; y < 60; y++) for (let x = 18; x < 34; x++) if (w.get(x, y) === m) home++;
    return home;
  };

  it('a strong wind only rolls the surface of a sand heap; most of it stays put', () => {
    expect(leftInPlace(M.Sand, 1, 600)).toBeGreaterThan(144 * 0.5);
    expect(leftInPlace(M.Sand, 0, 600)).toBeGreaterThan(144 * 0.6);
  });

  it('sawdust flies: a gust clears a whole pile in a couple of seconds and carries it far further than sand', () => {
    expect(leftInPlace(M.Sawdust, 1, 120)).toBeLessThan(144 * 0.1);
    const reach = (m: MaterialId): number => {
      const w = new World(300, 60, 1);
      for (let x = 0; x < 300; x++) w.set(x, 59, M.Stone);
      for (let y = 47; y < 59; y++) for (let x = 20; x < 32; x++) w.set(x, y, m);
      w.wind = 1;
      run(w, 120);
      let sx = 0;
      let n = 0;
      for (let i = 0; i < w.size; i++) if (w.mat[i] === m) { sx += i % 300; n++; }
      return sx / n;
    };
    // Measured: sawdust ends up about 265 cells downwind (at the far wall), sand about 55.
    expect(reach(M.Sawdust)).toBeGreaterThan(reach(M.Sand) + 100);
  });
});

describe('tree species', () => {
  // A seed on `ground`, with a sea or a pond walled off to its left if asked, grown for a while.
  const grow = (ground: MaterialId, water: MaterialId | null, life = 0, frames = 3000, height = 80): World => {
    const w = new World(70, height, 3);
    const top = height - 10;
    for (let y = top; y < height; y++) for (let x = 0; x < 70; x++) w.set(x, y, ground);
    if (water) {
      for (let y = top + 1; y < height; y++) for (let x = 0; x < 20; x++) w.set(x, y, water);
      for (let y = top; y < height; y++) w.set(20, y, M.Stone);
    }
    const sx = water ? 23 : 35;
    w.set(sx, top - 1, M.Seed);
    const i = w.idx(sx, top - 1);
    w.life[i] = life;
    if (life >= GIANT_TIP) w.vel[i] = life - GIANT_TIP;
    run(w, frames);
    return w;
  };
  const widthAt = (w: World, y: number): number => {
    let n = 0;
    for (let x = 0; x < w.width; x++) if (w.get(x, y) === M.Wood) n++;
    return n;
  };
  const tallest = (w: World, m: MaterialId): number => {
    for (let y = 0; y < w.height; y++) for (let x = 0; x < w.width; x++) if (w.get(x, y) === m) return w.height - 10 - y;
    return 0;
  };

  it('a seed from a pine cone grows a pine: needles in tiers, no broad leaves, bare at the foot', () => {
    const w = grow(M.Earth, null, PINE_SEED);
    expect(w.count(M.Needles)).toBeGreaterThan(60);
    expect(w.count(M.Leaf)).toBe(0);
    // Bare trunk just above the ground: one column of wood, no needles beside it.
    let trunk = 0;
    for (let x = 30; x <= 40; x++) {
      if (w.get(x, 68) === M.Wood) trunk++;
      expect(w.get(x, 68)).not.toBe(M.Needles);
    }
    expect(trunk).toBe(1);
  });

  it('pine cones open into pine seeds', () => {
    const w = new World(20, 20, 4);
    for (let x = 0; x < 20; x++) w.set(x, 19, M.Stone);
    w.set(10, 18, M.PineCone);
    run(w, 300);
    expect(w.get(10, 18)).toBe(M.Seed);
    expect(w.life[w.idx(10, 18)]).toBe(PINE_SEED);
  });

  it('a seed on a sandy shore by the sea grows a palm: a tall, thin trunk topped with fronds', () => {
    const w = grow(M.Sand, M.SaltWater);
    expect(tallest(w, M.Wood)).toBeGreaterThan(12);
    // Slender: at most two cells thick.
    expect(widthAt(w, 62)).toBeLessThanOrEqual(2);
    expect(w.count(M.Leaf)).toBeGreaterThan(15);
    expect(w.count(M.Needles)).toBe(0);
  });

  it('a seed beside fresh water grows a willow, its leaves hanging in curtains', () => {
    const w = grow(M.Earth, M.Water);
    expect(w.count(M.Leaf)).toBeGreaterThan(40);
    // Curtains: columns of leaves reaching down below the wood.
    let lowestLeaf = 0;
    for (let y = 0; y < 70; y++) for (let x = 25; x < 70; x++) if (w.get(x, y) === M.Leaf) lowestLeaf = Math.max(lowestLeaf, y);
    expect(lowestLeaf).toBeGreaterThan(55);
  });

  it('a tall broadleaf has a trunk two cells thick low down', () => {
    let thick = false;
    for (let seed = 1; seed < 6 && !thick; seed++) {
      const w = new World(70, 80, seed);
      for (let y = 70; y < 80; y++) for (let x = 0; x < 70; x++) w.set(x, y, M.Loam);
      w.set(35, 69, M.Seed);
      run(w, 3000);
      if (tallest(w, M.Wood) > 25 && widthAt(w, 66) >= 2) thick = true;
    }
    expect(thick).toBe(true);
  });

  it('a giant tree grows huge: a trunk three cells thick, far taller than the rest, with boughs', { timeout: 20000 }, () => {
    const w = grow(M.Loam, null, GIANT_TIP + 85, 6000, 130);
    expect(tallest(w, M.Wood)).toBeGreaterThan(70);
    expect(widthAt(w, 115)).toBe(3);
    expect(w.count(M.Leaf)).toBeGreaterThan(300);
  });
});

describe('fixed powders', () => {
  it('creatures and seeds are never pinned: they move by themselves', () => {
    const w = new World(40, 40, 4);
    w.drawFixed = true;
    w.paint(10, 10, 1, M.Earthworm);
    w.paint(30, 10, 1, M.Seed);
    w.paint(20, 30, 0, M.Sand);
    let pins = 0;
    for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Earthworm || w.mat[i] === M.Seed) pins += w.pinned[i];
    expect(pins).toBe(0);
    expect(w.pinned[w.idx(20, 30)]).toBe(1);
    run(w, 200);
    expect(w.get(10, 10)).toBe(M.Empty);
  });

  it('sand drawn fixed stays where it was put; ordinary sand falls', () => {
    const w = new World(40, 40, 1);
    w.drawFixed = true;
    w.paint(10, 10, 3, M.Sand);
    w.drawFixed = false;
    w.paint(30, 10, 3, M.Sand);
    const fixed = w.count(M.Sand);
    run(w, 200);
    let high = 0;
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if (w.get(x, y) === M.Sand) high++;
    expect(high).toBeGreaterThan(20);
    expect(w.get(30, 10)).toBe(M.Empty);
    expect(w.count(M.Sand)).toBe(fixed);
  });

  it('drawn fixed, it goes down solid, not scattered', () => {
    const w = new World(40, 40, 2);
    w.drawFixed = true;
    w.paint(20, 20, 4, M.Sand);
    // A full disc of radius 4: every cell within it.
    let n = 0;
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) if (dx * dx + dy * dy <= 20) n++;
    expect(w.count(M.Sand)).toBe(n);
  });

  it('fixed gunpowder still burns, and a blast knocks fixed grains loose', () => {
    const w = new World(40, 40, 3);
    for (let x = 0; x < 40; x++) w.set(x, 39, M.Stone);
    w.drawFixed = true;
    w.paint(20, 10, 2, M.Gunpowder);
    w.paint(10, 20, 2, M.Sand);
    w.drawFixed = false;
    w.ignite(w.idx(20, 10));
    run(w, 300);
    expect(w.count(M.Gunpowder)).toBe(0);
    w.explode(10, 25, 5);
    run(w, 300);
    // Thrown loose, the sand has fallen to the floor.
    let floor = 0;
    for (let x = 0; x < 40; x++) if (w.get(x, 38) === M.Sand) floor++;
    expect(floor).toBeGreaterThan(0);
  });

  it('open edges leave fixed powders alone', () => {
    const w = new World(30, 30, 4);
    w.openEdges = true;
    w.drawFixed = true;
    for (let x = 0; x < 30; x++) w.paint(x, 29, 0, M.Sand);
    w.drawFixed = false;
    run(w, 100);
    expect(w.count(M.Sand)).toBe(30);
  });
});

describe('tree roots', () => {
  it('a sprouting tree sends roots down into the soil, deeper for a bigger tree', () => {
    const w = new World(40, 60, 1);
    for (let y = 40; y < 60; y++) for (let x = 0; x < 40; x++) w.set(x, y, M.Loam);
    w.set(20, 39, M.Seed);
    run(w, 600);
    expect(w.count(M.Root)).toBeGreaterThan(6);
    let deepest = 0;
    for (let y = 40; y < 60; y++) for (let x = 0; x < 40; x++) if (w.get(x, y) === M.Root) deepest = Math.max(deepest, y - 40);
    expect(deepest).toBeGreaterThan(4);
    // Nothing but soil was turned to root: no roots above ground.
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) expect(w.get(x, y)).not.toBe(M.Root);
  });

  it('roots stop at rock', () => {
    const w = new World(40, 60, 2);
    for (let y = 40; y < 43; y++) for (let x = 0; x < 40; x++) w.set(x, y, M.Loam);
    for (let y = 43; y < 60; y++) for (let x = 0; x < 40; x++) w.set(x, y, M.Stone);
    w.set(20, 39, M.Seed);
    run(w, 600);
    for (let y = 43; y < 60; y++) for (let x = 0; x < 40; x++) expect(w.get(x, y)).toBe(M.Stone);
  });
});

describe('glass and ice can be heard', () => {
  it('glass caught in a blast shatters (a sound event), and melting ice cracks', () => {
    const w = new World(30, 30, 1);
    for (let y = 10; y < 20; y++) for (let x = 10; x < 20; x++) w.set(x, y, M.Glass);
    w.explode(15, 15, 4);
    expect(w.noise.shatters).toBeGreaterThan(0);
    const ice = new World(20, 20, 2);
    for (let x = 0; x < 20; x++) ice.set(x, 19, M.ThinIce);
    run(ice, 300);
    expect(ice.noise.cracks).toBeGreaterThan(0);
    // Stone in a blast makes no such sound.
    const stone = new World(30, 30, 3);
    for (let y = 10; y < 20; y++) for (let x = 10; x < 20; x++) stone.set(x, y, M.Stone);
    stone.explode(15, 15, 4);
    expect(stone.noise.shatters).toBe(0);
  });
});

describe('ash soaks into the soil', () => {
  /** A layer of ash `depth` cells deep on a bed of `soil`. */
  const bed = (soil: MaterialId, depth: number, seed: number): World => {
    const w = new World(60, 30, seed);
    for (let y = 20; y < 30; y++) for (let x = 0; x < 60; x++) w.set(x, y, soil);
    for (let y = 20 - depth; y < 20; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Ash);
    return w;
  };

  it('an ash bed on earth lasts a while, then sinks in over a minute or two, enriching it into loam', { timeout: 30000 }, () => {
    const w = bed(M.Earth, 2, 1);
    run(w, 600);
    // Ten seconds on, most of the ash bed is still there for seeds to grow in.
    expect(w.count(M.Ash)).toBeGreaterThan(120 * 0.6);
    run(w, 6600);
    expect(w.count(M.Ash)).toBeLessThan(120 * 0.15);
    expect(w.count(M.Loam)).toBeGreaterThan(80);
  });

  it('earth or a worm lying on top of an ash heap leaves it be: the heap soaks in only from the bottom', { timeout: 30000 }, () => {
    const w = new World(60, 40, 5);
    for (let y = 30; y < 40; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Earth);
    for (let y = 20; y < 30; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Ash);
    for (let x = 0; x < 60; x++) w.set(x, 19, x % 4 ? M.Earth : M.Earthworm);
    run(w, 2400);
    // The top half of the heap is untouched (the worms only turn the earth layer they crawl in to loam).
    let loamHigh = 0;
    for (let y = 20; y < 25; y++) for (let x = 0; x < 60; x++) if (w.get(x, y) === M.Loam) loamHigh++;
    expect(loamHigh).toBe(0);
    let ashTop = 0;
    for (let y = 20; y < 25; y++) for (let x = 0; x < 60; x++) if (w.get(x, y) === M.Ash) ashTop++;
    expect(ashTop).toBeGreaterThan(300 * 0.95);
  });

  it('ash on bare rock stays heaped', () => {
    const w = bed(M.Stone, 2, 2);
    run(w, 3000);
    expect(w.count(M.Ash)).toBe(120);
  });

  it('earthworms work ash beside them into the soil much faster', () => {
    const count = (worms: boolean): number => {
      const w = bed(M.Earth, 1, 3);
      if (worms) for (let x = 2; x < 60; x += 4) w.set(x, 21, M.Earthworm);
      run(w, 1200);
      return w.count(M.Ash);
    };
    expect(count(true)).toBeLessThan(count(false) - 8);
  });
});

describe('ice frozen out of the sky', () => {
  it('steam freezing at the top falls as ice crystals that melt where they land, instead of hanging in the sky', { timeout: 30000 }, () => {
    const w = new World(40, 60, 1);
    for (let x = 0; x < 40; x++) w.set(x, 59, M.Stone);
    for (let y = 0; y < 3; y++) for (let x = 0; x < 40; x++) w.set(x, y, M.Steam);
    let made = 0;
    for (let f = 0; f < 1500; f++) {
      w.step();
      made = w.created[M.Ice];
    }
    expect(made).toBeGreaterThan(0);
    // None hangs in the sky, and none is left as ice on the warm floor.
    expect(w.count(M.Ice) + w.count(M.Icicle)).toBe(0);
  });

  it('a crystal landing on frozen ground stays as ice; on warm ground it melts', () => {
    const drop = (floor: MaterialId): World => {
      const w = new World(20, 20, 4);
      for (let x = 0; x < 20; x++) w.set(x, 19, floor);
      w.set(10, 2, M.Ice);
      w.life[w.idx(10, 2)] = FALLING_ICE;
      run(w, 200);
      return w;
    };
    const cold = drop(M.Ice);
    expect(cold.get(10, 18)).toBe(M.Ice);
    expect(cold.count(M.Ice)).toBe(21);
    const warm = drop(M.Stone);
    expect(warm.count(M.Ice)).toBe(0);
    expect(warm.count(M.Water)).toBe(1);
  });

  it('a steady plume of steam grows no icicles at the top of the sky', { timeout: 60000 }, () => {
    const w = new World(60, 80, 2);
    for (let x = 0; x < 60; x++) w.set(x, 79, M.Stone);
    for (let f = 0; f < 4000; f++) {
      for (let x = 25; x < 35; x++) if (w.get(x, 70) === M.Empty) w.set(x, 70, M.Steam);
      w.step();
    }
    let high = 0;
    for (let y = 0; y < 20; y++) for (let x = 0; x < 60; x++) if (w.get(x, y) === M.Ice || w.get(x, y) === M.Icicle) high++;
    expect(high).toBe(0);
  });

  it('ice you draw in mid-air stays put', () => {
    const w = new World(20, 20, 3);
    w.paint(10, 5, 1, M.Ice);
    const n = w.count(M.Ice);
    run(w, 100);
    expect(w.get(10, 5)).toBe(M.Ice);
    expect(w.count(M.Ice)).toBe(n);
  });
});


describe('anomalies', () => {
  function fill(w: World, x0: number, y0: number, wd: number, ht: number, m: MaterialId): void {
    for (let y = y0; y < y0 + ht; y++) for (let x = x0; x < x0 + wd; x++) w.set(x, y, m);
  }

  it('a cold sun freezes the water and puts out the fire around it, and glows brighter as it drinks heat', () => {
    const w = new World(30, 30, 1);
    fill(w, 0, 25, 30, 5, M.Stone);
    fill(w, 5, 20, 20, 5, M.Water);
    w.set(15, 19, M.ColdSun);
    const sun = w.idx(15, 19);
    fill(w, 12, 16, 3, 2, M.Wood);
    w.ignite(w.idx(13, 16));
    run(w, 300);
    expect(w.count(M.ThinIce)).toBeGreaterThan(10);
    let burning = 0;
    for (let i = 0; i < w.size; i++) if (w.burn[i] > 0) burning++;
    expect(burning).toBe(0);
    expect(w.count(M.Wood)).toBeGreaterThan(0);
    expect(w.shade[sun]).toBeGreaterThan(0);
  });

  it('a lift field throws sand and water up out of it, to rain down outside', () => {
    const w = new World(40, 60, 2);
    fill(w, 0, 58, 40, 2, M.Stone);
    fill(w, 14, 50, 12, 8, M.Sand);
    w.set(20, 57, M.LiftField);
    let highest = 60;
    for (let f = 0; f < 200; f++) {
      w.step();
      for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Sand) highest = Math.min(highest, (i / 40) | 0);
    }
    expect(highest).toBeLessThan(40);
    // Ordinary sand nearby, out of reach, stays piled.
    const v = new World(40, 60, 2);
    fill(v, 0, 58, 40, 2, M.Stone);
    fill(v, 14, 50, 12, 8, M.Sand);
    let top = 60;
    for (let f = 0; f < 200; f++) {
      v.step();
      for (let i = 0; i < v.size; i++) if (v.mat[i] === M.Sand) top = Math.min(top, (i / 40) | 0);
    }
    expect(top).toBeGreaterThanOrEqual(50);
  });

  it('a gravity knot crushes coal held against it into diamond', () => {
    const w = new World(40, 40, 3);
    w.set(20, 15, M.GravityKnot);
    w.set(19, 15, M.Coal);
    w.set(21, 15, M.Coal);
    w.set(20, 14, M.Coal);
    run(w, 600);
    expect(w.created[M.Diamond]).toBeGreaterThan(0);
  });

  it('a gravity knot pulls sand in mid-air towards it, where it would otherwise fall', () => {
    const near = (knot: boolean): number => {
      const w = new World(40, 40, 3);
      if (knot) w.set(20, 15, M.GravityKnot);
      fill(w, 24, 12, 3, 3, M.Sand);
      run(w, 300);
      let n = 0;
      for (let y = 8; y < 23; y++) for (let x = 13; x < 28; x++) if (w.get(x, y) === M.Sand || w.get(x, y) === M.Stone) n++;
      return n;
    };
    expect(near(true)).toBeGreaterThan(5);
    expect(near(false)).toBe(0);
  });

  it('a stasis pocket slows a fire burning beside it', () => {
    const burnTime = (pocket: boolean): number => {
      const w = new World(30, 30, 4);
      fill(w, 0, 25, 30, 5, M.Stone);
      fill(w, 12, 20, 6, 5, M.Wood);
      if (pocket) w.set(15, 19, M.StasisPocket);
      w.ignite(w.idx(14, 20));
      let f = 0;
      for (; f < 6000 && w.count(M.Wood) > 0; f++) w.step();
      return f;
    };
    expect(burnTime(true)).toBeGreaterThan(burnTime(false) * 2);
  });

  it('an arc node throws arcs that light the wood and spark the copper around it', () => {
    const w = new World(30, 30, 5);
    fill(w, 0, 25, 30, 5, M.Stone);
    w.set(15, 15, M.ArcNode);
    fill(w, 9, 14, 2, 3, M.Wood);
    fill(w, 20, 14, 2, 3, M.Copper);
    let sparked = 0;
    let lit = 0;
    for (let f = 0; f < 1500; f++) {
      w.step();
      for (let i = 0; i < w.size; i++) {
        if (w.mat[i] === M.Copper && w.charge[i] !== 0) sparked++;
        if (w.mat[i] === M.Wood && w.burn[i] > 0) lit++;
      }
    }
    expect(w.created[M.Lightning]).toBeGreaterThan(5);
    expect(sparked).toBeGreaterThan(0);
    expect(lit).toBeGreaterThan(0);
  });

  it('a phase fault melts ice and boils water without heat, and they change back a little way off', () => {
    const w = new World(40, 40, 7);
    fill(w, 0, 36, 40, 4, M.Stone);
    fill(w, 14, 30, 12, 6, M.Ice);
    w.set(20, 29, M.PhaseFault);
    run(w, 400);
    expect(w.created[M.Water]).toBeGreaterThan(0);
    expect(w.created[M.Steam]).toBeGreaterThan(0);
    // Nothing near it was hot to begin with: it took no fire to do it.
    expect(w.created[M.Fire]).toBe(0);
  });

  it('linked gates: sand poured into one comes out of another', () => {
    const w = new World(60, 40, 8);
    fill(w, 0, 38, 60, 2, M.Stone);
    w.set(10, 20, M.LinkedGate);
    w.set(50, 10, M.LinkedGate);
    for (let f = 0; f < 300; f++) {
      if (w.get(10, 10) === M.Empty) w.set(10, 10, M.Sand);
      w.step();
    }
    // Sand turns up on the far side, under the other gate.
    let far = 0;
    for (let y = 0; y < 40; y++) for (let x = 40; x < 60; x++) if (w.get(x, y) === M.Sand) far++;
    expect(far).toBeGreaterThan(20);
  });

  it('a lone gate goes nowhere', () => {
    const w = new World(40, 40, 9);
    fill(w, 0, 38, 40, 2, M.Stone);
    w.set(20, 20, M.LinkedGate);
    w.set(20, 15, M.Sand);
    run(w, 100);
    // It lands on the gate and slides off beside it, as off any pillar: it isn't sent anywhere.
    expect(w.count(M.Sand)).toBe(1);
    let x = -1;
    for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Sand) x = i % 40;
    expect(Math.abs(x - 20)).toBeLessThanOrEqual(2);
  });

  it('a transmuter turns iron to copper to gold and coal towards diamond, then burns out into slag', () => {
    const w = new World(20, 20, 10);
    fill(w, 0, 15, 20, 5, M.Stone);
    w.set(10, 10, M.Transmuter);
    w.set(9, 10, M.Iron);
    w.set(11, 10, M.Graphite);
    w.set(10, 9, M.Stone);
    w.set(10, 11, M.Iron);
    run(w, 4000);
    expect(w.created[M.Copper]).toBeGreaterThan(0);
    expect(w.created[M.Gold] + w.created[M.Diamond]).toBeGreaterThan(0);
    expect(w.count(M.Transmuter)).toBe(0);
    expect(w.created[M.Slag]).toBeGreaterThan(0);
  });

  it('a transmuter at the edge of the grid leaves the far edge alone', () => {
    const w = new World(20, 20, 11);
    fill(w, 0, 0, 20, 20, M.Stone);
    w.set(0, 10, M.Transmuter);
    run(w, 1500);
    // Off the grid reads as stone; transmuting it once wrapped round to the far edge of the row above.
    for (let y = 0; y < 20; y++) expect(w.get(19, y)).toBe(M.Stone);
  });

  it('anomalies shrug off blasts', () => {
    const w = new World(30, 30, 6);
    for (const [k, m] of [M.ColdSun, M.LiftField, M.GravityKnot, M.StasisPocket, M.ArcNode].entries()) w.set(10 + k * 2, 15, m);
    w.explode(14, 15, 8);
    expect(w.count(M.ColdSun) + w.count(M.LiftField) + w.count(M.GravityKnot) + w.count(M.StasisPocket) + w.count(M.ArcNode)).toBe(5);
  });
});

describe('impacts', () => {
  function fill(w: World, x0: number, y0: number, wd: number, ht: number, m: MaterialId): void {
    for (let y = y0; y < y0 + ht; y++) for (let x = x0; x < x0 + wd; x++) w.set(x, y, m);
  }

  it('sand dropped from a height smashes a glass floor; dropped from just above, it rests on it', () => {
    const drop = (height: number): number => {
      const w = new World(40, 80, 1);
      fill(w, 0, 78, 40, 2, M.Stone);
      fill(w, 0, 70, 40, 1, M.Glass);
      fill(w, 15, 70 - height, 10, 2, M.Sand);
      run(w, 200);
      return 40 - w.count(M.Glass);
    };
    expect(drop(60)).toBeGreaterThan(3);
    expect(drop(3)).toBe(0);
  });

  it('rain does not break glass; hail falling from high up does', () => {
    const fall = (m: MaterialId): number => {
      const w = new World(40, 80, 2);
      fill(w, 0, 78, 40, 2, M.Stone);
      fill(w, 0, 70, 40, 1, M.Glass);
      for (let x = 2; x < 38; x += 3) w.set(x, 2, m);
      run(w, 200);
      return 40 - w.count(M.Glass);
    };
    expect(fall(M.Water)).toBe(0);
    expect(fall(M.Hail)).toBeGreaterThan(0);
  });

  it('a pebble dropped onto thin ice breaks through it', () => {
    const w = new World(20, 40, 3);
    fill(w, 0, 30, 20, 10, M.Water);
    fill(w, 0, 29, 20, 1, M.ThinIce);
    w.set(10, 5, M.Gravel);
    run(w, 100);
    expect(w.get(10, 29)).not.toBe(M.ThinIce);
  });

  it('fruit dropped from high up bursts into pulp; dropped a little way, it lands whole', () => {
    const drop = (height: number): World => {
      const w = new World(20, 80, 4);
      fill(w, 0, 78, 20, 2, M.Stone);
      w.set(10, 77 - height, M.Fruit);
      run(w, 150);
      return w;
    };
    expect(drop(60).created[M.Pulp]).toBeGreaterThan(0);
    const low = drop(4);
    expect(low.count(M.Fruit)).toBe(1);
  });

  it('a grain hitting water fast splashes it up; one dropped in gently does not', () => {
    const highest = (height: number): number => {
      const w = new World(40, 80, 5);
      fill(w, 0, 60, 40, 20, M.Water);
      fill(w, 18, 59 - height, 4, 2, M.Sand);
      let top = 80;
      for (let f = 0; f < 120; f++) {
        w.step();
        for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Water) top = Math.min(top, (i / 40) | 0);
      }
      return top;
    };
    // Measured: droplets thrown about 12 rows above the surface, against 2 (the sand's own volume).
    expect(highest(50)).toBeLessThan(highest(1) - 6);
  });
});

describe('structural collapse', () => {
  function fill(w: World, x0: number, y0: number, wd: number, ht: number, m: MaterialId): void {
    for (let y = y0; y < y0 + ht; y++) for (let x = x0; x < x0 + wd; x++) w.set(x, y, m);
  }
  const stoneIn = (w: World, x0: number, x1: number, y: number): number => {
    let n = 0;
    for (let x = x0; x < x1; x++) if (w.get(x, y) === M.Stone) n++;
    return n;
  };

  it('off (the default), a floating stone shelf stays where it is drawn', () => {
    const w = new World(40, 40, 1);
    fill(w, 10, 10, 20, 2, M.Stone);
    run(w, 100);
    expect(w.count(M.Stone)).toBe(40);
  });

  it('on, a floating stone shelf crumbles into gravel and falls', () => {
    const w = new World(40, 40, 1);
    w.collapse = true;
    fill(w, 10, 10, 20, 2, M.Stone);
    run(w, 100);
    expect(w.count(M.Stone)).toBe(0);
    expect(w.count(M.Gravel)).toBe(40);
  });

  it('a column stands at any height, and a beam reaches 10 cells out from it before giving way', () => {
    const w = new World(60, 50, 2);
    w.collapse = true;
    fill(w, 29, 10, 2, 40, M.Stone); // a column 40 high, standing on the floor
    fill(w, 5, 10, 50, 1, M.Stone); // a beam across its top
    run(w, 200);
    expect(stoneIn(w, 29, 31, 30)).toBe(2);
    // About ten cells either side of the column survive; the ends fell.
    const beam = stoneIn(w, 0, 60, 10);
    expect(beam).toBeGreaterThanOrEqual(20);
    expect(beam).toBeLessThanOrEqual(24);
    expect(w.count(M.Gravel)).toBeGreaterThan(20);
  });

  it('a slab on two pillars holds; knock one pillar out and the far end comes down', () => {
    const w = new World(60, 40, 3);
    w.collapse = true;
    fill(w, 15, 20, 2, 20, M.Stone);
    fill(w, 33, 20, 2, 20, M.Stone);
    fill(w, 15, 19, 20, 1, M.Stone);
    run(w, 100);
    expect(stoneIn(w, 15, 35, 19)).toBe(20);
    fill(w, 33, 20, 2, 20, M.Empty);
    run(w, 100);
    expect(stoneIn(w, 15, 35, 19)).toBeLessThan(15);
  });

  it('metal never collapses: an iron girder bridges any gap', () => {
    const w = new World(60, 40, 4);
    w.collapse = true;
    fill(w, 5, 20, 50, 1, M.Iron);
    run(w, 100);
    expect(w.count(M.Iron)).toBe(50);
  });

  it('a glass floor over a gap holds a little sand, but a deep pile crushes it', () => {
    const floor = (depth: number): number => {
      const w = new World(30, 60, 6);
      w.collapse = true;
      fill(w, 10, 40, 2, 20, M.Stone);
      fill(w, 16, 40, 2, 20, M.Stone);
      fill(w, 10, 39, 8, 1, M.Glass);
      fill(w, 12, 39 - depth, 4, depth, M.Sand);
      run(w, 120);
      return w.count(M.Glass);
    };
    expect(floor(4)).toBe(8); // 4 rows of sand: 80, under glass's 250
    expect(floor(20)).toBeLessThan(8); // 20 rows: 400
  });

  it('the same pile on a stone floor, or on glass resting on the ground, is fine', () => {
    const w = new World(30, 60, 7);
    w.collapse = true;
    fill(w, 10, 40, 2, 20, M.Stone);
    fill(w, 16, 40, 2, 20, M.Stone);
    fill(w, 10, 39, 8, 1, M.Stone);
    fill(w, 12, 19, 4, 20, M.Sand);
    fill(w, 20, 59, 8, 1, M.Glass);
    fill(w, 22, 39, 4, 20, M.Sand);
    run(w, 120);
    expect(w.count(M.Stone)).toBe(88);
    expect(w.count(M.Glass)).toBe(8);
  });

  it('weight only counts with collapse on', () => {
    const w = new World(30, 60, 6);
    fill(w, 10, 40, 2, 20, M.Stone);
    fill(w, 16, 40, 2, 20, M.Stone);
    fill(w, 10, 39, 8, 1, M.Glass);
    fill(w, 12, 19, 4, 20, M.Sand);
    run(w, 120);
    expect(w.count(M.Glass)).toBe(8);
  });

  it('a pinned sand bridge holds itself up, but gives way under a heap', () => {
    const bridge = (heap: number): number => {
      const w = new World(30, 40, 8);
      w.collapse = true;
      fill(w, 10, 20, 2, 20, M.Stone);
      fill(w, 15, 20, 2, 20, M.Stone);
      w.drawFixed = true;
      for (let x = 12; x < 15; x++) w.paint(x, 20, 0, M.Sand);
      w.drawFixed = false;
      if (heap > 0) fill(w, 12, 20 - heap, 3, heap, M.Gravel);
      run(w, 120);
      let pinned = 0;
      for (let i = 0; i < w.size; i++) pinned += w.pinned[i];
      return pinned;
    };
    expect(bridge(0)).toBe(3);
    expect(bridge(6)).toBe(0); // 6 rows of gravel: 144, over a pinned powder's 60
  });

  it('a pinned sand ledge sticks out only a couple of cells from a wall before the rest falls', () => {
    const w = new World(40, 40, 5);
    w.collapse = true;
    fill(w, 5, 10, 3, 30, M.Stone);
    w.drawFixed = true;
    for (let x = 8; x < 20; x++) w.paint(x, 15, 0, M.Sand);
    w.drawFixed = false;
    run(w, 150);
    let ledge = 0;
    for (let x = 8; x < 20; x++) if (w.get(x, 15) === M.Sand) ledge++;
    expect(ledge).toBeGreaterThan(0);
    expect(ledge).toBeLessThanOrEqual(2);
    expect(w.count(M.Sand)).toBe(12);
  });
});

describe('liquid levels', () => {
  function fill(w: World, x0: number, y0: number, wd: number, ht: number, m: MaterialId): void {
    for (let y = y0; y < y0 + ht; y++) for (let x = x0; x < x0 + wd; x++) w.set(x, y, m);
  }
  /** The top row of water in columns x0..x1. */
  const level = (w: World, x0: number, x1: number): number => {
    for (let y = 0; y < w.height; y++) for (let x = x0; x < x1; x++) if (w.get(x, y) === M.Water) return y;
    return w.height;
  };

  it('water finds its level through a U-bend', { timeout: 30000 }, () => {
    // A U of stone: two arms 4 wide joined by a channel along the bottom.
    const w = new World(40, 50, 1);
    fill(w, 0, 0, 40, 50, M.Stone);
    fill(w, 8, 10, 4, 36, M.Empty);
    fill(w, 28, 10, 4, 36, M.Empty);
    fill(w, 8, 42, 24, 4, M.Empty);
    // Water in the left arm and the channel only.
    fill(w, 8, 15, 4, 31, M.Water);
    fill(w, 12, 42, 20, 4, M.Water);
    expect(level(w, 28, 32)).toBe(42);
    run(w, 1500);
    expect(Math.abs(level(w, 8, 12) - level(w, 28, 32))).toBeLessThanOrEqual(LEVEL_TOLERANCE);
    expect(level(w, 28, 32)).toBeLessThan(35);
  });

  it('a still tank of water stays still, and a waterfall still falls', () => {
    const w = new World(40, 50, 2);
    fill(w, 0, 45, 40, 5, M.Stone);
    fill(w, 0, 35, 40, 10, M.Water);
    const before = Array.from(w.mat);
    run(w, 200);
    let moved = 0;
    for (let i = 0; i < w.size; i++) if (w.mat[i] !== before[i]) moved++;
    expect(moved).toBeLessThan(20);
    // A stream pouring in from above lands rather than vanishing into the pond.
    for (let f = 0; f < 60; f++) {
      if (w.get(20, 2) === M.Empty) w.set(20, 2, M.Water);
      w.step();
    }
    let falling = 0;
    for (let y = 5; y < 30; y++) if (w.get(20, y) === M.Water || w.get(19, y) === M.Water || w.get(21, y) === M.Water) falling++;
    expect(falling).toBeGreaterThanOrEqual(8); // the same as with levelling off
  });
});
const LEVEL_TOLERANCE = 3;

describe('eldritch materials', () => {
  function fill(w: World, x0: number, y0: number, wd: number, ht: number, m: MaterialId): void {
    for (let y = y0; y < y0 + ht; y++) for (let x = x0; x < x0 + wd; x++) w.set(x, y, m);
  }

  it('umbral ooze boils away in sunlight but pools in shadow', () => {
    const left = (sun: boolean, roof: boolean): number => {
      const w = new World(30, 30, 1);
      fill(w, 0, 27, 30, 3, M.Stone);
      fill(w, 0, 24, 30, 3, M.UmbralOoze);
      if (roof) fill(w, 0, 10, 30, 1, M.Stone);
      w.sun = sun ? 1 : 0;
      run(w, 600);
      return w.count(M.UmbralOoze);
    };
    expect(left(true, false)).toBeLessThan(90 * 0.5);
    expect(left(true, true)).toBe(90);
    expect(left(false, false)).toBe(90);
  });

  it('fire inside hush gutters out', () => {
    const burning = (hushed: boolean): number => {
      const w = new World(30, 30, 2);
      fill(w, 0, 27, 30, 3, M.Stone);
      fill(w, 10, 20, 10, 7, M.Wood);
      if (hushed) fill(w, 8, 12, 14, 8, M.Hush);
      w.ignite(w.idx(15, 20));
      run(w, 200);
      return w.count(M.Wood);
    };
    // With hush around it, the fire goes out and most of the wood is left.
    expect(burning(true)).toBeGreaterThan(burning(false) + 20);
  });

  it('creeping bloom spreads over wood in the dark, and withers in the sun', () => {
    const grow = (sun: boolean): World => {
      const w = new World(30, 30, 3);
      fill(w, 0, 20, 30, 10, M.Wood);
      w.set(15, 19, M.CreepingBloom);
      w.sun = sun ? 1 : 0;
      run(w, 1500);
      return w;
    };
    expect(grow(false).count(M.CreepingBloom)).toBeGreaterThan(10);
    expect(grow(true).count(M.CreepingBloom)).toBe(0);
  });

  it('mimic dust never quite settles', () => {
    const w = new World(30, 30, 4);
    fill(w, 0, 27, 30, 3, M.Stone);
    fill(w, 10, 22, 10, 5, M.MimicDust);
    run(w, 200);
    const before = Array.from(w.mat);
    run(w, 200);
    let moved = 0;
    for (let i = 0; i < w.size; i++) if (w.mat[i] !== before[i]) moved++;
    expect(moved).toBeGreaterThan(5);
  });

  it('wrong water falls towards the nearest wall, and climbs it', () => {
    const w = new World(40, 40, 5);
    fill(w, 0, 0, 2, 40, M.Stone); // a wall on the left
    fill(w, 0, 38, 40, 2, M.Stone);
    fill(w, 8, 30, 4, 4, M.WrongWater);
    run(w, 400);
    let atWall = 0;
    let highest = 40;
    for (let i = 0; i < w.size; i++) {
      if (w.mat[i] !== M.WrongWater) continue;
      if (i % 40 <= 3) atWall++;
      highest = Math.min(highest, (i / 40) | 0);
    }
    expect(atWall).toBeGreaterThan(8);
    expect(highest).toBeLessThan(25);
  });

  it('wrong water in open air heads for the nearer edge of the grid together, not scattering', () => {
    const w = new World(100, 40, 8);
    fill(w, 30, 20, 4, 4, M.WrongWater);
    run(w, 200);
    let left = 0;
    for (let i = 0; i < w.size; i++) if (w.mat[i] === M.WrongWater && i % 100 < 3) left++;
    expect(left).toBe(16);
  });

  it('watching stone spreads into rock only while nothing watches it', () => {
    const spread = (watched: boolean): number => {
      const w = new World(30, 30, 6);
      fill(w, 0, 10, 30, 20, M.Stone);
      w.set(15, 20, M.WatchingStone);
      if (watched) {
        w.watchX = 15;
        w.watchY = 20;
      }
      run(w, 2000);
      return w.count(M.WatchingStone);
    };
    expect(spread(false)).toBeGreaterThan(3);
    expect(spread(true)).toBe(1);
  });

  it('a worldtree grows like a giant redwood: a colossal trunk to the top, bare below, a crown of foliage, roots to the bottom', { timeout: 60000 }, () => {
    const w = new World(100, 120, 9);
    fill(w, 0, 100, 100, 20, M.Stone);
    fill(w, 0, 96, 100, 4, M.Earth);
    w.set(50, 90, M.Worldtree);
    run(w, 3000);
    const isWood = (m: number): boolean => m === M.Worldwood || m === M.WorldTip || m === M.WorldBough || m === M.WorldRoot;
    let top = 120;
    for (let i = 0; i < w.size; i++) if (isWood(w.mat[i])) top = Math.min(top, (i / 100) | 0);
    expect(top).toBeLessThan(5);
    // A thick trunk: at least 11 cells across a little above its foot.
    let across = 0;
    for (let x = 0; x < 100; x++) if (isWood(w.get(x, 88))) across++;
    expect(across).toBeGreaterThanOrEqual(11);
    // Bare below: no branches in the lower half, just trunk (ordinary pines may grow round its foot
    // from the cones its foliage drops; they're wood and needles, not worldwood).
    let branchLow = 0;
    for (let y = 60; y < 96; y++) for (let x = 0; x < 100; x++) if (isWood(w.get(x, y)) && Math.abs(x - 50) > 13) branchLow++;
    expect(branchLow).toBe(0);
    expect(w.count(M.Needles)).toBeGreaterThan(40);
    // Roots through the earth and the rock to the bottom row.
    let bottom = 0;
    for (let x = 0; x < 100; x++) if (isWood(w.get(x, 119))) bottom++;
    expect(bottom).toBeGreaterThan(0);
    // Fire takes the foliage, never the wood.
    let wood = 0;
    for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Worldwood) wood++;
    for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Needles && w.rng.chance(0.3)) w.ignite(i);
    run(w, 300);
    let after = 0;
    for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Worldwood) after++;
    expect(after).toBe(wood);
  });

  it('a worldtree seed dropped on a tree\'s crown falls through the leaves and grows up through them', { timeout: 60000 }, () => {
    const w = new World(60, 100, 12);
    fill(w, 0, 90, 60, 10, M.Earth);
    fill(w, 30, 75, 1, 15, M.Wood);
    fill(w, 24, 66, 13, 9, M.Leaf);
    w.set(30, 60, M.Worldtree);
    run(w, 2500);
    let top = 100;
    for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Worldwood || w.mat[i] === M.WorldTip) top = Math.min(top, (i / 60) | 0);
    expect(top).toBeLessThan(10);
  });

  it('a worldtree seed landing on a tuft above the ground leaves no gap under the trunk', { timeout: 30000 }, () => {
    const w = new World(80, 100, 13);
    fill(w, 0, 90, 80, 10, M.Earth);
    w.set(40, 89, M.Stone); // a one-cell tuft standing on the ground
    w.set(40, 70, M.Worldtree);
    run(w, 400);
    // Wherever the trunk's foot is, there's no air between it and the ground.
    let gaps = 0;
    for (let x = 30; x <= 50; x++) {
      let y = 0;
      while (y < 90 && w.get(x, y) !== M.Worldwood) y++;
      if (y >= 90) continue;
      while (y < 90 && w.get(x, y) === M.Worldwood) y++;
      if (y < 90 && w.get(x, y) === M.Empty) gaps++;
    }
    expect(gaps).toBe(0);
  });

  it('tolling glass rings before a lit fuse goes off, and stays quiet otherwise', () => {
    const w = new World(40, 40, 10);
    fill(w, 0, 38, 40, 2, M.Stone);
    w.set(20, 30, M.TollingGlass);
    fill(w, 24, 34, 3, 4, M.Dynamite);
    run(w, 200);
    expect(w.noise.tolls).toBe(0);
    w.ignite(w.idx(25, 34));
    let tolledBeforeBlast = false;
    for (let f = 0; f < 400 && w.noise.blasts === 0; f++) {
      w.step();
      if (w.noise.tolls > 0 && w.noise.blasts === 0) tolledBeforeBlast = true;
    }
    expect(tolledBeforeBlast).toBe(true);
  });

  it('watching stone can\'t cross water', () => {
    const w = new World(30, 30, 7);
    fill(w, 0, 10, 30, 20, M.Stone);
    fill(w, 14, 10, 2, 20, M.Water);
    w.set(5, 20, M.WatchingStone);
    run(w, 6000);
    let across = 0;
    for (let y = 0; y < 30; y++) for (let x = 16; x < 30; x++) if (w.get(x, y) === M.WatchingStone) across++;
    expect(across).toBe(0);
  });
});

describe('night and storm', () => {
  function fill(w: World, x0: number, y0: number, wd: number, ht: number, m: MaterialId): void {
    for (let y = y0; y < y0 + ht; y++) for (let x = x0; x < x0 + wd; x++) w.set(x, y, m);
  }

  it('fog on cold ground leaves dew; on warm ground it does not', () => {
    const dew = (groundTemp: number): number => {
      const w = new World(30, 20, 1);
      fill(w, 0, 15, 30, 5, M.Stone);
      for (let i = 15 * 30; i < w.size; i++) w.temp[i] = groundTemp;
      fill(w, 0, 13, 30, 2, M.Fog);
      for (let f = 0; f < 100; f++) {
        for (let i = 15 * 30; i < w.size; i++) w.temp[i] = groundTemp;
        w.step();
      }
      return w.created[M.Water];
    };
    expect(dew(3)).toBeGreaterThan(5);
    expect(dew(20)).toBe(0);
  });

  it('st elmo\'s fire flickers off a lightning rod while a storm charges', () => {
    const w = new World(40, 60, 2);
    fill(w, 0, 58, 40, 2, M.Stone);
    fill(w, 20, 35, 1, 23, M.Copper);
    fill(w, 5, 5, 30, 8, M.StormCloud);
    for (let i = 0; i < w.size; i++) if (w.mat[i] === M.StormCloud) w.vel[i] = 0;
    w.vel[w.idx(20, 12)] = 60;
    for (let f = 0; f < 50; f++) w.step();
    expect(w.created[M.Corona]).toBeGreaterThan(0);
    // Every flicker is right over the rod's tip (rows 33-34, columns 19-21).
    let elsewhere = 0;
    for (let i = 0; i < w.size; i++) {
      if (w.mat[i] !== M.Corona) continue;
      const x = i % 40;
      const y = (i - x) / 40;
      if (y < 32 || y > 34 || x < 19 || x > 21) elsewhere++;
    }
    expect(elsewhere).toBe(0);
  });

  it('hail falling on a crown knocks leaves off as litter', () => {
    const w = new World(40, 80, 3);
    fill(w, 0, 78, 40, 2, M.Stone);
    fill(w, 10, 60, 20, 6, M.Leaf);
    for (let x = 11; x < 29; x += 2) w.set(x, 2, M.Hail);
    run(w, 120);
    expect(w.created[M.Compost]).toBeGreaterThan(3);
  });

  it('glow worms spread along a damp cave ceiling, and die when it dries out', () => {
    const cave = (water: boolean): number => {
      const w = new World(40, 30, 4);
      fill(w, 0, 0, 40, 8, M.Stone);
      fill(w, 0, 16, 40, 14, M.Stone);
      if (water) fill(w, 0, 13, 40, 3, M.Water);
      w.set(20, 8, M.GlowWorm);
      run(w, 4000);
      return w.count(M.GlowWorm);
    };
    expect(cave(true)).toBeGreaterThan(2);
    expect(cave(false)).toBe(0);
  });

  it('ball lightning drifts, sparks the metal it touches, and goes with a pop', () => {
    const w = new World(30, 30, 5);
    fill(w, 0, 28, 30, 2, M.Copper);
    w.set(15, 20, M.BallLightning);
    let sparked = 0;
    for (let f = 0; f < 600; f++) {
      w.step();
      for (let i = 28 * 30; i < w.size; i++) if (w.charge[i] !== 0) sparked++;
    }
    expect(w.count(M.BallLightning)).toBe(0);
    expect(sparked).toBeGreaterThan(0);
    expect(w.noise.bursts).toBeGreaterThan(0);
  });

  it('ball lightning touching water is gone at once', () => {
    const w = new World(20, 20, 6);
    fill(w, 0, 15, 20, 5, M.Water);
    w.set(10, 14, M.BallLightning);
    run(w, 3);
    expect(w.count(M.BallLightning)).toBe(0);
  });
});

describe('night creatures and snow', () => {
  function fill(w: World, x0: number, y0: number, wd: number, ht: number, m: MaterialId): void {
    for (let y = y0; y < y0 + ht; y++) for (let x = x0; x < x0 + wd; x++) w.set(x, y, m);
  }

  it('worms out on the surface draw crows by day and owls by night', { timeout: 30000 }, () => {
    const draws = (sun: number): World => {
      const w = new World(40, 60, 1);
      w.sun = sun;
      fill(w, 0, 50, 40, 10, M.Loam);
      for (let x = 2; x < 40; x += 4) w.set(x, 49, M.Earthworm);
      run(w, 8000);
      return w;
    };
    const night = draws(-1);
    expect(night.created[M.Owl]).toBeGreaterThan(0);
    expect(night.created[M.Crow]).toBe(0);
    const day = draws(1);
    expect(day.created[M.Crow]).toBeGreaterThan(0);
    expect(day.created[M.Owl]).toBe(0);
  });

  it('an owl hunts worms at night, and sits tight by day', () => {
    const hunt = (sun: number): number => {
      const w = new World(40, 40, 2);
      w.sun = sun;
      fill(w, 0, 30, 40, 10, M.Loam);
      w.set(20, 29, M.Earthworm);
      w.set(14, 28, M.Owl);
      run(w, 300);
      return w.count(M.Earthworm);
    };
    expect(hunt(-1)).toBe(0);
    expect(hunt(1)).toBe(1);
  });

  it('a bat snaps up fireflies at night, and roosts under a ceiling by day', () => {
    const w = new World(40, 40, 3);
    w.sun = -1;
    fill(w, 0, 0, 40, 4, M.Stone);
    fill(w, 0, 36, 40, 4, M.Grass);
    for (let x = 10; x < 30; x += 4) w.set(x, 20, M.Firefly);
    w.set(20, 15, M.Bat);
    run(w, 600);
    expect(w.count(M.Firefly)).toBeLessThan(5);
    // Daybreak: it flits up and hangs under the ceiling.
    w.sun = 1;
    run(w, 600);
    let roosting = 0;
    for (let x = 0; x < 40; x++) if (w.get(x, 4) === M.Bat) roosting++;
    expect(roosting).toBeGreaterThan(0);
  });

  it('snow deep under a drift packs into ice; a light covering does not', { timeout: 30000 }, () => {
    const drift = (depth: number): number => {
      const w = new World(20, 40, 4);
      fill(w, 0, 38, 20, 2, M.Stone);
      fill(w, 0, 38 - depth, 20, depth, M.Snow);
      run(w, 3000);
      return w.created[M.Ice];
    };
    expect(drift(14)).toBeGreaterThan(0);
    expect(drift(5)).toBe(0);
  });
});

describe('electricity and magnetism, round 10', () => {
  it('a pulse along a wire kills a worm beside it (an electric fence) but only stuns a fish', () => {
    const w = new World(40, 30, 61);
    fillRect(w, 0, 21, 40, 9, M.Earth);
    for (let x = 5; x < 35; x++) w.set(x, 20, M.Copper);
    w.set(20, 21, M.Earthworm);
    // The pulse reaches the cell above the worm before it can burrow away.
    w.electrify(w.idx(20, 20));
    w.step();
    expect(w.get(20, 21)).toBe(M.Ash);

    const sea = new World(40, 30, 62);
    fillRect(sea, 0, 29, 40, 1, M.Stone);
    fillRect(sea, 0, 10, 40, 19, M.SaltWater);
    sea.set(20, 25, M.Fish);
    sea.electrify(sea.idx(20, 10));
    let stunned = false;
    for (let f = 0; f < 40 && !stunned; f++) {
      sea.step();
      const i = sea.mat.indexOf(M.Fish);
      if (i >= 0 && sea.vel[i] > 0) stunned = true;
    }
    expect(stunned).toBe(true);
    expect(sea.count(M.Fish) + sea.count(M.Eel)).toBe(1);
  });

  it('an electric eel stuns and eats the fish around it, and starves without them', () => {
    const w = new World(40, 30, 63);
    fillRect(w, 0, 29, 40, 1, M.Stone);
    fillRect(w, 0, 5, 40, 24, M.Water);
    w.set(20, 18, M.Eel);
    for (let x = 16; x <= 24; x += 2) w.set(x, 16, M.Fish);
    for (let f = 0; f < 4000; f++) w.step();
    expect(w.count(M.Fish)).toBeLessThan(5);

    const hungry = new World(20, 20, 64);
    fillRect(hungry, 0, 19, 20, 1, M.Stone);
    fillRect(hungry, 0, 5, 20, 14, M.Water);
    hungry.set(10, 12, M.Eel);
    hungry.life[hungry.idx(10, 12)] = 145;
    for (let f = 0; f < 3000; f++) hungry.step();
    expect(hungry.count(M.Eel)).toBe(0);
  });

  it('an electric bell rings when a pulse reaches it, and only then', () => {
    const rings = (powered: boolean): number => {
      const w = new World(40, 20, 65);
      for (let x = 6; x < 20; x++) w.set(x, 10, M.Copper);
      w.set(20, 10, M.Bell);
      if (powered) w.set(5, 10, M.Battery);
      let n = 0;
      for (let f = 0; f < 600; f++) {
        w.step();
        n += w.noise.rings;
        w.noise.rings = 0;
      }
      return n;
    };
    expect(rings(true)).toBeGreaterThan(3);
    expect(rings(false)).toBe(0);
  });

  it('a pressure plate pulses its wire when sand lands on it, not before', () => {
    const w = new World(40, 30, 66);
    fillRect(w, 10, 20, 5, 1, M.PressurePlate);
    for (let x = 15; x < 35; x++) w.set(x, 20, M.Copper);
    let before = 0;
    for (let f = 0; f < 200; f++) {
      w.step();
      if (w.charge[w.idx(30, 20)] !== 0) before++;
    }
    expect(before).toBe(0);
    w.set(12, 5, M.Sand);
    let after = 0;
    for (let f = 0; f < 200; f++) {
      w.step();
      if (w.charge[w.idx(30, 20)] !== 0) after++;
    }
    expect(after).toBeGreaterThan(0);
  });

  it('a powered heating element heats towards a red glow; unpowered it stays cool', () => {
    const peak = (powered: boolean): number => {
      const w = new World(30, 20, 67);
      for (let x = 6; x < 12; x++) w.set(x, 10, M.Copper);
      fillRect(w, 12, 10, 5, 1, M.HeatingElement);
      if (powered) w.set(5, 10, M.Battery);
      for (let f = 0; f < 600; f++) w.step();
      return w.temp[w.idx(14, 10)];
    };
    expect(peak(true)).toBeGreaterThan(500);
    expect(peak(false)).toBeLessThan(40);
  });

  it('a heating element boils water in a pot above it', () => {
    const w = new World(30, 30, 68);
    w.set(4, 25, M.Battery);
    for (let x = 5; x < 10; x++) w.set(x, 25, M.Copper);
    fillRect(w, 10, 25, 10, 1, M.HeatingElement);
    fillRect(w, 9, 20, 1, 5, M.Brick);
    fillRect(w, 20, 20, 1, 5, M.Brick);
    fillRect(w, 10, 20, 10, 5, M.Water);
    for (let f = 0; f < 1500; f++) w.step();
    expect(w.created[M.Steam]).toBeGreaterThan(5);
  });

  it('a Leyden jar stores pulses and throws an arc across a gap to the nearest conductor', () => {
    const arcs = (blocked: boolean): number => {
      const w = new World(40, 30, 69);
      w.set(5, 15, M.Battery);
      for (let x = 6; x < 15; x++) w.set(x, 15, M.Copper);
      w.set(15, 15, M.LeydenJar);
      // A copper post four cells away across open air (or behind a stone wall).
      fillRect(w, 19, 10, 1, 10, M.Copper);
      if (blocked) fillRect(w, 17, 5, 1, 20, M.Stone);
      let n = 0;
      for (let f = 0; f < 2000; f++) {
        w.step();
        n += w.noise.zaps;
        w.noise.zaps = 0;
      }
      return n;
    };
    expect(arcs(false)).toBeGreaterThan(0);
    expect(arcs(true)).toBe(0);
  });

  it('a wire colder than −40° carries a pulse end to end at once (a superconductor)', () => {
    const reach = (cold: boolean): boolean => {
      const w = new World(60, 10, 70);
      for (let x = 5; x < 55; x++) w.set(x, 5, M.Copper);
      const chill = (): void => {
        if (!cold) return;
        const t = w.temp;
        for (let x = 5; x < 55; x++) t[w.idx(x, 5)] = -200;
      };
      chill();
      w.electrify(w.idx(5, 5));
      for (let f = 0; f < 3; f++) {
        chill();
        w.step();
      }
      return w.charge[w.idx(54, 5)] !== 0;
    };
    expect(reach(true)).toBe(true);
    expect(reach(false)).toBe(false);
  });
});

describe('electricity, part two: machines and volcanic lightning', () => {
  it('a delay coil holds a pulse before passing it on, and never echoes it back', () => {
    const arrival = (coil: boolean): { first: number; echoes: number } => {
      const w = new World(40, 10, 71);
      for (let x = 2; x < 38; x++) w.set(x, 5, M.Copper);
      if (coil) w.set(15, 5, M.DelayCoil);
      w.electrify(w.idx(2, 5));
      let first = -1;
      let echoes = 0;
      for (let f = 0; f < 200; f++) {
        w.step();
        if (first < 0 && w.charge[w.idx(30, 5)] !== 0) first = f;
        if (f > 30 && w.charge[w.idx(8, 5)] !== 0) echoes++;
      }
      return { first, echoes };
    };
    const plain = arrival(false);
    const held = arrival(true);
    expect(held.first).toBeGreaterThan(plain.first + 30);
    expect(held.echoes).toBe(0);
  });

  it('a powered conveyor carries sand along; unpowered, it stays put', () => {
    const carried = (powered: boolean): number => {
      const w = new World(50, 20, 72);
      fillRect(w, 5, 15, 40, 1, M.Conveyor);
      if (powered) w.set(4, 15, M.Battery);
      w.set(10, 14, M.Sand);
      for (let f = 0; f < 400; f++) w.step();
      const i = w.mat.indexOf(M.Sand);
      return i % 50;
    };
    expect(carried(true)).toBeGreaterThan(25);
    expect(carried(false)).toBe(10);
  });

  it('a figure standing on a running conveyor rides along', () => {
    const w = new World(60, 30, 73);
    fillRect(w, 2, 25, 56, 1, M.Conveyor);
    w.set(1, 25, M.Battery);
    const f = addFigure(w, 10, 24, SPIRIT_PER_FIGURE)!;
    f.age = GROWN_AT;
    for (let k = 0; k < 20; k++) w.step();
    f.dir = 0;
    const start = f.x;
    for (let k = 0; k < 300; k++) {
      w.step();
      f.dir = 0;
    }
    expect(f.x).toBeGreaterThan(start + 20);
  });

  it('a powered column of pumps lifts water out of a pool to its top', () => {
    const lifted = (powered: boolean): number => {
      const w = new World(30, 40, 74);
      fillRect(w, 0, 39, 30, 1, M.Stone);
      fillRect(w, 0, 30, 30, 9, M.Water);
      fillRect(w, 15, 15, 1, 15, M.Pump);
      // A cup round the top of the pipe, to catch what it lifts.
      fillRect(w, 12, 15, 3, 1, M.Stone);
      fillRect(w, 16, 15, 3, 1, M.Stone);
      fillRect(w, 12, 10, 1, 5, M.Stone);
      fillRect(w, 18, 10, 1, 5, M.Stone);
      if (powered) w.set(16, 20, M.Battery);
      for (let f = 0; f < 600; f++) w.step();
      let up = 0;
      for (let y = 0; y < 15; y++) for (let x = 0; x < 30; x++) if (w.get(x, y) === M.Water) up++;
      return up;
    };
    expect(lifted(true)).toBeGreaterThan(10);
    expect(lifted(false)).toBe(0);
  });

  it('a powered induction coil melts iron in a brick crucible without touching it, and leaves the brick cool', () => {
    const w = new World(40, 30, 75);
    fillRect(w, 0, 29, 40, 1, M.Stone);
    w.set(4, 20, M.Battery);
    for (let x = 5; x < 14; x++) w.set(x, 20, M.Copper);
    fillRect(w, 14, 18, 1, 5, M.InductionCoil);
    fillRect(w, 16, 23, 6, 1, M.Brick);
    fillRect(w, 16, 17, 1, 6, M.Brick);
    fillRect(w, 21, 17, 1, 6, M.Brick);
    fillRect(w, 17, 18, 4, 5, M.Iron);
    for (let f = 0; f < 2000; f++) w.step();
    expect(w.created[M.MoltenIron]).toBeGreaterThan(0);
    // The brick isn't heated by the coil itself: only by the iron inside it, slowly.
    expect(w.temp[w.idx(16, 17)]).toBeLessThan(600);
  });

  it('a falling curtain of ash throws volcanic lightning; ash lying still does not', () => {
    const w = new World(60, 80, 76);
    fillRect(w, 0, 79, 60, 1, M.Stone);
    fillRect(w, 10, 0, 40, 12, M.Ash);
    for (let f = 0; f < 120; f++) w.step();
    expect(w.created[M.Lightning]).toBeGreaterThan(0);

    const still = new World(60, 30, 77);
    fillRect(still, 0, 20, 60, 10, M.Ash);
    for (let f = 0; f < 600; f++) still.step();
    expect(still.created[M.Lightning]).toBe(0);
  });
});

describe('bigger explosions: charges, falloff, aftermath', () => {
  /** Light cell (x, y) and step until it blows; returns the radius of the first blast. */
  const blowUp = (w: World, x: number, y: number): number => {
    w.ignite(w.idx(x, y));
    for (let f = 0; f < 200; f++) {
      w.step();
      if (w.blastCount > 0) return w.blastR[0];
    }
    return 0;
  };

  it('a block of dynamite goes off as one blast, far bigger than one stick', () => {
    const crater = (side: number): number => {
      const w = new World(120, 120, 81);
      fillRect(w, 0, 0, 120, 120, M.Sand);
      fillRect(w, 60 - (side >> 1), 60 - (side >> 1), side, side, M.Dynamite);
      const before = w.count(M.Sand);
      blowUp(w, 60, 60);
      return before - w.count(M.Sand);
    };
    const one = crater(1);
    const block = crater(5);
    expect(block).toBeGreaterThan(one * 5);
  });

  it('a mixed charge adds up its parts (energy is radius squared)', () => {
    const w = new World(100, 100, 82);
    w.set(50, 50, M.Dynamite);
    w.set(51, 50, M.Dynamite);
    w.set(50, 51, M.Nitro);
    w.set(51, 51, M.Nitro);
    // A stone box holds the charge together.
    fillRect(w, 49, 52, 4, 1, M.Stone);
    fillRect(w, 49, 49, 1, 3, M.Stone);
    fillRect(w, 52, 49, 1, 3, M.Stone);
    expect(blowUp(w, 50, 50)).toBe(Math.round(Math.sqrt(2 * 11 * 11 + 2 * 8 * 8)));
  });

  it('a combined charge counts once against the frame budget, and is capped', () => {
    const w = new World(160, 120, 83);
    fillRect(w, 70, 50, 20, 20, M.Dynamite);
    expect(blowUp(w, 70, 50)).toBe(MAX_CHARGE_RADIUS);
    expect(w.blastCount).toBe(1);
    expect(w.count(M.Dynamite)).toBe(0);
  });

  it('a gunpowder fuse still burns along a cell at a time, with small pops', () => {
    const w = new World(80, 20, 84);
    fillRect(w, 0, 15, 80, 1, M.Stone);
    fillRect(w, 5, 14, 60, 1, M.Gunpowder);
    w.ignite(w.idx(5, 14));
    let biggest = 0;
    for (let f = 0; f < 600; f++) {
      w.step();
      for (let b = 0; b < w.blastCount; b++) biggest = Math.max(biggest, w.blastR[b]);
      expect(w.flash).toBe(0);
    }
    expect(biggest).toBeLessThanOrEqual(3);
  });

  it('tough materials shrug off the rim of a blast: iron near the edge holds, sand there goes', () => {
    const w = new World(60, 60, 85);
    w.set(38, 30, M.Iron);
    w.set(30, 38, M.Sand);
    w.set(31, 30, M.Iron);
    w.explode(30, 30, 11);
    expect(w.get(38, 30)).toBe(M.Iron);
    expect(w.get(30, 38)).not.toBe(M.Sand);
    expect(w.get(31, 30)).not.toBe(M.Iron);
  });

  it('a big blast leaves a flash and a mushroom of smoke; a small one does not', () => {
    const big = new World(160, 140, 86);
    big.explode(80, 110, 30);
    expect(big.flash).toBeGreaterThan(0);
    let high = 0;
    for (let y = 0; y < 80; y++) for (let x = 60; x < 100; x++) if (big.get(x, y) === M.Smoke) high++;
    expect(high).toBeGreaterThan(20);
    big.step();
    expect(big.flash).toBeGreaterThan(0);

    const small = new World(60, 60, 87);
    small.explode(30, 30, 8);
    expect(small.flash).toBe(0);
    expect(small.count(M.Smoke)).toBe(0);
  });
});

describe('blast shielding', () => {
  it('a thick wall shelters what lies behind it', () => {
    const behind = (wall: boolean): number => {
      const w = new World(80, 60, 91);
      fillRect(w, 0, 0, 80, 60, M.Sand);
      if (wall) fillRect(w, 34, 10, 3, 40, M.Stone);
      w.explode(30, 30, 11);
      // Sand left within the radius on the far side of where the wall is.
      let left = 0;
      for (let y = 26; y <= 34; y++) for (let x = 37; x <= 39; x++) if (w.get(x, y) === M.Sand) left++;
      return left;
    };
    expect(behind(false)).toBe(0);
    expect(behind(true)).toBeGreaterThan(20);
  });

  it('a big enough charge punches through a wall that stops a small one', () => {
    const through = (radius: number): number => {
      const w = new World(140, 100, 92);
      fillRect(w, 0, 0, 140, 100, M.Sand);
      fillRect(w, 64, 20, 4, 60, M.Brick);
      w.explode(60, 50, radius);
      let gone = 0;
      for (let y = 48; y <= 52; y++) for (let x = 69; x <= 70; x++) if (w.get(x, y) !== M.Sand) gone++;
      return gone;
    };
    expect(through(11)).toBe(0);
    expect(through(40)).toBe(10);
  });
});

describe('electroplating and mudslides', () => {
  const bath = (powered: boolean): World => {
    const w = new World(40, 30, 93);
    fillRect(w, 0, 29, 40, 1, M.Stone);
    fillRect(w, 5, 18, 1, 11, M.Glass);
    fillRect(w, 34, 18, 1, 11, M.Glass);
    fillRect(w, 6, 20, 28, 9, M.SaltWater);
    fillRect(w, 10, 22, 2, 6, M.Iron);
    fillRect(w, 28, 22, 2, 6, M.Copper);
    if (powered) w.set(20, 25, M.Battery);
    for (let f = 0; f < 600; f++) w.step();
    return w;
  };

  it('a current through salt water plates iron with copper from the bath', () => {
    expect(bath(true).created[M.Copper]).toBeGreaterThan(0);
  });

  it('without a current, nothing is plated', () => {
    expect(bath(false).created[M.Copper]).toBe(0);
  });

  it('mud on a hillside soaks the slope into a mudslide; a puddle on flat ground stays a puddle', () => {
    const hill = new World(80, 50, 95);
    fillRect(hill, 0, 49, 80, 1, M.Stone);
    // A steep stepped hill of earth.
    for (let k = 0; k < 20; k++) fillRect(hill, 20 + k, 48 - k, 40 - 2 * k, 1, M.Earth);
    fillRect(hill, 37, 26, 6, 2, M.Mud);
    const before = hill.count(M.Mud);
    for (let f = 0; f < 800; f++) hill.step();
    expect(hill.count(M.Mud)).toBeGreaterThan(before * 2);

    const flat = new World(80, 50, 96);
    fillRect(flat, 0, 40, 80, 10, M.Earth);
    fillRect(flat, 30, 38, 20, 2, M.Mud);
    for (let f = 0; f < 800; f++) flat.step();
    expect(flat.count(M.Mud)).toBeLessThanOrEqual(40);
  });
});

describe('burning glass', () => {
  /** A convex glass lens 13 wide (three rows thick in the middle) with its focus 13 below its widest row. */
  const lens = (w: World): void => {
    fillRect(w, 18, 10, 5, 1, M.Glass);
    fillRect(w, 14, 11, 13, 1, M.Glass);
    fillRect(w, 18, 12, 5, 1, M.Glass);
  };

  it('a convex lens of glass focuses the sun hot enough to set paper alight', () => {
    const w = new World(40, 30, 101);
    lens(w);
    fillRect(w, 0, 25, 40, 1, M.Stone);
    fillRect(w, 18, 24, 5, 1, M.Paper);
    w.sun = 1;
    let burning = false;
    for (let f = 0; f < 1500 && !burning; f++) {
      w.step();
      for (let x = 18; x < 23; x++) if (w.burn[w.idx(x, 24)] > 0 || w.get(x, 24) !== M.Paper) burning = true;
    }
    expect(burning).toBe(true);
  });

  it('a flat pane of glass, like a greenhouse roof, does not focus', () => {
    const w = new World(40, 30, 102);
    fillRect(w, 14, 11, 13, 1, M.Glass);
    fillRect(w, 0, 25, 40, 1, M.Stone);
    fillRect(w, 18, 24, 5, 1, M.Paper);
    w.sun = 1;
    let peak = 0;
    for (let f = 0; f < 1500; f++) {
      w.step();
      peak = Math.max(peak, w.temp[w.idx(20, 24)]);
    }
    expect(peak).toBeLessThan(60);
    expect(w.count(M.Paper)).toBe(5);
  });
});

describe('fractured rock', () => {
  it('a stick of dynamite in solid stone leaves a crater and fissures running out past the blast', () => {
    const w = new World(120, 100, 111);
    fillRect(w, 0, 0, 120, 100, M.Stone);
    w.set(60, 50, M.Empty);
    w.explode(60, 50, 11);
    let crater = 0;
    let beyond = 0;
    for (let y = 0; y < 100; y++) {
      for (let x = 0; x < 120; x++) {
        if (w.get(x, y) === M.Stone) continue;
        const d2 = (x - 60) ** 2 + (y - 50) ** 2;
        if (d2 <= 121) crater++;
        else beyond++;
      }
    }
    // Confined in rock, the crater is small; the fissures carry the damage further.
    expect(crater).toBeGreaterThan(20);
    expect(beyond).toBeGreaterThan(10);
  });

  it('concrete and obsidian hold against one stick, and give to a combined charge', () => {
    for (const m of [M.Concrete, M.Obsidian]) {
      const one = new World(60, 60, 112);
      fillRect(one, 0, 0, 60, 60, m);
      one.explode(30, 30, 11);
      expect(one.count(m)).toBe(3600);
      const big = new World(60, 60, 113);
      fillRect(big, 0, 0, 60, 60, m);
      big.explode(30, 30, 30);
      expect(big.count(m)).toBeLessThan(3600);
    }
  });
});

describe('water in rock: seeping and frost wedging', () => {
  it('water seeps down the fissures a blast leaves in stone', () => {
    const w = new World(120, 100, 121);
    fillRect(w, 0, 30, 120, 70, M.Stone);
    // Charges just under the surface, so their craters and fissures open to the water above.
    for (const x of [30, 60, 90]) {
      w.set(x, 32, M.Empty);
      w.explode(x, 32, 11);
    }
    fillRect(w, 0, 10, 120, 20, M.Water);
    for (let f = 0; f < 1500; f++) w.step();
    let down = 0;
    for (let y = 31; y < 100; y++) for (let x = 0; x < 120; x++) if (w.get(x, y) === M.Water) down++;
    expect(down).toBeGreaterThan(5);
  });

  it('cold spells freezing a puddle in a hollow of stone, thawing between, wear it into a pothole', () => {
    const potholes = (water: boolean): number => {
      const w = new World(40, 30, 122);
      fillRect(w, 0, 20, 40, 10, M.Stone);
      fillRect(w, 18, 20, 4, 2, M.Empty);
      if (water) fillRect(w, 18, 20, 4, 2, M.Water);
      // Eight cold spells (a cell of ice starts the freezing), each followed by a thaw.
      for (let cycle = 0; cycle < 8; cycle++) {
        for (let f = 0; f < 1500; f++) {
          const t = w.temp;
          for (let y = 18; y < 24; y++) for (let x = 15; x < 25; x++) t[w.idx(x, y)] = -10;
          if (f === 0 && w.get(18, 21) === M.Water) w.set(18, 21, M.Ice);
          w.step();
        }
        for (let f = 0; f < 600; f++) {
          const t = w.temp;
          for (let y = 18; y < 24; y++) for (let x = 15; x < 25; x++) t[w.idx(x, y)] = 15;
          w.step();
        }
      }
      return w.created[M.Gravel];
    };
    expect(potholes(true)).toBeGreaterThan(0);
    expect(potholes(false)).toBe(0);
  });

  it('frost splits rock only where the water is hemmed in, not at an open surface', () => {
    const open = new World(20, 20, 123);
    open.set(10, 10, M.Stone);
    for (let k = 0; k < 200; k++) open.frostWedge(9, 10);
    expect(open.get(10, 10)).toBe(M.Stone);
    const hemmed = new World(20, 20, 124);
    fillRect(hemmed, 8, 9, 3, 3, M.Stone);
    hemmed.set(9, 10, M.Ice);
    for (let k = 0; k < 200; k++) hemmed.frostWedge(9, 10);
    expect(hemmed.count(M.Gravel)).toBeGreaterThan(0);
  });

});

describe('seasons', () => {
  it('the air is warm in midsummer and below freezing in midwinter', () => {
    expect(seasonAt(0.375)).toBeGreaterThanOrEqual(27);
    expect(seasonAt(0.875)).toBeLessThanOrEqual(-3);
    expect(seasonName(0.1)).toBe('Spring');
    expect(seasonName(0.4)).toBe('Summer');
    expect(seasonName(0.6)).toBe('Autumn');
    expect(seasonName(0.9)).toBe('Winter');
    expect(daylightAt(0.875)).toBeLessThan(daylightAt(0.375));
  });

  it('with seasons on, the ambient follows the year, and stone settles to it', () => {
    const w = new World(30, 20, 131);
    fillRect(w, 0, 10, 30, 10, M.Stone);
    w.yearLength = 4000;
    w.yearClock = 3300; // late autumn, heading into winter
    for (let f = 0; f < 600; f++) w.step();
    expect(w.ambient).toBeLessThan(0);
    expect(w.temp[w.idx(15, 15)]).toBeLessThan(2);
  });

  /** A world in midwinter (the clock held there), with days and nights. */
  const winter = (width: number, height: number, seed: number): World => {
    const w = new World(width, height, seed);
    w.yearLength = 1e9;
    w.yearClock = Math.round(0.875 * 1e9);
    w.dayLength = 1200;
    return w;
  };

  it('winter nights freeze a puddle on bare stone, which summer nights never do', () => {
    const w = winter(40, 30, 132);
    fillRect(w, 0, 20, 40, 10, M.Stone);
    fillRect(w, 18, 18, 4, 2, M.Stone);
    fillRect(w, 19, 18, 2, 2, M.Water);
    // Start at dusk.
    w.dayClock = 600;
    for (let f = 0; f < 1200; f++) w.step();
    expect(w.created[M.ThinIce]).toBeGreaterThan(0);

    const summer = winter(40, 30, 132);
    summer.yearClock = Math.round(0.375 * 1e9);
    fillRect(summer, 0, 20, 40, 10, M.Stone);
    fillRect(summer, 18, 18, 4, 2, M.Stone);
    fillRect(summer, 19, 18, 2, 2, M.Water);
    summer.dayClock = 600;
    for (let f = 0; f < 1200; f++) summer.step();
    expect(summer.created[M.ThinIce]).toBe(0);
  });

  it('clouds snow in winter instead of raining', () => {
    const w = winter(60, 80, 133);
    w.dayLength = 0;
    for (let y = 10; y < 40; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Cloud);
    for (let f = 0; f < 1500; f++) w.step();
    expect(w.created[M.Snow]).toBeGreaterThan(20);
    expect(w.created[M.Water]).toBeLessThan(w.created[M.Snow]);
  });

  it('a winter of freezing nights and thawing days wears a puddle in stone into a pothole', () => {
    const w = winter(40, 30, 134);
    fillRect(w, 0, 20, 40, 10, M.Stone);
    fillRect(w, 17, 20, 6, 3, M.Empty);
    fillRect(w, 17, 20, 6, 3, M.Water);
    for (let f = 0; f < 1200 * 12; f++) {
      w.step();
      // Keep it topped up, as winter rain and snowmelt would.
      if (f % 600 === 0) for (let x = 17; x < 23; x++) if (w.get(x, 19) === M.Empty && w.get(x, 20) === M.Empty) w.set(x, 20, M.Water);
    }
    expect(w.created[M.Gravel]).toBeGreaterThan(0);
  });
});

describe('autumn', () => {
  /** A broadleaf tree's crown on a trunk, in a world with seasons at a given point in the year. */
  const grove = (phase: number, seed: number): World => {
    const w = new World(60, 50, seed);
    fillRect(w, 0, 45, 60, 5, M.Earth);
    fillRect(w, 29, 25, 2, 20, M.Wood);
    for (let y = 14; y < 26; y++) for (let x = 22; x < 38; x++) if ((x - 30) ** 2 + (y - 20) ** 2 <= 36 && w.get(x, y) === M.Empty) w.set(x, y, M.Leaf);
    fillRect(w, 45, 30, 1, 15, M.Wood);
    for (let y = 22; y < 32; y++) for (let x = 42; x < 49; x++) if (w.get(x, y) === M.Empty) w.set(x, y, M.Needles);
    w.yearLength = 8000;
    w.yearClock = Math.round(phase * 8000);
    return w;
  };

  it('leaves turn in autumn and fall by winter, leaving bare twigs; needles stay', () => {
    const w = grove(0.5, 141);
    const leaves = w.count(M.Leaf);
    const needles = w.count(M.Needles);
    for (let f = 0; f < 1000; f++) w.step();
    expect(w.count(M.AutumnLeaf)).toBeGreaterThan(leaves / 2);
    for (let f = 0; f < 2000; f++) w.step();
    // Midwinter: hardly a leaf left on the tree, buds on the twigs, leaves on the ground.
    expect(w.count(M.Leaf) + w.count(M.AutumnLeaf)).toBeLessThan(leaves / 10);
    expect(w.count(M.Bud)).toBeGreaterThan(leaves / 10);
    expect(w.created[M.FallenLeaf]).toBeGreaterThan(leaves / 2);
    expect(w.count(M.Needles)).toBe(needles);
  });

  it('in spring the buds burst back into leaf', () => {
    const w = grove(0.75, 142);
    for (let f = 0; f < 1700; f++) w.step();
    const buds = w.count(M.Bud);
    expect(buds).toBeGreaterThan(5);
    for (let f = 0; f < 1600; f++) w.step();
    expect(w.count(M.Bud)).toBeLessThan(buds / 3);
    expect(w.count(M.Leaf)).toBeGreaterThan(buds);
  });

  it('without the seasons, leaves never turn', () => {
    const w = grove(0.5, 143);
    w.yearLength = 0;
    for (let f = 0; f < 2000; f++) w.step();
    expect(w.created[M.AutumnLeaf]).toBe(0);
  });

  it('fallen leaves rot down to a little compost', () => {
    const w = new World(30, 20, 144);
    fillRect(w, 0, 19, 30, 1, M.Stone);
    fillRect(w, 5, 15, 20, 4, M.FallenLeaf);
    for (let f = 0; f < 13000; f++) w.step();
    expect(w.count(M.FallenLeaf)).toBe(0);
    expect(w.created[M.Compost]).toBeGreaterThan(0);
    // (Once every leaf made compost, and then loam, and autumns buried a wood in soil.)
    expect(w.created[M.Compost]).toBeLessThan(20);
  });
});

describe('interplay round 11', () => {
  it('a blast sets off an avalanche on a snowy slope far beyond its own reach', () => {
    const slide = (blast: boolean): number => {
      const w = new World(160, 80, 161);
      fillRect(w, 0, 79, 160, 1, M.Stone);
      // A stepped stone slope with snow lying on each step.
      for (let k = 0; k < 30; k++) {
        fillRect(w, 70 + k * 2, 78 - k, 160 - 70 - k * 2, 1, M.Stone);
        fillRect(w, 70 + k * 2, 77 - k, 2, 1, M.Snow);
      }
      for (let f = 0; f < 5; f++) w.step();
      if (blast) {
        w.set(20, 78, M.Dynamite);
        w.ignite(w.idx(20, 78));
      }
      let thrown = 0;
      for (let f = 0; f < 80; f++) {
        w.step();
        for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Snow && (w.vx[i] !== 0 || w.vy[i] !== 0)) thrown++;
      }
      return thrown;
    };
    expect(slide(true)).toBeGreaterThan(10);
    expect(slide(false)).toBe(0);
  });

  it('gulls fly off as winter comes on, and the sea draws none back until spring', () => {
    const w = new World(60, 60, 162);
    fillRect(w, 0, 40, 60, 20, M.Water);
    for (let x = 5; x < 60; x += 8) w.set(x, 41, M.Fish);
    w.set(30, 10, M.Seagull);
    w.yearLength = 10000;
    w.yearClock = 7500;
    for (let f = 0; f < 600; f++) w.step();
    expect(w.count(M.Seagull)).toBe(0);
    expect(w.created[M.Seagull]).toBe(0);
  });

  it('storms strike more often in summer warmth than in winter cold', () => {
    // A modest storm, so how often it strikes is down to the chance, not the gap between strikes.
    const strikes = (ambient: number): number => {
      const w = new World(80, 100, 163);
      for (let y = 10; y < 45; y++) for (let x = 20; x < 60; x++) w.set(x, y, M.Cloud);
      w.ambient = ambient;
      for (let f = 0; f < 3000; f++) w.step();
      return w.totals.strikes;
    };
    expect(strikes(28)).toBeGreaterThan(strikes(-4));
  });

  it('fallen leaves lying damp in the shade sprout mushrooms; a single layer in the sun does not', () => {
    const mould = (roof: boolean): number => {
      const w = new World(40, 30, 164);
      fillRect(w, 0, 25, 40, 5, M.Stone);
      fillRect(w, 15, 24, 10, 1, M.Water);
      // A single layer of leaves (in a heap, the leaves on top shade those under them).
      fillRect(w, 5, 23, 30, 1, M.FallenLeaf);
      if (roof) fillRect(w, 0, 10, 40, 1, M.Stone);
      w.sun = 1;
      for (let f = 0; f < 4000; f++) w.step();
      return w.created[M.Mushroom];
    };
    expect(mould(true)).toBeGreaterThan(0);
    expect(mould(false)).toBe(0);
  });

  it('now and then a falling autumn leaf is a seed', () => {
    const w = new World(60, 50, 165);
    fillRect(w, 0, 45, 60, 5, M.Earth);
    for (let y = 10; y < 30; y++) for (let x = 15; x < 45; x++) w.set(x, y, M.AutumnLeaf);
    w.yearLength = 8000;
    w.yearClock = 6000;
    for (let f = 0; f < 1500; f++) w.step();
    expect(w.created[M.Seed]).toBeGreaterThan(0);
  });

  it('thin ice gives way under a grown figure', () => {
    const w = new World(40, 30, 166);
    fillRect(w, 0, 29, 40, 1, M.Stone);
    fillRect(w, 0, 20, 40, 9, M.Water);
    fillRect(w, 0, 19, 40, 1, M.ThinIce);
    const f = addFigure(w, 20, 18, SPIRIT_PER_FIGURE)!;
    f.age = GROWN_AT;
    for (let k = 0; k < 300 && w.count(M.ThinIce) === 40; k++) w.step();
    expect(w.count(M.ThinIce)).toBeLessThan(40);
  });
});

describe('interplay round 11, part two', () => {
  it('water standing in a crack in stone slowly fills it with quartz; a pond in a stone basin does not', () => {
    const geode = new World(30, 40, 171);
    fillRect(geode, 0, 10, 30, 30, M.Stone);
    for (let y = 10; y < 30; y++) geode.set(15, y, M.Empty);
    for (let y = 12; y < 30; y++) geode.set(15, y, M.Water);
    for (let f = 0; f < 8000; f++) geode.step();
    expect(geode.count(M.Quartz)).toBeGreaterThan(3);

    const pond = new World(30, 40, 172);
    fillRect(pond, 0, 30, 30, 10, M.Stone);
    fillRect(pond, 0, 20, 2, 10, M.Stone);
    fillRect(pond, 28, 20, 2, 10, M.Stone);
    fillRect(pond, 2, 22, 26, 8, M.Water);
    for (let f = 0; f < 8000; f++) pond.step();
    expect(pond.count(M.Quartz)).toBe(0);
  });

  it('water dripping from a crack in a cave roof leaves a stalactite at its mouth', () => {
    const w = new World(40, 50, 173);
    fillRect(w, 0, 10, 40, 10, M.Stone);
    fillRect(w, 0, 40, 40, 10, M.Stone);
    for (let y = 10; y < 20; y++) w.set(20, y, M.Empty);
    fillRect(w, 10, 5, 20, 5, M.Water);
    for (let f = 0; f < 6000; f++) {
      w.step();
      // A steady seep: the pool above is kept topped up.
      if (f % 20 === 0) for (let x = 10; x < 30; x++) if (w.get(x, 5) === M.Empty) w.set(x, 5, M.Water);
    }
    expect(w.created[M.Stalactite]).toBeGreaterThan(0);
  });

  it('bats hibernate in winter, roosting instead of hunting', () => {
    const w = new World(60, 40, 174);
    fillRect(w, 0, 0, 60, 2, M.Stone);
    for (let x = 5; x < 60; x += 6) w.set(x, 20, M.Firefly);
    w.set(30, 2, M.Bat);
    w.sun = -1;
    w.yearLength = 10000;
    w.yearClock = 8500;
    // (Until just before the year turns, and it wakes.)
    for (let f = 0; f < 1490; f++) w.step();
    // (Fireflies die off in winter anyway, so: the bat stays hanging where it roosts.)
    expect(w.get(30, 2)).toBe(M.Bat);
    expect(w.count(M.Bat)).toBe(1);
  });

  it('in winter bees stay put on their honey; with no honey near, they die', () => {
    const fed = new World(40, 30, 175);
    fillRect(fed, 0, 29, 40, 1, M.Stone);
    fillRect(fed, 18, 27, 4, 2, M.Honey);
    fed.set(20, 26, M.Bee);
    const hungry = new World(40, 30, 176);
    fillRect(hungry, 0, 29, 40, 1, M.Stone);
    hungry.set(20, 26, M.Bee);
    for (const w of [fed, hungry]) {
      w.yearLength = 10000;
      w.yearClock = 8000;
      for (let f = 0; f < 2500; f++) w.step();
    }
    expect(fed.count(M.Bee)).toBe(1);
    expect(hungry.count(M.Bee)).toBe(0);
  });

  it('with the seasons on, birds raise young only in spring', () => {
    const bats = (phase: number): number => {
      const w = new World(80, 40, 177);
      fillRect(w, 0, 0, 80, 2, M.Stone);
      for (let x = 4; x < 80; x += 4) for (let y = 10; y < 30; y += 6) w.set(x, y, M.Firefly);
      w.set(40, 2, M.Bat);
      w.sun = -1;
      w.yearLength = 1e9;
      w.yearClock = Math.round(phase * 1e9);
      for (let f = 0; f < 3000; f++) w.step();
      return w.created[M.Bat];
    };
    // (Fireflies draw bats in any season but winter; only spring adds young to them.)
    expect(bats(0.1)).toBeGreaterThan(bats(0.4));
  });

  it('a figure feeling the cold huddles near a fire, keeping clear of the flames', () => {
    const w = new World(80, 30, 178);
    fillRect(w, 0, 29, 80, 1, M.Stone);
    w.ambient = -4;
    fillRect(w, 15, 27, 3, 2, M.Lava);
    fillRect(w, 14, 28, 1, 1, M.Stone);
    fillRect(w, 18, 28, 1, 1, M.Stone);
    const f = addFigure(w, 50, 28, SPIRIT_PER_FIGURE)!;
    f.age = GROWN_AT;
    for (let k = 0; k < 2000; k++) {
      w.step();
      const t = w.temp;
      // Keep the air cold away from the fire (winter), as the lava keeps its own warmth.
      for (let y = 0; y < 26; y++) for (let x = 30; x < 80; x++) t[w.idx(x, y)] = Math.min(t[w.idx(x, y)], -4);
    }
    expect(f.x).toBeLessThan(30);
    expect(f.x).toBeGreaterThan(18);
    expect(w.figureDeaths).toBe(0);
  });

  it('a figure walking on ice skids along, covering more ground than on stone', () => {
    const covered = (floor: MaterialId): number => {
      const w = new World(120, 30, 179);
      fillRect(w, 0, 29, 120, 1, floor);
      const f = addFigure(w, 20, 28, SPIRIT_PER_FIGURE)!;
      f.age = GROWN_AT;
      for (let k = 0; k < 10; k++) w.step();
      const start = f.x;
      for (let k = 0; k < 120; k++) {
        f.dir = 1;
        w.step();
      }
      return f.x - start;
    };
    expect(covered(M.Ice)).toBeGreaterThan(covered(M.Stone) + 5);
  });

});

describe('interplay round 12: winter life', () => {
  it('the middle of a compost heap warms as it rots; a single grain does not', () => {
    const w = new World(40, 30, 181);
    fillRect(w, 0, 29, 40, 1, M.Stone);
    fillRect(w, 10, 19, 12, 10, M.Compost);
    w.set(35, 28, M.Compost);
    let peak = 0;
    for (let f = 0; f < 600; f++) {
      w.step();
      peak = Math.max(peak, w.temp[w.idx(16, 25)]);
    }
    expect(peak).toBeGreaterThan(35);
    expect(w.temp[w.idx(35, 28)]).toBeLessThan(25);
  });

  it('salt melts snow', () => {
    const w = new World(20, 20, 182);
    fillRect(w, 0, 19, 20, 1, M.Stone);
    fillRect(w, 5, 15, 10, 4, M.Snow);
    fillRect(w, 5, 14, 10, 1, M.Salt);
    w.ambient = -4;
    for (let f = 0; f < 300; f++) w.step();
    expect(w.created[M.Water]).toBeGreaterThan(0);
  });

  it('fireflies die off in winter', () => {
    const w = new World(60, 40, 183);
    fillRect(w, 0, 39, 60, 1, M.Grass);
    for (let x = 5; x < 60; x += 6) w.set(x, 20, M.Firefly);
    w.yearLength = 10000;
    w.yearClock = 8000;
    for (let f = 0; f < 2000; f++) w.step();
    expect(w.count(M.Firefly)).toBe(0);
  });

  it('a hungry figure goes after fish it can see, and eats them', () => {
    const w = new World(80, 40, 184);
    fillRect(w, 0, 35, 80, 5, M.Stone);
    fillRect(w, 40, 30, 40, 5, M.Water);
    for (let x = 44; x < 60; x += 4) w.set(x, 33, M.Fish);
    const f = addFigure(w, 20, 34, SPIRIT_PER_FIGURE)!;
    f.age = GROWN_AT;
    const fish = w.count(M.Fish);
    for (let k = 0; k < 3000; k++) {
      f.hunger = Math.max(f.hunger, HUNGRY + 100);
      w.step();
    }
    expect(w.count(M.Fish)).toBeLessThan(fish);
  });

  it('with the seasons on, a figure plants only in spring and summer', () => {
    const planted = (phase: number): boolean => {
      const w = new World(80, 40, 185);
      fillRect(w, 0, 36, 80, 3, M.Earth);
      fillRect(w, 60, 33, 20, 3, M.Stone);
      fillRect(w, 64, 30, 12, 3, M.Water);
      w.yearLength = 1e9;
      w.yearClock = Math.round(phase * 1e9);
      const f = addFigure(w, 50, 35, SPIRIT_PER_FIGURE)!;
      f.carrying = M.Seed;
      for (let k = 0; k < 600 && f.carrying === M.Seed; k++) w.step();
      return f.carrying !== M.Seed;
    };
    expect(planted(0.3)).toBe(true);
    expect(planted(0.8)).toBe(false);
  });

  it('a freezing night frosts the underside of a glass pane; a mild one does not', () => {
    const frost = (ambient: number): number => {
      const w = new World(40, 30, 186);
      fillRect(w, 0, 29, 40, 1, M.Stone);
      fillRect(w, 5, 10, 30, 1, M.Glass);
      w.ambient = ambient;
      w.sun = -1;
      for (let f = 0; f < 600; f++) w.step();
      return w.created[M.Frost];
    };
    expect(frost(-4)).toBeGreaterThan(0);
    expect(frost(20)).toBe(0);
  });
});

describe('salt in a hard frost', () => {
  it('salt melts ice in mild cold, but not below about -10°', () => {
    const melted = (cold: number): number => {
      const w = new World(30, 20, 191);
      fillRect(w, 0, 19, 30, 1, M.Stone);
      fillRect(w, 5, 15, 20, 4, M.Ice);
      fillRect(w, 5, 14, 20, 1, M.Salt);
      w.ambient = cold;
      for (let f = 0; f < 400; f++) {
        // Hold the whole scene at the frost's temperature.
        const t = w.temp;
        for (let y = 10; y < 19; y++) for (let x = 0; x < 30; x++) t[w.idx(x, y)] = cold;
        w.step();
      }
      return w.created[M.Water];
    };
    expect(melted(-4)).toBeGreaterThan(0);
    expect(melted(-15)).toBe(0);
  });
});

describe('tree footing', () => {
  it('a thick trunk reaches down to firm ground under every column, pushing out water in a dip', () => {
    const w = new World(70, 80, 221);
    for (let y = 70; y < 80; y++) for (let x = 0; x < 70; x++) w.set(x, y, M.Earth);
    // A puddle in a dip right where the trunk's side will stand (water beside it grows a willow).
    w.set(36, 70, M.Water);
    w.set(35, 69, M.Seed);
    run(w, 3000);
    expect(w.get(35, 69)).toBe(M.Wood);
    expect(w.get(36, 69)).toBe(M.Wood);
    expect(w.get(36, 70)).toBe(M.Wood);
  });
});

describe('cacti', () => {
  /** A cactus grown from a cactus tip of the given height on desert sand. */
  const cactus = (height: number, seed: number): World => {
    const w = new World(60, 50, seed);
    for (let y = 45; y < 50; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Sand);
    w.set(30, 44, M.Seed);
    const i = w.idx(30, 44);
    w.life[i] = 2000 + height;
    w.vel[i] = height;
    for (let f = 0; f < 4000; f++) w.step();
    return w;
  };

  it('a big cactus stands two cells thick, tall, with long arms', () => {
    const w = cactus(24, 231);
    let tall = 0;
    for (let y = 0; y < 45; y++) if (w.get(30, y) === M.Cactus) tall++;
    expect(tall).toBeGreaterThan(18);
    expect(w.get(31, 40)).toBe(M.Cactus);
    // Arms: cactus well away from the trunk's two columns.
    let arms = 0;
    for (let y = 0; y < 45; y++) for (let x = 0; x < 60; x++) if (w.get(x, y) === M.Cactus && (x < 29 || x > 32)) arms++;
    expect(arms).toBeGreaterThan(4);
  });

  it('a small cactus stays one cell thick', () => {
    const w = cactus(10, 232);
    expect(w.get(30, 42)).toBe(M.Cactus);
    expect(w.get(31, 42)).not.toBe(M.Cactus);
  });
});

describe('mushroom rings', () => {
  /** Loam ground with mushrooms on it, out of the sun, at a given time of year; mushrooms that came up away from where they started. */
  const ring = (phase: number): number => {
    const w = new World(90, 30, 7);
    for (let y = 24; y < 30; y++) for (let x = 0; x < 90; x++) w.set(x, y, M.Loam);
    const starts = [10, 30, 50, 70];
    for (const x of starts) w.set(x, 23, M.Mushroom);
    w.yearLength = 100000;
    w.yearClock = Math.round(phase * w.yearLength);
    let away = 0;
    for (let f = 0; f < 4000; f++) {
      w.step();
      if (f % 50 === 0) {
        for (let x = 0; x < 90; x++) {
          if (starts.some((s) => Math.abs(s - x) < 2)) continue;
          for (let y = 18; y < 24; y++) if (w.get(x, y) === M.Mushroom) away++;
        }
      }
    }
    return away;
  };

  it('in autumn, mushrooms on damp ground come up again a little way off', () => {
    expect(ring(0.55)).toBeGreaterThan(0);
  });

  it('in spring they do not', () => {
    expect(ring(0.1)).toBe(0);
  });
});

describe('volcanic winter', () => {
  it('ash thrown up off the top of the sky joins a veil up there', () => {
    const w = new World(40, 60, 3);
    for (let x = 10; x < 30; x++) {
      w.set(x, 50, M.Ash);
      w.launch(w.idx(x, 50), 0, -15);
    }
    run(w, 30);
    expect(w.veil).toBeGreaterThan(15);
    expect(w.count(M.Ash)).toBeLessThan(5);
  });

  it('a thick veil chills the air and dims the sun', () => {
    const w = new World(40, 30, 3);
    w.veil = 200;
    w.step();
    expect(w.chill).toBe(8);
    expect(w.ambient).toBe(AMBIENT_TEMP - 8);
    // With the seasons on, it comes off the season's own warmth.
    const s = new World(40, 30, 3);
    s.yearLength = 60000;
    s.yearClock = Math.round(0.375 * s.yearLength);
    s.veil = 200;
    s.step();
    expect(s.ambient).toBe(seasonAt(0.375) - 8);
    // In the sun, a stone surface under the veil stays cooler.
    const surface = (veil: number): number => {
      const v = new World(40, 30, 3);
      for (let y = 25; y < 30; y++) for (let x = 0; x < 40; x++) v.set(x, y, M.Stone);
      v.sun = 1;
      v.veil = veil;
      run(v, 600);
      return v.temp[v.idx(20, 25)];
    };
    expect(surface(200)).toBeLessThan(surface(0) - 8);
    // Clearing the world clears the sky.
    w.clear();
    expect(w.veil).toBe(0);
    expect(w.ambient).toBe(AMBIENT_TEMP);
  });

  it('the veil settles out over a while as a slow fall of ash, and the air warms again', () => {
    const w = new World(60, 30, 3);
    for (let x = 0; x < 60; x++) w.set(x, 29, M.Stone);
    w.veil = 200;
    run(w, 6000);
    expect(w.veil).toBeLessThan(110);
    expect(w.veil).toBeGreaterThan(30);
    expect(w.count(M.Ash)).toBeGreaterThan(60);
    expect(w.chill).toBeLessThan(5);
    run(w, 30000);
    expect(w.veil).toBeLessThan(3);
    expect(w.chill).toBe(0);
    expect(w.ambient).toBe(AMBIENT_TEMP);
  });

  it('an erupting volcanic vent flings ash high enough to veil the sky', () => {
    const w = new World(60, 100, 5);
    for (let y = 90; y < 100; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Stone);
    w.set(30, 89, M.VolcanicVent);
    run(w, 4000);
    expect(w.veil).toBeGreaterThan(10);
  });
});

describe('round 13: ash, glass and the seasons', () => {
  it('a bee working a flower sets it to fruit far sooner than it ripens alone', () => {
    const fruit = (bees: boolean): number => {
      const w = new World(50, 30, 9);
      for (let x = 0; x < 50; x++) {
        w.set(x, 18, M.Glass);
        w.set(x, 20, M.Flower);
        w.set(x, 21, M.Stone);
        if (bees && x % 5 === 0) w.set(x, 19, M.Bee);
      }
      run(w, 500);
      return w.created[M.Fruit];
    };
    const alone = fruit(false);
    expect(fruit(true)).toBeGreaterThan(alone * 2 + 5);
  });

  it('ash lying on snow melts it in the sun, even in the cold; clean snow lasts', () => {
    const w = new World(60, 30, 4);
    w.ambient = -5;
    for (let x = 0; x < 60; x++) {
      w.set(x, 29, M.Stone);
      for (let y = 26; y < 29; y++) w.set(x, y, M.Snow);
      if (x < 30) w.set(x, 25, M.Ash);
    }
    w.sun = 1;
    run(w, 1500);
    let dirty = 0;
    let clean = 0;
    for (let y = 20; y < 29; y++) for (let x = 2; x < 58; x++) if (w.get(x, y) === M.Snow) {
      if (x < 30) dirty++;
      else clean++;
    }
    expect(clean).toBeGreaterThan(75);
    expect(dirty).toBeLessThan(clean * 0.6);
  });

  it('glass holds the warmth in: a clear night freezes an open pond, not one under glass', () => {
    const w = new World(60, 30, 4);
    for (let x = 0; x < 60; x++) {
      for (let y = 25; y < 30; y++) w.set(x, y, M.Stone);
      for (let y = 20; y < 25; y++) w.set(x, y, x === 30 ? M.Stone : M.Water);
      if (x > 30) w.set(x, 15, M.Glass);
    }
    w.sun = -1;
    let open = 0;
    let covered = 0;
    for (let f = 0; f < 900; f++) {
      w.step();
      if (f > 600) {
        for (let y = 16; y < 25; y++) {
          for (let x = 0; x < 60; x++) {
            const m = w.get(x, y);
            if (m !== M.ThinIce && m !== M.Ice) continue;
            if (x < 30) open++;
            else covered++;
          }
        }
      }
    }
    expect(open).toBeGreaterThan(1000);
    expect(covered).toBe(0);
  });

  it('in summer heat lightning sets grass alight; in ordinary weather it feeds the soil', () => {
    const fires = (ambient: number): number => {
      const w = new World(60, 120, 16);
      for (let y = 22; y < 52; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Cloud);
      for (let y = 100; y < 120; y++) for (let x = 0; x < 60; x++) w.set(x, y, y === 100 ? M.Grass : M.Earth);
      w.ambient = ambient;
      let lit = 0;
      for (let f = 0; f < 3000; f++) {
        w.step();
        if (w.strikeFrame === w.frame && w.get(w.strikeX, w.strikeY) === M.Grass && w.burn[w.idx(w.strikeX, w.strikeY)] > 0) lit++;
      }
      return lit;
    };
    expect(fires(28)).toBeGreaterThan(0);
    expect(fires(20)).toBe(0);
  }, 20000);
});

describe('round 14: diodes, thermostats, bottles and permafrost', () => {
  /** Whether a battery's pulses reach the far end of a copper wire with `parts` spliced into it. */
  const reachesEnd = (parts: MaterialId[], heat?: number) => {
    const w = new World(30, 10, 5);
    w.set(1, 5, M.Battery);
    fillRect(w, 2, 5, 4, 1, M.Copper);
    parts.forEach((m, k) => w.set(6 + k, 5, m));
    const end = 6 + parts.length + 4;
    fillRect(w, 6 + parts.length, 5, 5, 1, M.Copper);
    let reached = 0;
    for (let k = 0; k < 400; k++) {
      if (heat !== undefined) parts.forEach((_, j) => (w.temp[w.idx(6 + j, 5)] = heat));
      w.step();
      if (w.charge[w.idx(end, 5)] === CHARGE_ACTIVE) reached++;
    }
    return reached;
  };

  it('a solar cell joined to n-type silicon is a diode: pulses pass one way only', () => {
    expect(reachesEnd([M.SolarCell, M.NSilicon])).toBeGreaterThan(3);
    expect(reachesEnd([M.NSilicon, M.SolarCell])).toBe(0);
    // Each half conducts on its own.
    expect(reachesEnd([M.NSilicon, M.NSilicon])).toBeGreaterThan(3);
    expect(reachesEnd([M.SolarCell, M.SolarCell])).toBeGreaterThan(3);
  });

  it('a bimetal strip breaks the circuit when cold and closes it when hot', () => {
    expect(reachesEnd([M.Bimetal])).toBe(0);
    expect(reachesEnd([M.Bimetal], 20)).toBe(0);
    expect(reachesEnd([M.Bimetal], 100)).toBeGreaterThan(3);
    const w = new World(10, 10, 1);
    w.set(5, 5, M.Bimetal);
    w.electrify(w.idx(5, 5));
    expect(w.charge[w.idx(5, 5)]).toBe(0);
  });

  it('water freezing shut inside glass bursts it; ice at an open surface leaves the glass whole', () => {
    const bottle = new World(20, 20, 31);
    fillRect(bottle, 8, 9, 3, 3, M.Glass);
    bottle.set(9, 10, M.Ice);
    for (let k = 0; k < 50; k++) bottle.frostWedge(9, 10);
    expect(bottle.count(M.Sand)).toBeGreaterThan(0);
    expect(bottle.noise.cracks).toBeGreaterThan(0);
    const open = new World(20, 20, 32);
    open.set(10, 10, M.Glass);
    for (let k = 0; k < 200; k++) open.frostWedge(9, 10);
    expect(open.get(10, 10)).toBe(M.Glass);
  });

  it('a bottle of water left out on a freezing night bursts', () => {
    const w = new World(20, 20, 33);
    w.ambient = -15;
    w.sun = -1;
    fillRect(w, 0, 19, 20, 1, M.Stone);
    // A glass jar, open at the top, full of water.
    fillRect(w, 7, 12, 1, 7, M.Glass);
    fillRect(w, 13, 12, 1, 7, M.Glass);
    fillRect(w, 7, 18, 7, 1, M.Glass);
    fillRect(w, 8, 12, 5, 6, M.Water);
    for (let k = 0; k < 3000 && w.created[M.Sand] === 0; k++) {
      for (let i = 0; i < w.size; i++) if (w.mat[i] !== M.Empty) w.temp[i] = Math.min(w.temp[i], -15);
      w.step();
    }
    expect(w.created[M.Sand]).toBeGreaterThan(0);
  });

  it('thawing permafrost turns to mud and lets out swamp gas', () => {
    const w = new World(30, 20, 34);
    fillRect(w, 0, 19, 30, 1, M.Stone);
    fillRect(w, 0, 12, 30, 7, M.Permafrost);
    run(w, 1500);
    expect(w.count(M.Permafrost)).toBe(0);
    expect(w.created[M.SwampGas]).toBeGreaterThan(5);
    expect(w.created[M.Mud]).toBeGreaterThan(w.created[M.SwampGas] * 3);
  });
});

describe('polish round 1: vents', () => {
  it('a volcanic vent blows out a plug of basalt over it; a spring under stone stays sealed', () => {
    const plugged = (vent: MaterialId, plug: MaterialId) => {
      const w = new World(20, 30, 51);
      fillRect(w, 0, 20, 20, 10, M.Stone);
      w.set(10, 20, vent);
      fillRect(w, 9, 19, 3, 1, plug);
      const i = w.idx(10, 20);
      run(w, 2);
      const full = w.life[i];
      run(w, 3000);
      return full - w.life[i];
    };
    expect(plugged(M.VolcanicVent, M.Basalt)).toBeGreaterThan(30);
    expect(plugged(M.Spring, M.Stone)).toBe(0);
  });
});

describe('scenes left running (polish round 11)', () => {
  it('ice a winter leaves melts once the air is mild; with Seasons off it stays', () => {
    const block = (seasons: boolean): World => {
      const w = new World(30, 30, 5);
      for (let y = 24; y < 30; y++) for (let x = 0; x < 30; x++) w.set(x, y, M.Ice);
      if (seasons) {
        w.yearLength = 64800;
        w.yearClock = 12000; // late spring
      }
      for (let f = 0; f < 6000; f++) w.step();
      return w;
    };
    expect(block(true).count(M.Ice)).toBeLessThan(20);
    expect(block(false).count(M.Ice)).toBe(180);
  });

  it('salt crystals dissolve in water that is no longer cold', () => {
    const w = new World(20, 20, 6);
    for (let y = 10; y < 20; y++) for (let x = 0; x < 20; x++) w.set(x, y, y > 16 ? M.SaltCrystal : M.SaltWater);
    for (let f = 0; f < 12000; f++) w.step();
    expect(w.count(M.SaltCrystal)).toBeLessThan(5);
    expect(w.count(M.SaltWater)).toBeGreaterThan(190);
  });

  it('a flock starves one by one, not all on the same frame', () => {
    const w = new World(140, 60, 7);
    for (let x = 0; x < 140; x++) w.set(x, 59, M.Stone);
    for (let x = 5; x < 135; x += 5) w.set(x, 20, M.Crow);
    let deaths = 0;
    let most = 0;
    for (let f = 0; f < 9000; f++) {
      const before = w.count(M.Crow);
      w.step();
      const gone = before - w.count(M.Crow);
      deaths += gone;
      most = Math.max(most, gone);
    }
    expect(deaths).toBe(26);
    expect(most).toBeLessThan(4);
  });

  it('a fish out of water leaves compost', () => {
    const w = new World(20, 20, 8);
    for (let x = 0; x < 20; x++) w.set(x, 19, M.Stone);
    w.set(5, 18, M.Fish);
    w.set(12, 18, M.Eel);
    for (let f = 0; f < 600; f++) w.step();
    expect(w.count(M.Fish) + w.count(M.Eel)).toBe(0);
    expect(w.count(M.Compost)).toBe(2);
  });

  it('with the seasons on, seed that never sprouts rots away; without them it keeps', () => {
    const lying = (seasons: boolean): number => {
      const w = new World(40, 10, 9);
      for (let x = 0; x < 40; x++) {
        w.set(x, 9, M.Stone);
        w.set(x, 8, M.Seed);
      }
      if (seasons) w.yearLength = 6000;
      for (let f = 0; f < 12000; f++) w.step();
      return w.count(M.Seed);
    };
    expect(lying(true)).toBeLessThan(10);
    expect(lying(false)).toBe(40);
  });
});

describe('ice crystals in a wind', () => {
  it('steam driven against the wall leaves no ice hanging in the sky', { timeout: 30000 }, () => {
    const w = new World(60, 100, 2);
    w.wind = 1;
    for (let f = 0; f < 6000; f++) {
      if (f < 3000 && f % 4 === 0) for (let x = 20; x < 40; x++) if (w.get(x, 30) === M.Empty) w.set(x, 30, M.Steam);
      w.step();
    }
    expect(w.created[M.Ice]).toBeGreaterThan(20);
    expect(w.count(M.Ice) + w.count(M.Icicle)).toBe(0);
  });
});
