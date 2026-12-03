import { describe, expect, it } from 'vitest';
import { addFigure, CHARGE_ACTIVE, captureScene, decodeScene, encodeScene, applyScene, GROWN_AT, HUNGRY, M, MAX_FIGURES, SPIRIT_PER_FIGURE, STARVING, World, type MaterialId } from './index';

function fillRect(world: World, x0: number, y0: number, w: number, h: number, m: MaterialId): void {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) world.set(x, y, m);
}

/** A world with a stone floor along the bottom row. */
function ground(width = 60, height = 40, seed = 1): World {
  const w = new World(width, height, seed);
  fillRect(w, 0, height - 1, width, 1, M.Stone);
  return w;
}

/** Run the world for some frames. */
function run(w: World, frames: number): void {
  for (let f = 0; f < frames; f++) w.step();
}

/** Spirit held by figures plus spirit on the grid. */
function spiritTotal(w: World): number {
  return w.count(M.Spirit) + w.figures.reduce((n, f) => n + f.spirit, 0);
}

function grown(w: World, x: number, y: number) {
  const f = addFigure(w, x, y, SPIRIT_PER_FIGURE)!;
  f.age = GROWN_AT;
  f.childCooldown = 0;
  return f;
}

describe('figures: spirit', () => {
  it('a figure emerges where enough spirit gathers, and the spirit goes into it', () => {
    const w = ground();
    fillRect(w, 28, 20, 4, 3, M.Spirit);
    expect(w.count(M.Spirit)).toBe(SPIRIT_PER_FIGURE);
    for (let f = 0; f < 60 && w.figures.length === 0; f++) w.step();
    expect(w.figures.length).toBe(1);
    expect(w.count(M.Spirit)).toBe(0);
    expect(w.figures[0].spirit).toBe(SPIRIT_PER_FIGURE);
    // It's glad to be here.
    expect(w.created[M.Loosh]).toBeGreaterThan(0);
  });

  it('too little spirit makes nothing', () => {
    const w = ground();
    fillRect(w, 28, 20, 3, 3, M.Spirit);
    for (let f = 0; f < 600; f++) w.step();
    expect(w.figures.length).toBe(0);
    expect(w.count(M.Spirit)).toBe(9);
  });

  it('scattered spirit drifts together until a figure emerges', () => {
    const w = ground(80, 50, 3);
    for (let k = 0; k < SPIRIT_PER_FIGURE; k++) w.set(20 + k * 3, 15 + (k % 3) * 3, M.Spirit);
    for (let f = 0; f < 6000 && w.figures.length === 0; f++) w.step();
    expect(w.figures.length).toBe(1);
  });

  it('when a figure dies, its spirit comes back out of it', () => {
    const w = ground();
    const f = addFigure(w, 30, 38, SPIRIT_PER_FIGURE)!;
    w.step();
    f.age = f.lifespan;
    w.step();
    expect(w.figures.length).toBe(0);
    expect(w.count(M.Spirit)).toBe(SPIRIT_PER_FIGURE);
    expect(w.figureDeaths).toBe(1);
  });

  it('spirit is conserved over many lives', () => {
    const w = ground(80, 40, 5);
    fillRect(w, 10, 15, 6, 4, M.Spirit);
    fillRect(w, 50, 15, 6, 4, M.Spirit);
    const total = spiritTotal(w);
    for (let f = 0; f < 4000; f++) {
      w.step();
      // Hurry them through their lives.
      for (const g of w.figures) g.age += 10;
    }
    expect(w.figureDeaths).toBeGreaterThan(0);
    expect(spiritTotal(w)).toBe(total);
  });

  it('never more than MAX_FIGURES', () => {
    const w = ground(200, 60, 6);
    for (let k = 0; k < MAX_FIGURES + 4; k++) fillRect(w, 4 + k * 10, 10, 4, 3, M.Spirit);
    for (let f = 0; f < 3000; f++) w.step();
    expect(w.figures.length).toBe(MAX_FIGURES);
  });
});

describe('figures: body', () => {
  it('falls and lands on the ground, unhurt from a small drop', () => {
    const w = ground();
    const f = addFigure(w, 30, 34, SPIRIT_PER_FIGURE)!;
    for (let k = 0; k < 60; k++) w.step();
    expect(f.y).toBe(38);
    expect(f.airborne).toBe(false);
    expect(f.health).toBe(100);
  });

  it('a new figure drifts down gently, however high it emerged', () => {
    const w = ground(60, 80);
    const f = addFigure(w, 30, 4, SPIRIT_PER_FIGURE)!;
    for (let k = 0; k < 300; k++) w.step();
    expect(f.y).toBe(78);
    expect(f.health).toBe(100);
  });

  it('a long fall kills it', () => {
    const w = ground(60, 80);
    grown(w, 30, 4);
    for (let k = 0; k < 120 && w.figureDeaths === 0; k++) w.step();
    expect(w.figureDeaths).toBe(1);
    expect(w.count(M.Spirit)).toBe(SPIRIT_PER_FIGURE);
  });

  it('a fall into deep water does not hurt', () => {
    const w = ground(60, 80);
    fillRect(w, 0, 50, 60, 29, M.Water);
    const f = grown(w, 30, 4);
    for (let k = 0; k < 200; k++) w.step();
    expect(w.figures.length).toBe(1);
    expect(f.health).toBeGreaterThan(90);
  });

  it('swims up for air, and drowns under a lid', () => {
    const w = ground();
    fillRect(w, 0, 20, 60, 19, M.Water);
    const f = addFigure(w, 30, 37, SPIRIT_PER_FIGURE)!;
    for (let k = 0; k < 600; k++) w.step();
    expect(w.figures.length).toBe(1);
    expect(f.y).toBeLessThan(26);

    const lid = ground();
    fillRect(lid, 0, 10, 60, 1, M.Stone);
    fillRect(lid, 0, 11, 60, 28, M.Water);
    addFigure(lid, 30, 37, SPIRIT_PER_FIGURE);
    for (let k = 0; k < 2000 && lid.figures.length > 0; k++) lid.step();
    expect(lid.figures.length).toBe(0);
  });

  it('walks up a one-cell step', () => {
    const w = ground();
    fillRect(w, 34, 38, 26, 1, M.Stone);
    const f = addFigure(w, 30, 38, SPIRIT_PER_FIGURE)!;
    f.dir = 1;
    for (let k = 0; k < 400 && f.x < 40; k++) {
      w.step();
      if (!f.airborne && f.dir === 0) f.dir = 1;
    }
    expect(f.x).toBeGreaterThan(34);
    expect(f.y).toBe(37);
  });

  it('burns in lava, and flees a fire it can see', () => {
    const w = ground();
    fillRect(w, 0, 30, 60, 9, M.Lava);
    addFigure(w, 30, 25, SPIRIT_PER_FIGURE);
    for (let k = 0; k < 300 && w.figures.length > 0; k++) w.step();
    expect(w.figures.length).toBe(0);

    const camp = ground(80, 40, 2);
    fillRect(camp, 36, 34, 3, 5, M.Fire);
    const f = addFigure(camp, 42, 38, SPIRIT_PER_FIGURE)!;
    f.airborne = false;
    for (let k = 0; k < 60; k++) camp.step();
    expect(f.x).toBeGreaterThan(44);
  });

  it('a blast throws it and hurts it', () => {
    const w = ground();
    const f = addFigure(w, 30, 38, SPIRIT_PER_FIGURE)!;
    w.step();
    w.set(25, 37, M.Nitro);
    w.ignite(w.idx(25, 37));
    for (let k = 0; k < 10; k++) w.step();
    expect(f.health).toBeLessThan(100);
  });

  it('a pulse along a wire it stands on shocks it', () => {
    const w = ground();
    fillRect(w, 0, 38, 60, 1, M.Copper);
    const f = addFigure(w, 30, 37, SPIRIT_PER_FIGURE)!;
    w.step();
    w.electrify(w.idx(30, 38));
    w.step();
    expect(f.health).toBeLessThan(100);
  });
});

describe('figures: needs', () => {
  it('walks to food it can see when hungry, and eats it', () => {
    const w = ground();
    const f = addFigure(w, 15, 38, SPIRIT_PER_FIGURE)!;
    f.hunger = HUNGRY + 100;
    w.set(40, 38, M.Fruit);
    for (let k = 0; k < 800 && w.count(M.Fruit) > 0; k++) w.step();
    expect(w.count(M.Fruit)).toBe(0);
    expect(f.hunger).toBeLessThan(HUNGRY);
  });

  it('digs through a sand bank to reach food', () => {
    const w = ground();
    fillRect(w, 25, 30, 4, 9, M.Sand);
    for (let x = 25; x < 29; x++) for (let y = 30; y < 39; y++) w.pinned[w.idx(x, y)] = 0;
    const f = addFigure(w, 15, 38, SPIRIT_PER_FIGURE)!;
    f.hunger = HUNGRY + 100;
    w.set(40, 38, M.Fruit);
    for (let k = 0; k < 3000 && w.count(M.Fruit) > 0; k++) {
      w.step();
      f.hunger = Math.max(f.hunger, HUNGRY + 100);
    }
    expect(w.count(M.Fruit)).toBe(0);
  });

  it('starves to death without food', () => {
    const w = ground();
    const f = addFigure(w, 30, 38, SPIRIT_PER_FIGURE)!;
    f.hunger = STARVING;
    for (let k = 0; k < 6000 && w.figures.length > 0; k++) w.step();
    expect(w.figures.length).toBe(0);
    expect(w.count(M.Spirit)).toBe(SPIRIT_PER_FIGURE);
  });

  it('plants a seed from a fruit in soil near water', () => {
    const w = ground(80, 40, 9);
    fillRect(w, 0, 36, 80, 3, M.Earth);
    fillRect(w, 60, 33, 20, 3, M.Stone);
    fillRect(w, 64, 30, 12, 3, M.Water);
    const f = addFigure(w, 50, 35, SPIRIT_PER_FIGURE)!;
    f.carrying = M.Seed;
    for (let k = 0; k < 600 && f.carrying === M.Seed; k++) w.step();
    expect(f.carrying).toBe(M.Empty);
    expect(w.created[M.Seed]).toBeGreaterThan(0);
  });
});

describe('figures: children and loosh', () => {
  it('two grown, well-fed figures with spare spirit nearby have a child', () => {
    const w = ground(80, 40, 11);
    grown(w, 39, 38);
    grown(w, 41, 38);
    // Spare spirit, spread out so it doesn't gather into a figure of its own first.
    for (let k = 0; k < SPIRIT_PER_FIGURE; k++) w.set(28 + k * 2, 22 + (k % 2) * 6, M.Spirit);
    for (let k = 0; k < 120 && w.figures.length < 3; k++) w.step();
    expect(w.figures.length).toBe(3);
    expect(w.count(M.Spirit)).toBe(0);
  });

  it('without spare spirit, no child', () => {
    const w = ground(80, 40, 12);
    grown(w, 39, 38);
    grown(w, 41, 38);
    for (let k = 0; k < 2000; k++) w.step();
    expect(w.figures.length).toBe(2);
  });

  it('gold loosh brings flowers up from grass; violet loosh withers it', () => {
    const good = ground(40, 20, 13);
    fillRect(good, 0, 15, 40, 4, M.Grass);
    fillRect(good, 0, 13, 40, 2, M.Loosh);
    for (let i = 0; i < good.size; i++) if (good.mat[i] === M.Loosh) good.shade[i] = 15;
    for (let k = 0; k < 300; k++) good.step();
    expect(good.count(M.Flower)).toBeGreaterThan(0);

    const bad = ground(40, 20, 13);
    fillRect(bad, 0, 15, 40, 4, M.Grass);
    fillRect(bad, 0, 13, 40, 2, M.Loosh);
    for (let i = 0; i < bad.size; i++) if (bad.mat[i] === M.Loosh) bad.shade[i] = 0;
    for (let k = 0; k < 300; k++) bad.step();
    expect(bad.count(M.Flower)).toBe(0);
    expect(bad.count(M.Grass)).toBeLessThan(160);
  });

  it('bees sting a figure near honey, giving off violet loosh, and die of it; away from honey they leave it be', () => {
    const stung = (honey: boolean) => {
      const w = ground(40, 30, 21);
      const f = grown(w, 20, 28);
      if (honey) fillRect(w, 25, 27, 3, 2, M.Honey);
      let violet = 0;
      let placed = 0;
      let shooed = 0;
      for (let k = 0; k < 360; k++) {
        // A bee that wanders away from the figure is shooed off; whenever there's no bee about,
        // one buzzes up to its head.
        for (let i = 0; i < w.size; i++) {
          if (w.mat[i] !== M.Bee) continue;
          const bx = i % w.width;
          const by = (i - bx) / w.width;
          if (Math.abs(bx - 20) > 2 || by < 19 || by > 28) {
            w.setCell(i, M.Empty);
            shooed++;
          }
        }
        if (w.count(M.Bee) === 0) {
          w.set(21, 23, M.Bee);
          placed++;
        }
        f.x = 20;
        w.step();
        for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Loosh && w.shade[i] < 8) violet++;
      }
      return { stings: w.figureStings, violet, health: f.health, placed, shooed, bees: w.count(M.Bee) };
    };
    const near = stung(true);
    expect(near.stings).toBeGreaterThan(1);
    // Each sting cost a bee.
    expect(near.placed).toBe(near.stings + near.bees + near.shooed);
    expect(near.violet).toBeGreaterThan(0);
    expect(near.health).toBeLessThan(100);
    const far = stung(false);
    expect(far.stings).toBe(0);
    expect(far.health).toBe(100);
  });

  it('pain gives off violet loosh', () => {
    const w = ground();
    const f = addFigure(w, 30, 38, SPIRIT_PER_FIGURE)!;
    w.step();
    w.set(30, 36, M.Fire);
    let violet = 0;
    for (let k = 0; k < 10; k++) {
      w.step();
      for (let i = 0; i < w.size; i++) if (w.mat[i] === M.Loosh && w.shade[i] < 8) violet++;
    }
    expect(f.health).toBeLessThan(100);
    expect(violet).toBeGreaterThan(0);
  });
});

describe('figures: drawing and scenes', () => {
  it('the eraser removes a figure', () => {
    const w = ground();
    addFigure(w, 30, 38, SPIRIT_PER_FIGURE);
    w.paint(30, 36, 2, M.Empty);
    expect(w.figures.length).toBe(0);
  });

  it('clearing the world removes figures', () => {
    const w = ground();
    addFigure(w, 30, 38, SPIRIT_PER_FIGURE);
    w.clear();
    expect(w.figures.length).toBe(0);
  });

  it('scenes keep their figures', () => {
    const w = ground();
    const f = grown(w, 20, 38);
    f.hunger = 1234;
    const bytes = encodeScene(captureScene(w));
    expect(bytes[2]).toBe(3);
    const back = new World(60, 40, 2);
    applyScene(back, decodeScene(bytes));
    expect(back.figures.length).toBe(1);
    expect(back.figures[0].x).toBe(20);
    expect(back.figures[0].y).toBe(38);
    expect(back.figures[0].spirit).toBe(SPIRIT_PER_FIGURE);
    expect(back.figures[0].age).toBe(GROWN_AT);
    expect(back.figures[0].hunger).toBe(1234);
    // A scene without figures is still written as an older version.
    const plain = ground();
    expect(encodeScene(captureScene(plain))[2]).toBe(1);
  });
});

describe('figures: explosions', () => {
  it('runs from a lit stick of dynamite', () => {
    const w = ground(100, 40, 31);
    w.set(40, 38, M.Dynamite);
    const f = grown(w, 50, 38);
    for (let k = 0; k < 10; k++) w.step();
    w.ignite(w.idx(40, 38));
    for (let k = 0; k < 20; k++) w.step();
    expect(f.flee).toBeGreaterThan(0);
    expect(f.dir).toBe(1);
    expect(f.x).toBeGreaterThan(53);
  });

  it('jumps and runs the other way from a blast it hears but is out of reach of', () => {
    const w = ground(160, 40, 32);
    const f = grown(w, 100, 38);
    // A stick of dynamite 50 cells off: too far to see its fuse, near enough to hear the bang.
    w.set(50, 38, M.Dynamite);
    for (let k = 0; k < 10; k++) w.step();
    w.ignite(w.idx(50, 38));
    for (let k = 0; k < 200 && w.blastCount === 0; k++) {
      w.step();
      if (w.blastCount === 0) expect(f.flee).toBe(0);
    }
    expect(w.blastCount).toBe(1);
    expect(f.health).toBe(100);
    expect(f.flee).toBeGreaterThan(0);
    expect(f.dir).toBe(1);
  });

  it('an unlit charge, or a blast far away, does not bother it', () => {
    const w = ground(300, 40, 33);
    w.set(40, 38, M.Dynamite);
    const f = grown(w, 50, 38);
    for (let k = 0; k < 60; k++) w.step();
    expect(f.flee).toBe(0);
    // A gunpowder pop 230 cells away goes unheard.
    w.set(280, 38, M.Gunpowder);
    w.ignite(w.idx(280, 38));
    for (let k = 0; k < 60; k++) w.step();
    expect(f.flee).toBe(0);
  });

  it('running from danger, it will not leap off a high cliff', () => {
    const w = ground(80, 60, 34);
    fillRect(w, 0, 30, 40, 1, M.Stone);
    const f = grown(w, 30, 29);
    for (let k = 0; k < 10; k++) w.step();
    f.flee = 200;
    f.dir = 1;
    for (let k = 0; k < 120; k++) {
      w.step();
      f.flee = 200;
    }
    expect(f.y).toBe(29);
    expect(f.x).toBeLessThan(40);
  });
});

describe('figures: shelter', () => {
  it('a wall between it and a blast shelters it', () => {
    const hurt = (wall: boolean): number => {
      const w = ground(80, 40, 41);
      if (wall) fillRect(w, 33, 26, 3, 13, M.Stone);
      const f = grown(w, 40, 38);
      for (let k = 0; k < 5; k++) w.step();
      f.flee = 0;
      w.set(30, 38, M.Dynamite);
      w.ignite(w.idx(30, 38));
      for (let k = 0; k < 200 && w.blastCount === 0; k++) {
        w.step();
        f.x = 40;
        f.flee = 0;
      }
      return 100 - f.health;
    };
    expect(hurt(false)).toBeGreaterThan(30);
    expect(hurt(true)).toBeLessThan(10);
  });
});

describe('figures: weather', () => {
  it('caught in the rain, it heads for cover and waits under it', () => {
    const w = ground(80, 60, 3);
    // An overhang off the right-hand wall.
    fillRect(w, 50, 46, 30, 3, M.Stone);
    const f = grown(w, 20, 58);
    f.airborne = false;
    let under = 0;
    for (let t = 0; t < 1500; t++) {
      if (t % 2 === 0) {
        const x = w.rng.int(0, 79);
        if (w.get(x, 0) === M.Empty) w.set(x, 0, M.Water);
      }
      w.step();
      // Rain drains away at the floor (so it doesn't flood).
      for (let x = 0; x < 80; x++) if (w.get(x, 58) === M.Water) w.set(x, 58, M.Empty);
      if (t > 900 && f.x >= 51) under++;
    }
    expect(w.figures.length).toBe(1);
    expect(under).toBeGreaterThan(500);
  });

  it('in dry weather it does not go looking for cover', () => {
    const w = ground(80, 60, 3);
    fillRect(w, 50, 46, 30, 3, M.Stone);
    const f = grown(w, 20, 58);
    f.airborne = false;
    let under = 0;
    for (let t = 0; t < 1500; t++) {
      w.step();
      if (t > 900 && f.x >= 51) under++;
    }
    expect(under).toBeLessThan(500);
  });

  it('standing high in the open, it may draw a lightning bolt; under cover, or beside something taller, it does not', () => {
    const w = ground(60, 60, 3);
    const f = grown(w, 30, 58);
    f.airborne = false;
    let drawn = 0;
    for (let k = 0; k < 40; k++) if (w.figureInTheOpen(26, 10, 12) === 30) drawn++;
    expect(drawn).toBeGreaterThan(8);
    expect(drawn).toBeLessThan(32);
    // A post taller than it beside it.
    fillRect(w, 33, 40, 1, 19, M.Stone);
    for (let k = 0; k < 40; k++) expect(w.figureInTheOpen(26, 10, 12)).toBe(-1);
    // Under a roof.
    const c = ground(60, 60, 3);
    fillRect(c, 20, 40, 20, 1, M.Wood);
    const g = grown(c, 30, 58);
    g.airborne = false;
    for (let k = 0; k < 40; k++) expect(c.figureInTheOpen(26, 10, 12)).toBe(-1);
  });

  it('a storm overhead strikes a figure standing alone in the open', () => {
    const w = new World(60, 120, 16);
    for (let y = 22; y < 52; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Cloud);
    for (let y = 100; y < 120; y++) for (let x = 0; x < 60; x++) w.set(x, y, M.Stone);
    const f = grown(w, 30, 99);
    f.airborne = false;
    let struck = 0;
    for (let t = 0; t < 4000 && w.figures.length > 0; t++) {
      const before = f.health;
      w.step();
      if (before - f.health >= 40) struck++;
      // Keep it standing there (and fed and healed between strikes).
      f.x = 30;
      f.hunger = 0;
      if (f.hurt === 0) f.health = 100;
    }
    expect(struck).toBeGreaterThan(0);
  });

  it('it rakes stray fallen leaves into a heap', () => {
    const w = ground(60, 30, 3);
    for (let x = 14; x <= 46; x += 4) w.set(x, 28, M.FallenLeaf);
    const f = grown(w, 30, 28);
    f.airborne = false;
    const tallest = (): number => {
      let best = 0;
      for (let x = 0; x < 60; x++) {
        let n = 0;
        for (let dx = -1; dx <= 1; dx++) for (let y = 18; y < 29; y++) if (w.get(x + dx, y) === M.FallenLeaf) n++;
        best = Math.max(best, n);
      }
      return best;
    };
    expect(tallest()).toBe(1);
    run(w, 3000);
    expect(tallest()).toBeGreaterThanOrEqual(4);
  });
});

describe('figures: round 13', () => {
  it('a figure standing on a pressure plate presses it (a doorbell)', () => {
    const pulses = (figure: boolean): number => {
      const w = ground(60, 40, 3);
      for (let x = 10; x < 50; x++) {
        w.set(x, 38, M.PressurePlate);
        w.set(x, 37, M.Empty);
      }
      fillRect(w, 0, 38, 10, 1, M.Stone);
      fillRect(w, 50, 38, 10, 1, M.Stone);
      for (let x = 0; x < 60; x++) w.set(x, 39, M.Copper);
      if (figure) {
        const f = grown(w, 30, 37);
        f.airborne = false;
      }
      let n = 0;
      for (let t = 0; t < 400; t++) {
        w.step();
        for (let x = 0; x < 60; x++) if (w.charge[w.idx(x, 39)] === CHARGE_ACTIVE) n++;
      }
      return n;
    };
    expect(pulses(false)).toBe(0);
    expect(pulses(true)).toBeGreaterThan(0);
  });

  it('thunder close by makes it jump and want cover; far off, it carries on', () => {
    const w = ground(200, 40, 3);
    const near = grown(w, 30, 38);
    const far = grown(w, 160, 38);
    near.airborne = far.airborne = false;
    w.strikeX = 40;
    w.strikeY = 38;
    w.strikeFrame = w.frame + 1;
    w.step();
    expect(near.airborne).toBe(true);
    expect(near.shelter).toBeGreaterThan(0);
    expect(far.shelter).toBe(0);
  });

  it('on a cold day it feeds a fire with fallen leaves lying round about', () => {
    const w = ground(80, 40, 3);
    w.ambient = -5;
    fillRect(w, 20, 36, 3, 3, M.Coal);
    for (let y = 36; y < 39; y++) for (let x = 20; x < 23; x++) w.ignite(w.idx(x, y));
    for (let x = 34; x < 60; x += 3) w.set(x, 38, M.FallenLeaf);
    const leavesOut = (): number => {
      let n = 0;
      for (let y = 20; y < 39; y++) for (let x = 30; x < 80; x++) if (w.get(x, y) === M.FallenLeaf) n++;
      return n;
    };
    const before = leavesOut();
    const f = grown(w, 50, 38);
    f.airborne = false;
    run(w, 2000);
    expect(leavesOut()).toBeLessThanOrEqual(before - 4);
  });

  it('hungry on a frozen pond, it cuts a hole in the ice and catches a fish', () => {
    const w = ground(60, 40, 3);
    fillRect(w, 0, 30, 60, 9, M.Stone);
    fillRect(w, 10, 30, 40, 8, M.Water);
    fillRect(w, 10, 29, 40, 1, M.Ice);
    for (let x = 24; x <= 36; x += 3) w.set(x, 34, M.Fish);
    const f = grown(w, 30, 28);
    f.airborne = false;
    f.hunger = HUNGRY + 100;
    const fish = w.count(M.Fish);
    for (let t = 0; t < 1200 && f.hunger > HUNGRY; t++) w.step();
    expect(f.hunger).toBeLessThan(HUNGRY);
    expect(w.count(M.Fish)).toBeLessThan(fish);
  });

  it('with snow lying about, it builds a snowman', () => {
    const w = ground(60, 40, 3);
    w.ambient = -5;
    fillRect(w, 0, 37, 60, 2, M.Snow);
    const f = grown(w, 30, 36);
    f.airborne = false;
    const tallest = (): number => {
      let best = 0;
      for (let x = 0; x < 60; x++) {
        let n = 0;
        for (let y = 20; y < 39; y++) if (w.get(x, y) === M.Snow && w.pinned[w.idx(x, y)] === 1) n++;
        best = Math.max(best, n);
      }
      return best;
    };
    run(w, 3000);
    expect(tallest()).toBeGreaterThanOrEqual(4);
  });
});

describe('figures: trees', () => {
  /** A tree: a trunk `girth` wide up from the floor, with a crown of leaves. */
  const tree = (w: World, x: number, floorY: number, height: number, girth: number): void => {
    fillRect(w, x, floorY - height, girth, height, M.Wood);
    for (let y = floorY - height - 6; y < floorY - height + 3; y++) {
      for (let dx = -6; dx < girth + 6; dx++) if (w.get(x + dx, y) === M.Empty) w.set(x + dx, y, M.Leaf);
    }
  };

  it('walks past a tree trunk to food on the far side', () => {
    const w = ground(80, 50, 3);
    tree(w, 40, 49, 14, 3);
    w.set(70, 48, M.Fruit);
    const f = grown(w, 15, 48);
    f.airborne = false;
    f.hunger = HUNGRY + 100;
    for (let t = 0; t < 1500 && f.hunger > HUNGRY; t++) w.step();
    expect(f.hunger).toBeLessThan(HUNGRY);
  });

  it('dropping on to a tall tree, it climbs down through the crown and the trunk, unhurt, and walks off', () => {
    const w = ground(80, 50, 3);
    // A crown high on a tall trunk, with a long drop beneath it.
    tree(w, 40, 49, 32, 3);
    const f = grown(w, 47, 8);
    run(w, 300);
    expect(f.health).toBe(100);
    expect(f.airborne).toBe(false);
    expect(f.y).toBe(48);
    let away = false;
    for (let t = 0; t < 2000 && !away; t++) {
      w.step();
      if (Math.abs(f.x - 41) > 12) away = true;
    }
    expect(away).toBe(true);
  });

  it('a wooden floor away from any leaves still holds it', () => {
    const w = ground(80, 50, 3);
    fillRect(w, 20, 30, 40, 1, M.Wood);
    const f = grown(w, 40, 25);
    run(w, 200);
    expect(f.airborne).toBe(false);
    expect(f.y).toBe(29);
  });
});

describe('figures: round 14', () => {
  it('a figure walking up to live wiring steps away before it gets a shock; a dead wire scares nobody', () => {
    const approach = (live: boolean) => {
      const w = ground(60, 30, 41);
      // A copper post standing up from the ground, with a battery at its foot when live.
      fillRect(w, 30, 22, 1, 7, M.Copper);
      if (live) w.set(31, 28, M.Battery);
      const f = grown(w, 24, 28);
      f.dir = 1;
      let fled = 0;
      for (let k = 0; k < 240; k++) {
        w.step();
        if (f.flee > 0) fled++;
      }
      return { fled, health: f.health };
    };
    const live = approach(true);
    expect(live.fled).toBeGreaterThan(0);
    expect(live.health).toBe(100);
    expect(approach(false).fled).toBe(0);
  });

  it('smoke round a bee calms it, so it does not sting even near honey', () => {
    const w = ground(40, 30, 21);
    const f = grown(w, 20, 28);
    fillRect(w, 25, 27, 3, 2, M.Honey);
    for (let k = 0; k < 360; k++) {
      for (let i = 0; i < w.size; i++) {
        if (w.mat[i] !== M.Bee) continue;
        const bx = i % w.width;
        const by = (i - bx) / w.width;
        if (Math.abs(bx - 20) > 2 || by < 19 || by > 28) w.setCell(i, M.Empty);
      }
      if (w.count(M.Bee) === 0) w.set(21, 23, M.Bee);
      // A smoker puffing beside the figure's head.
      for (const [x, y] of [[18, 22], [23, 22], [18, 24], [23, 24]]) if (w.get(x, y) === M.Empty) w.set(x, y, M.Smoke);
      f.x = 20;
      w.step();
    }
    expect(w.figureStings).toBe(0);
    expect(f.health).toBe(100);
  });
});
