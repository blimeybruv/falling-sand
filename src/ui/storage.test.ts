/**
 * The undo list's discard (a pinch's first finger), the autosave (a scene kept when the page is
 * hidden or closed) and the drawing choices kept between visits. No DOM needed: localStorage is
 * stood in for by a Map.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { M, MATERIALS, PALETTE, World } from '../sim';
import { History } from './history';
import { autosave, restoreAutosave } from './scenes';
import { loadDiscovery, loadGoals, loadRun, loadTools, resetProgress, saveDiscovery, saveGoals, saveRun, saveTools, takeProgress } from './progress';
import { findMaterials } from './words';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  };
});
afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

function count(w: World, m: number): number {
  let n = 0;
  for (let i = 0; i < w.size; i++) if (w.mat[i] === m) n++;
  return n;
}

describe('History.discard (a pinch that began as a stroke)', () => {
  it('puts the grid back without leaving anything to undo or redo', () => {
    const w = new World(40, 30, 1);
    const h = new History(w);
    w.paint(10, 28, 3, M.Stone);
    h.push();
    w.paint(20, 10, 3, M.Sand); // the first finger's dab
    h.discard(true);
    expect(count(w, M.Sand)).toBe(0);
    expect(count(w, M.Stone)).toBeGreaterThan(0);
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
  });

  it('can drop just the snapshot, for a shape that drew nothing yet', () => {
    const w = new World(40, 30, 1);
    const h = new History(w);
    h.push();
    w.paint(20, 10, 3, M.Sand);
    h.discard(false);
    expect(count(w, M.Sand)).toBeGreaterThan(0);
    expect(h.canUndo).toBe(false);
  });
});

describe('History and the example flag', () => {
  it('undo and redo carry whether the grid held an example scene', () => {
    const w = new World(40, 30, 1);
    const flag = { example: false };
    const h = new History(w, { get: () => flag.example, set: (v) => (flag.example = v) });
    w.paint(10, 28, 3, M.Stone); // the player's own scene
    h.push(); // loading an example
    w.clear();
    w.paint(20, 20, 4, M.Water);
    flag.example = true;
    h.undo();
    expect(flag.example).toBe(false);
    expect(count(w, M.Stone)).toBeGreaterThan(0);
    h.redo();
    expect(flag.example).toBe(true);
    expect(count(w, M.Water)).toBeGreaterThan(0);
  });
});

describe('autosave', () => {
  it('remembers that the scene was an example, so goals still rest', () => {
    const a = new World(60, 40, 1);
    a.paint(20, 35, 4, M.Stone);
    autosave(a, true);
    expect(restoreAutosave(new World(60, 40, 2))).toEqual({ cut: false, example: true });
    autosave(a);
    expect(restoreAutosave(new World(60, 40, 2))).toEqual({ cut: false, example: false });
  });

  it('brings the scene back next time', () => {
    const a = new World(60, 40, 1);
    a.paint(20, 35, 4, M.Stone);
    a.paint(40, 30, 3, M.Water);
    autosave(a);
    const b = new World(60, 40, 2);
    expect(restoreAutosave(b)).toEqual({ cut: false, example: false });
    expect(Array.from(b.mat)).toEqual(Array.from(a.mat));
  });

  it('keeps nothing for an empty grid, and restores nothing when there is nothing', () => {
    const a = new World(60, 40, 1);
    a.paint(20, 35, 4, M.Stone);
    autosave(a);
    a.clear();
    autosave(a);
    expect(store.has('falling-sand.autosave')).toBe(false);
    expect(restoreAutosave(new World(60, 40, 2))).toBeNull();
  });

  it('ignores a damaged autosave', () => {
    store.set('falling-sand.autosave', 'rnot-a-scene!');
    const w = new World(60, 40, 2);
    expect(restoreAutosave(w)).toBeNull();
    expect(count(w, M.Empty)).toBe(w.size);
  });
});

describe('drawing choices kept between visits', () => {
  it('come back as they were', () => {
    saveTools({ tool: M.Water, drawTool: 'circle', fill: true, brush: 9 });
    expect(loadTools()).toEqual({ tool: M.Water, drawTool: 'circle', fill: true, brush: 9 });
  });

  it('leave out anything odd, which then takes its default', () => {
    store.set('falling-sand.tools', JSON.stringify({ tool: 9999, drawTool: 'spray', fill: 'yes', brush: 99 }));
    expect(loadTools()).toEqual({});
    store.set('falling-sand.tools', '{oops');
    expect(loadTools()).toEqual({});
  });
});

describe('undo and the switches', () => {
  it('undoing opening the edges puts the scene back and the walls with it, and redo opens them again', () => {
    const w = new World(40, 30, 1);
    const h = new History(w);
    w.paint(20, 20, 8, M.Sand);
    const before = count(w, M.Sand);
    h.push(true);
    w.openEdges = true;
    for (let f = 0; f < 600; f++) w.step();
    expect(count(w, M.Sand)).toBe(0);
    h.undo();
    expect(count(w, M.Sand)).toBe(before);
    expect(w.openEdges).toBe(false);
    h.redo();
    expect(w.openEdges).toBe(true);
    expect(count(w, M.Sand)).toBe(0);
  });

  it('undoing a stroke leaves them alone', () => {
    const w = new World(40, 30, 1);
    const h = new History(w);
    h.push();
    w.paint(20, 20, 3, M.Stone);
    w.collapse = true;
    h.undo();
    expect(w.collapse).toBe(true);
  });
});

describe('progress with the game open in two tabs', () => {
  it('keeps what both tabs found', () => {
    const a = loadDiscovery();
    const b = loadDiscovery();
    a.merge([M.Mud]);
    saveDiscovery(a);
    b.merge([M.Glass]);
    saveDiscovery(b);
    const later = loadDiscovery();
    expect(later.isUnlocked(M.Mud)).toBe(true);
    expect(later.isUnlocked(M.Glass)).toBe(true);
    const g = loadGoals();
    const h = loadGoals();
    g.merge(['forest']);
    saveGoals(g);
    h.merge(['boil']);
    saveGoals(h);
    expect([...loadGoals().met].sort()).toEqual(['boil', 'forest']);
  });

  it('a find in one shows in the other, and a reset in one resets both for good', () => {
    const a = loadDiscovery();
    const b = loadDiscovery();
    const ga = loadGoals();
    const gb = loadGoals();
    const tell = (key: string): string | null => takeProgress(b, gb, key, store.get(key) ?? null);
    a.merge([M.Mud]);
    saveDiscovery(a);
    ga.merge(['forest']);
    saveGoals(ga);
    expect(tell('falling-sand.discovered')).toBe('merged');
    expect(tell('falling-sand.goals')).toBe('merged');
    expect(b.isUnlocked(M.Mud)).toBe(true);
    resetProgress(a, ga);
    expect(tell('falling-sand.discovered')).toBe('reset');
    expect(tell('falling-sand.goals')).toBe('reset');
    b.merge([M.Glass]);
    saveDiscovery(b);
    expect(loadDiscovery().isUnlocked(M.Mud)).toBe(false);
    expect(loadDiscovery().isUnlocked(M.Glass)).toBe(true);
    expect(loadGoals().met.size).toBe(0);
    expect(takeProgress(b, gb, 'falling-sand.scene', 'x')).toBe(null);
  });
});

describe('a scene left paused', () => {
  it('comes back paused, at its speed; anything odd means running at 1×', () => {
    saveRun({ paused: true, speed: 0.25 });
    expect(loadRun()).toEqual({ paused: true, speed: 0.25 });
    store.set('falling-sand.run', '{"paused":"yes","speed":99}');
    expect(loadRun()).toEqual({ paused: false, speed: 1 });
    store.set('falling-sand.run', 'nonsense');
    expect(loadRun()).toEqual({ paused: false, speed: 1 });
  });
});

describe('the find box', () => {
  const all = PALETTE.map((d) => d.id);
  const names = (typed: string): string[] => [...findMaterials(typed, all)].map((id) => MATERIALS[id].name);

  it('finds by name, by everyday words, and failing those by description', () => {
    expect(names('birds').sort()).toEqual(['Crow', 'Owl', 'Seagull']);
    expect(names('tnt')).toContain('Dynamite');
    expect(names('dirt')).toContain('Earth');
    expect(names('metal')).toEqual(expect.arrayContaining(['Iron', 'Copper', 'Bimetal strip']));
    expect(names('soil')).toContain('Loam');
    expect(names('glue')).toEqual([]);
  });

  it('a name still finds just that: no descriptions, and no words from a letter or two', () => {
    expect(names('sand').every((n) => n.toLowerCase().includes('sand'))).toBe(true);
    expect(names('ra').every((n) => n.toLowerCase().includes('ra'))).toBe(true);
  });

  it('gives away nothing it is not given', () => {
    expect(findMaterials('bird', [M.Sand, M.Water]).size).toBe(0);
  });
});
