import { describe, expect, it } from 'vitest';
import { addFigure, GOALS, Goals, M, SPIRIT_PER_FIGURE, World, type MaterialId } from './index';

function fill(w: World, x0: number, y0: number, wd: number, ht: number, m: MaterialId): void {
  for (let y = y0; y < y0 + ht; y++) for (let x = x0; x < x0 + wd; x++) w.set(x, y, m);
}

/** A world in which goal `id` has been met. */
function meeting(id: string): World {
  const w = new World(60, 40, 1);
  switch (id) {
    case 'forest':
      fill(w, 0, 35, 60, 5, M.Earth);
      for (let x = 5; x < 60; x += 10) fill(w, x, 25, 1, 10, M.Wood);
      break;
    case 'boil':
      w.created[M.Steam] = 1500;
      break;
    case 'glass':
      w.created[M.Glass] = 100;
      break;
    case 'storm':
      w.totals.strikes = 3;
      break;
    case 'blast':
      w.totals.blasts = 20;
      break;
    case 'land':
      w.created[M.Basalt] = 150;
      break;
    case 'food':
      for (let x = 0; x < 8; x++) w.set(x * 2, 30, M.Fish);
      w.set(30, 5, M.Seagull);
      break;
    case 'night':
      w.set(10, 5, M.Owl);
      w.set(20, 5, M.Bat);
      break;
    case 'glacier':
      w.created[M.Ice] = 30;
      fill(w, 0, 30, 60, 1, M.Snow);
      break;
    case 'salt':
      w.created[M.Salt] = 50;
      break;
    case 'glow':
      for (let x = 0; x < 6; x++) w.set(x * 3, 10, M.GlowWorm);
      break;
    case 'anomaly':
      w.created[M.ColdSun] = 1;
      break;
    case 'eldritch':
      w.created[M.Hush] = 1;
      break;
    case 'worldtree':
      w.set(30, 1, M.Worldwood);
      break;
    case 'figure':
      addFigure(w, 30, 38, SPIRIT_PER_FIGURE);
      break;
    case 'family':
      for (let x = 10; x < 40; x += 10) addFigure(w, x, 38, SPIRIT_PER_FIGURE);
      break;
    default:
      throw new Error(`no test world for goal ${id}`);
  }
  return w;
}

describe('goals', () => {
  it('no goal is met in an empty world, and each is met when it should be', () => {
    const empty = new World(60, 40, 1);
    for (const g of GOALS) {
      expect(g.done(empty), g.id).toBe(false);
      expect(g.done(meeting(g.id)), g.id).toBe(true);
    }
  });

  it('painting the answer with the brush does not count for what has to be made', () => {
    const w = new World(60, 40, 1);
    w.paint(30, 20, 6, M.Basalt);
    w.paint(10, 10, 4, M.Glass);
    for (const id of ['land', 'glass']) expect(GOALS.find((g) => g.id === id)!.done(w)).toBe(false);
  });

  it('a forest needs five separate trees standing in soil, not one thick trunk', () => {
    const w = new World(60, 40, 1);
    fill(w, 0, 35, 60, 5, M.Earth);
    fill(w, 20, 25, 6, 10, M.Wood);
    expect(GOALS.find((g) => g.id === 'forest')!.done(w)).toBe(false);
  });

  it('remembers what has been met, reports each goal once, and ignores unknown saved ids', () => {
    const goals = new Goals(['blast', 'nonsense']);
    expect(goals.met.has('blast')).toBe(true);
    expect(goals.met.has('nonsense')).toBe(false);
    const w = new World(60, 40, 1);
    w.totals.blasts = 50;
    w.totals.strikes = 5;
    expect(goals.check(w).map((g) => g.id)).toEqual(['storm']);
    expect(goals.check(w)).toEqual([]);
    expect(goals.toJSON().sort()).toEqual(['blast', 'storm']);
    goals.reset();
    expect(goals.met.size).toBe(0);
  });

  it('the world counts its explosions and lightning strikes', () => {
    const w = new World(40, 40, 2);
    w.explode(20, 20, 3);
    w.explode(10, 10, 3);
    expect(w.totals.blasts).toBe(2);
  });
});

describe('goal progress (for the journal)', () => {
  const goal = (id: string) => GOALS.find((g) => g.id === id)!;

  it('counts towards a goal, and never past it', () => {
    const w = new World(60, 40, 1);
    w.created[M.Glass] = 37;
    expect(goal('glass').progress!(w)).toBe('37 / 100');
    w.created[M.Steam] = 2400;
    expect(goal('boil').progress!(w)).toBe('1,500 / 1,500');
  });

  it('says what each part of a two-part goal still needs', () => {
    const w = new World(60, 40, 1);
    fill(w, 0, 30, 60, 10, M.Water);
    for (let x = 2; x < 20; x += 6) w.set(x, 34, M.Fish);
    expect(goal('food').progress!(w)).toBe('3 / 8 fish, 0 / 1 seagull');
    fill(w, 0, 20, 2, 3, M.Earth);
    for (let x = 5; x < 30; x += 10) fill(w, x, 22, 1, 8, M.Wood);
    expect(goal('forest').progress!(w)).toMatch(/^[0-5] \/ 5 trees$/);
  });

  it('is given for every count-based goal', () => {
    for (const id of ['forest', 'boil', 'glass', 'storm', 'blast', 'land', 'food', 'night', 'glacier', 'salt', 'glow', 'worldtree', 'figure', 'family']) {
      expect(goal(id).progress, id).toBeTypeOf('function');
    }
  });

  it('tells how high the tallest worldtree has grown, and nothing before there is one', () => {
    const w = new World(60, 40, 1);
    expect(goal('worldtree').progress!(w)).toBe('');
    fill(w, 30, 22, 1, 18, M.Worldwood); // 18 of the 36 rows it must climb
    expect(goal('worldtree').progress!(w)).toBe('50% of the way');
    expect(goal('worldtree').done(w)).toBe(false);
    fill(w, 30, 2, 1, 20, M.Worldwood);
    expect(goal('worldtree').done(w)).toBe(true);
  });

  it('counts the most spirit gathered in one place, not spirit spread about', () => {
    const w = new World(60, 40, 1);
    for (let x = 2; x < 60; x += 8) w.set(x, 5, M.Spirit); // scattered: one apiece
    expect(goal('figure').progress!(w)).toBe(`1 / ${SPIRIT_PER_FIGURE} spirit together`);
    fill(w, 20, 30, 3, 3, M.Spirit); // nine in a clump
    expect(goal('figure').progress!(w)).toBe(`9 / ${SPIRIT_PER_FIGURE} spirit together`);
  });
});
