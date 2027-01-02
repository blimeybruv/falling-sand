/**
 * Scenes: the materials in a grid, encoded compactly for saving, files and share links.
 *
 * Format, all integers little-endian:
 *   'F' 'S'  magic
 *   u8       version (1; 2 when some cells are pinned; 3 when there are figures)
 *   u16      width
 *   u16      height
 *   runs     repeated [u8 material id][varint run length], covering width * height cells row by row
 *   pins     version 2 and up: varint run lengths covering the cells again, alternately loose and
 *            pinned (powders drawn "fixed", which stay put), starting with loose
 *   figures  version 3 and up: varint count, then for each figure varints x, y (its feet), spirit,
 *            age, hunger and health
 *   settings version 4 only: u8 flags (1 open edges, 2 collapse, 4 gusty wind), then varints
 *            wind and sun (each as 100 + a hundredth part, so -1 is 0 and 1 is 200), day length,
 *            time of day, year length and time of year (frames)
 *
 * Only materials and pins are stored. Lifetimes, shades and temperatures are regenerated when the
 * scene is placed, as if every particle had just been drawn. Unknown material ids load as Empty, so
 * scenes saved by a newer version with extra materials still open. A scene with nothing pinned and
 * no figures is written as version 1, which older copies of the game can still read. The settings
 * (wind, sun, edges, collapse) are written, as version 4, only when one isn't the default; they're
 * kept apart from captureScene and applyScene (see captureSettings), so undo leaves them alone.
 */
import { addFigure } from './figures';
import { M, type MaterialId } from './ids';
import { MATERIALS } from './materials';
import type { World } from './world';

/** The newest version written; decodeScene reads every version up to it. */
const VERSION = 4;
const MAX_SIDE = 4096;

export interface Scene {
  width: number;
  height: number;
  /** One material id per cell, row by row. */
  mat: Uint8Array;
  /** 1 for a pinned cell (see World.pinned), row by row; absent when nothing is pinned. */
  pinned?: Uint8Array;
  /** The figures (see figures.ts); absent when there are none. */
  figures?: SavedFigure[];
  /** The world's settings (see captureSettings); absent when all are the defaults, or in older scenes. */
  settings?: SceneSettings;
}

/** The settings a scene file or link keeps: the Wind, Sun, Edges and Collapse controls. */
export interface SceneSettings {
  wind: number;
  gusty: boolean;
  sun: number;
  dayLength: number;
  dayClock: number;
  yearLength: number;
  yearClock: number;
  openEdges: boolean;
  collapse: boolean;
}

const DEFAULT_SETTINGS: SceneSettings = { wind: 0, gusty: false, sun: 0, dayLength: 0, dayClock: 0, yearLength: 0, yearClock: 0, openEdges: false, collapse: false };

/** The world's settings, or undefined if they're all the defaults (so nothing need be written). */
export function captureSettings(world: World): SceneSettings | undefined {
  const s: SceneSettings = {
    wind: world.gusty ? 0 : world.wind,
    gusty: world.gusty,
    sun: world.dayLength > 0 ? 0 : world.sun,
    dayLength: world.dayLength,
    dayClock: world.dayLength > 0 ? world.dayClock : 0,
    yearLength: world.yearLength,
    yearClock: world.yearLength > 0 ? world.yearClock : 0,
    openEdges: world.openEdges,
    collapse: world.collapse,
  };
  const plain = (Object.keys(s) as (keyof SceneSettings)[]).every((k) => s[k] === DEFAULT_SETTINGS[k]);
  return plain ? undefined : s;
}

/** Set the world's settings from a scene's (the defaults if it has none: an older scene, or one with none changed). */
export function applySettings(world: World, settings: SceneSettings | undefined): void {
  const s = settings ?? DEFAULT_SETTINGS;
  world.gusty = s.gusty;
  world.wind = s.gusty ? 0 : Math.max(-1, Math.min(1, s.wind));
  world.dayLength = s.dayLength;
  world.dayClock = s.dayLength > 0 ? s.dayClock % s.dayLength : 0;
  world.yearLength = s.yearLength;
  world.yearClock = s.yearLength > 0 ? s.yearClock % s.yearLength : 0;
  world.sun = Math.max(-1, Math.min(1, s.sun));
  world.openEdges = s.openEdges;
  world.collapse = s.collapse;
  world.resetAmbient();
}

/** What a scene keeps of a figure; the rest starts afresh when it's placed. */
export interface SavedFigure {
  x: number;
  y: number;
  spirit: number;
  age: number;
  hunger: number;
  health: number;
}

/** Snapshot the materials (and pins) in a world. */
export function captureScene(world: World): Scene {
  const scene: Scene = { width: world.width, height: world.height, mat: world.mat.slice() };
  if (world.pinned.includes(1)) scene.pinned = world.pinned.slice();
  if (world.figures.length > 0) {
    scene.figures = world.figures.map((f) => ({ x: f.x, y: f.y, spirit: f.spirit, age: f.age, hunger: f.hunger, health: Math.max(0, Math.round(f.health)) }));
  }
  return scene;
}

function pushVarint(out: number[], n: number): void {
  // 7 bits per byte, high bit set on all but the last byte
  while (n >= 0x80) {
    out.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  out.push(n);
}

export function encodeScene(scene: Scene): Uint8Array {
  const figures = scene.figures && scene.figures.length > 0 ? scene.figures : null;
  // Versions 3 and 4 always have a pins section (all loose, if nothing is pinned).
  const pinned = scene.pinned && scene.pinned.includes(1) ? scene.pinned : figures || scene.settings ? new Uint8Array(scene.mat.length) : null;
  const settings = scene.settings;
  const out: number[] = [0x46, 0x53, settings ? 4 : figures ? 3 : pinned ? 2 : 1];
  out.push(scene.width & 0xff, scene.width >> 8, scene.height & 0xff, scene.height >> 8);
  const { mat } = scene;
  let i = 0;
  while (i < mat.length) {
    const m = mat[i];
    let run = 1;
    while (i + run < mat.length && mat[i + run] === m) run++;
    out.push(m);
    pushVarint(out, run);
    i += run;
  }
  if (pinned) {
    let at = 0;
    let state = 0;
    while (at < pinned.length) {
      let run = 0;
      while (at + run < pinned.length && (pinned[at + run] !== 0 ? 1 : 0) === state) run++;
      pushVarint(out, run);
      at += run;
      state ^= 1;
    }
  }
  // Version 4 always has a figures section (perhaps none).
  if (figures || settings) {
    const list = figures ?? [];
    pushVarint(out, list.length);
    for (const f of list) {
      for (const n of [f.x, f.y, f.spirit, f.age, f.hunger, f.health]) pushVarint(out, Math.max(0, Math.round(n)));
    }
  }
  if (settings) {
    out.push((settings.openEdges ? 1 : 0) | (settings.collapse ? 2 : 0) | (settings.gusty ? 4 : 0));
    for (const n of [100 + settings.wind * 100, 100 + settings.sun * 100, settings.dayLength, settings.dayClock, settings.yearLength, settings.yearClock]) {
      pushVarint(out, Math.max(0, Math.round(n)));
    }
  }
  return Uint8Array.from(out);
}

/** Decode bytes from encodeScene. Throws an Error with a readable message if they aren't a scene. */
export function decodeScene(bytes: Uint8Array): Scene {
  if (bytes.length < 7 || bytes[0] !== 0x46 || bytes[1] !== 0x53) throw new Error('Not a falling-sand scene');
  const version = bytes[2];
  if (version < 1 || version > VERSION) throw new Error(`Unsupported scene version ${version}`);
  const width = bytes[3] | (bytes[4] << 8);
  const height = bytes[5] | (bytes[6] << 8);
  if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) throw new Error('Scene has an invalid size');

  const size = width * height;
  const mat = new Uint8Array(size);
  let p = 7;
  const varint = (): number => {
    let n = 0;
    let shift = 0;
    for (;;) {
      if (p >= bytes.length || shift > 28) throw new Error('Scene data is truncated');
      const b = bytes[p++];
      n |= (b & 0x7f) << shift;
      if (b < 0x80) return n;
      shift += 7;
    }
  };
  let i = 0;
  while (i < size) {
    if (p >= bytes.length) throw new Error('Scene data is truncated');
    const raw = bytes[p++];
    const m = raw < MATERIALS.length ? raw : M.Empty;
    const run = varint();
    if (run < 1 || i + run > size) throw new Error('Scene data is corrupt');
    mat.fill(m, i, i + run);
    i += run;
  }
  if (version < 2) return { width, height, mat };
  const pinned = new Uint8Array(size);
  let state = 0;
  i = 0;
  while (i < size) {
    const run = varint();
    // A zero-length run is allowed only first (a scene whose first cell is pinned).
    if ((run < 1 && i > 0) || i + run > size) throw new Error('Scene data is corrupt');
    if (state === 1) pinned.fill(1, i, i + run);
    i += run;
    state ^= 1;
  }
  const scene: Scene = { width, height, mat };
  if (pinned.includes(1)) scene.pinned = pinned;
  if (version < 3) return scene;
  const count = varint();
  if (count > 1000) throw new Error('Scene data is corrupt');
  const figures: SavedFigure[] = [];
  for (let k = 0; k < count; k++) {
    const [x, y, spirit, age, hunger, health] = [varint(), varint(), varint(), varint(), varint(), varint()];
    figures.push({ x, y, spirit, age, hunger, health });
  }
  if (figures.length > 0 || version === 3) scene.figures = figures;
  if (version < 4) return scene;
  if (p >= bytes.length) throw new Error('Scene data is truncated');
  const flags = bytes[p++];
  const [wind, sun, dayLength, dayClock, yearLength, yearClock] = [varint(), varint(), varint(), varint(), varint(), varint()];
  scene.settings = {
    wind: (wind - 100) / 100,
    gusty: (flags & 4) !== 0,
    sun: (sun - 100) / 100,
    dayLength,
    dayClock,
    yearLength,
    yearClock,
    openEdges: (flags & 1) !== 0,
    collapse: (flags & 2) !== 0,
  };
  return scene;
}

/** Ground and water, which carry on past a scene's sides in a wider world (see carryOn). */
function carries(m: MaterialId): boolean {
  const d = MATERIALS[m];
  if (m === M.Grass) return true;
  if (d.emits || d.lifetime || d.explosive || m === M.Sinkhole || m === M.Magnet) return false;
  if (d.category === 'ground') return d.kind !== 'static' || !d.conducts;
  return d.category === 'fluid' && d.kind === 'liquid';
}

/**
 * A scene opened in a wider world: carry the ground and water at its sides on to the walls, or it
 * would stand there as an island, its banks slumping and its sea pouring away. Only what stands on
 * the floor there carries on, up to the first gap; a creature or a plant in it becomes what's under it.
 */
function carryOn(world: World, ox: number, width: number): void {
  for (const right of [false, true]) {
    const from = right ? ox + width - 1 : ox;
    const x0 = right ? from + 1 : 0;
    const x1 = right ? world.width : ox;
    let fill: MaterialId = M.Empty;
    for (let y = world.height - 1; y >= 0; y--) {
      const i = y * world.width + from;
      const m = world.mat[i] as MaterialId;
      if (m === M.Empty || MATERIALS[m].kind === 'gas') break;
      if (carries(m)) fill = m;
      if (fill === M.Empty) break;
      for (let x = x0; x < x1; x++) {
        const k = y * world.width + x;
        world.setCell(k, fill);
        if (fill === m) world.pinned[k] = world.pinned[i];
      }
    }
  }
}

/**
 * Replace the world's contents with a scene. If the sizes differ, the scene is centred horizontally
 * and sits on the floor: in a wider world its ground and water carry on to the walls, and anything
 * that doesn't fit is cropped. Returns whether anything was.
 */
export function applyScene(world: World, scene: Scene): boolean {
  world.clear();
  let cut = false;
  const ox = Math.floor((world.width - scene.width) / 2);
  const oy = world.height - scene.height;
  for (let y = 0; y < scene.height; y++) {
    const wy = y + oy;
    for (let x = 0; x < scene.width; x++) {
      const wx = x + ox;
      const m = scene.mat[y * scene.width + x];
      if (m === M.Empty) continue;
      if (wy < 0 || wx < 0 || wx >= world.width) {
        cut = true;
        continue;
      }
      const i = wy * world.width + wx;
      world.setCell(i, m as MaterialId);
      if (scene.pinned && scene.pinned[y * scene.width + x] !== 0 && world.canPin(m as MaterialId)) world.pinned[i] = 1;
    }
  }
  if (ox > 0) carryOn(world, ox, scene.width);
  for (const s of scene.figures ?? []) {
    const wx = s.x + ox;
    const wy = s.y + oy;
    if (wx < 0 || wx >= world.width || wy < 0 || wy >= world.height) continue;
    const f = addFigure(world, wx, wy, s.spirit);
    if (!f) break;
    f.age = s.age;
    f.hunger = s.hunger;
    f.health = Math.min(100, s.health);
  }
  return cut;
}
