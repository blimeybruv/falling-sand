/**
 * The undo list's discard (a pinch's first finger), the autosave (a scene kept when the page is
 * hidden or closed) and the drawing choices kept between visits. No DOM needed: localStorage is
 * stood in for by a Map.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { M, World } from '../sim';
import { History } from './history';
import { autosave, restoreAutosave } from './scenes';
import { loadTools, saveTools } from './progress';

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
    expect(restoreAutosave(new World(60, 40, 2))).toEqual({ example: true });
    autosave(a);
    expect(restoreAutosave(new World(60, 40, 2))).toEqual({ example: false });
  });

  it('brings the scene back next time', () => {
    const a = new World(60, 40, 1);
    a.paint(20, 35, 4, M.Stone);
    a.paint(40, 30, 3, M.Water);
    autosave(a);
    const b = new World(60, 40, 2);
    expect(restoreAutosave(b)).toEqual({ example: false });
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
