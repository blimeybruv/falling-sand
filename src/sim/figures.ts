/**
 * Figures: tiny humanoids, the one thing in the game that isn't cells. A figure is a few numbers
 * (a column, the row its feet are in, velocities, needs), not a material, so the sand falls through
 * where it stands and the renderer draws it over the grid. It acts on the world only through World
 * methods and draws its luck from world.rng, so tests stay deterministic.
 *
 * Life cycle: where enough Spirit gathers, a figure emerges and the spirit is gone; the figure holds
 * it, and gives it back when it dies (of old age, hunger, a fall, fire, a blast, drowning...). Two
 * well-fed figures together, with spare spirit nearby, make a third. So the spirit on the map bounds
 * how many can exist, and MAX_FIGURES caps them anyway.
 *
 * Bees guard their honey: a bee touching a figure near honey now and then stings it.
 *
 * What a figure does, roughly in order of urgency: flees fire, lava and acid; comes up for air;
 * eats when hungry (fruit, honey, mushrooms, sweets), walking to food it can see and digging through
 * soft ground or piling what it dug into steps to reach it; plants a seed it kept from a fruit,
 * on soil near water; seeks out a partner when well fed; otherwise wanders. Strong experiences give
 * off loosh: gold for good, violet for bad.
 */
import { LOOSH_GOOD } from './behaviours';
import { M, type MaterialId } from './ids';
import { MATERIALS } from './materials';
import type { World } from './world';

/** At most this many figures at once. */
export const MAX_FIGURES = 16;
/** Spirit that gathers into one figure (and that a figure gives back when it dies). */
export const SPIRIT_PER_FIGURE = 12;
/**
 * A grown figure is this many cells tall and three wide (five as drawn, with its arms); a child is
 * five tall and one wide (three as drawn).
 */
export const FIGURE_HEIGHT = 8;
const CHILD_HEIGHT = 5;

/** Frames before a new figure is grown (drawn full height, and able to have a child). */
export const GROWN_AT = 2400;
/** Hunger (frames since a meal, roughly) at which it goes looking for food. */
export const HUNGRY = 2400;
/** Hunger past which it starts to weaken. */
export const STARVING = 6000;
/** Hunger a meal takes away. */
const MEAL = 3000;
/** Hunger below which it's well fed (and can have a child). */
const WELL_FED = 1800;
/** A figure lives this long, give or take, before dying of old age. */
const LIFESPAN: readonly [number, number] = [18000, 24000];
/** For this long after emerging, a figure drifts down gently, as the spirit did, and can't be hurt by landing. */
const EMERGING = 300;
/** Breath held under water, in frames. */
const BREATH = 240;

/** How far gathered spirit counts towards one figure emerging. */
const GATHER_RADIUS = 5;
/** How far spare spirit counts towards two figures having a child. */
const SPARE_RADIUS = 24;
/** How often (in frames) emergence and children are checked. */
const SCAN_EVERY = 30;
/** How often a figure decides what to do. */
const THINK_EVERY = 12;
/** Frames per step walking (and when fleeing). */
const WALK_EVERY = 4;
const FLEE_EVERY = 2;

const GRAVITY = 0.15;
const MAX_FALL = 3;
/** Landing faster than this hurts (about a six-cell drop), more the faster. */
const FALL_HURT = 1.4;

export interface Figure {
  /** Column, and the row its feet are in. */
  x: number;
  y: number;
  /** Velocity while airborne, in cells per frame, and the fraction of a cell moved so far. */
  vx: number;
  vy: number;
  fx: number;
  fy: number;
  airborne: boolean;
  /** Which way it's walking (-1, 0 to stand, 1), and frames left fleeing. */
  dir: number;
  flee: number;
  /** 0..100. */
  health: number;
  hunger: number;
  age: number;
  lifespan: number;
  breath: number;
  /** Spirit it holds, returned when it dies. */
  spirit: number;
  /** A cell of material it's carrying (dug earth, a seed), or Empty. */
  carrying: MaterialId;
  /** Frames until it can have another child, feel bad again, and so on. */
  childCooldown: number;
  hurtCooldown: number;
  /** Frames it shows as hurt (the renderer tints it). */
  hurt: number;
  /** Set when it's going somewhere on purpose (food, a partner), so it digs and builds on the way. */
  purpose: boolean;
  /** For the renderer: a stable number per figure (its colours) and walking steps taken. */
  serial: number;
  steps: number;
  /** Cells left to slide on ice, and which way. */
  slide: number;
  slideDir: number;
}

const kindOf = MATERIALS.map((d) => d.kind);
/** A lookup table by material id: 1 for each listed material. */
function table(ids: readonly MaterialId[]): Uint8Array {
  return Uint8Array.from(MATERIALS, (d) => (ids.includes(d.id) ? 1 : 0));
}
const isLiquidM = Uint8Array.from(MATERIALS, (d) => (d.kind === 'liquid' ? 1 : 0));
/** Small things a figure walks through rather than into: creatures, and passing sparks of electricity. */
const PASSABLE = table([
  M.Bee, M.Firefly, M.Seagull, M.Crow, M.Owl, M.Bat, M.GlowWorm, M.Fish, M.Eel, M.Ant, M.Termite, M.Snail, M.Earthworm,
  M.Lightning, M.BallLightning, M.Corona, M.Spark, M.Sprite,
]);
/** Things a figure won't touch: they burn, scald or dissolve it. */
const HURTS = table([M.Fire, M.Lava, M.Acid, M.Plasma, M.Lightning, M.BallLightning, M.MoltenIron, M.MoltenGlass, M.MoltenCopper, M.Napalm]);
/** Things that blow up: a lit one sends figures running from further off than ordinary fire. */
const EXPLOSIVE = Uint8Array.from(MATERIALS, (d) => (d.explosive ? 1 : 0));
/** The chance a frame that thin ice under a grown figure gives way. */
const THIN_ICE_GIVES = 0.03;
/** How far a figure spots a lit fuse (either side, and up or down), and how long it runs. */
const FUSE_SEEN = 24;
const FUSE_FLEE = 120;
/** A blast heard within this many times its radius (plus a little) startles a figure into running. */
const BLAST_HEARD = 5;
const BLAST_FLEE = 90;

/** Air colder than this, and a figure feels the cold: it looks for warmth. */
export const FEELS_COLD = 4;
/** Warm enough to huddle by, how far it looks for it, and how near it gets (it keeps clear of fire). */
const WARM = 35;
const WARMTH_SEEN = 30;
const HUDDLE = 3;
/** Ice it slides on, and how far it slides. */
const SLIPPERY = table([M.Ice, M.ThinIce, M.Icicle]);
const SKID = 3;

/** What it eats. */
const FOOD = table([M.Fruit, M.Honey, M.Mushroom, M.Sugar, M.Caramel, M.Toffee, M.Popcorn, M.CandyFloss, M.Honeydew, M.Fish]);
/** Ground it plants seeds in. */
const SOIL = table([M.Earth, M.Loam, M.Grass, M.Compost, M.Fertiliser, M.Mud]);
/** Soft ground it can dig: loose powders that are neither hot, harmful nor explosive. */
const DIGGABLE = Uint8Array.from(MATERIALS, (d) => (d.kind === 'powder' && !d.explosive && !HURTS[d.id] && d.flammability < 0.5 ? 1 : 0));

function height(f: Figure): number {
  return f.age < GROWN_AT ? CHILD_HEIGHT : FIGURE_HEIGHT;
}

/** How many columns its body reaches either side of its own: 1 grown (three wide), 0 as a child. */
function half(f: Figure): number {
  return f.age < GROWN_AT ? 0 : 1;
}

function solid(w: World, x: number, y: number): boolean {
  if (x < 0 || x >= w.width || y >= w.height) return true;
  if (y < 0) return false;
  const m = w.mat[y * w.width + x];
  const k = kindOf[m];
  return (k === 'static' || k === 'powder') && PASSABLE[m] === 0;
}

/** Whether anything solid lies in row y across columns x - hw to x + hw. */
function row(w: World, x: number, y: number, hw: number): boolean {
  for (let c = x - hw; c <= x + hw; c++) if (solid(w, c, y)) return true;
  return false;
}

function liquid(w: World, x: number, y: number): boolean {
  return w.inBounds(x, y) && isLiquidM[w.mat[y * w.width + x]] === 1;
}

/** Whether a body h tall and 2 * hw + 1 wide could stand with its feet at (x, y). */
function bodyFree(w: World, x: number, y: number, h: number, hw: number): boolean {
  for (let k = 0; k < h; k++) if (row(w, x, y - k, hw)) return false;
  return true;
}

/** Create a figure with its feet at (x, y) holding `spirit`. Returns it, or null at the cap. */
export function addFigure(w: World, x: number, y: number, spirit: number): Figure | null {
  if (w.figures.length >= MAX_FIGURES) return null;
  const f: Figure = {
    x: Math.max(0, Math.min(w.width - 1, x)),
    y: Math.max(0, Math.min(w.height - 1, y)),
    vx: 0,
    vy: 0,
    fx: 0,
    fy: 0,
    airborne: true,
    dir: w.rng.chance(0.5) ? 1 : -1,
    flee: 0,
    health: 100,
    hunger: 0,
    age: 0,
    lifespan: w.rng.int(LIFESPAN[0], LIFESPAN[1]),
    breath: BREATH,
    spirit,
    carrying: M.Empty,
    childCooldown: GROWN_AT,
    hurtCooldown: 0,
    hurt: 0,
    purpose: false,
    serial: w.figureSerial++,
    steps: 0,
    slide: 0,
    slideDir: 0,
  };
  w.figures.push(f);
  return f;
}

/** The figure drawn over cell (x, y), if any (a grown one is five wide as drawn, a child three). */
export function figureAt(w: World, x: number, y: number): Figure | null {
  for (const f of w.figures) {
    if (Math.abs(x - f.x) <= half(f) + 1 && y <= f.y && y > f.y - height(f)) return f;
  }
  return null;
}

/** Remove every figure whose body touches the disc (the eraser). Its spirit goes with it. */
export function eraseFigures(w: World, cx: number, cy: number, r: number): void {
  const r2 = r * r + r;
  for (let k = w.figures.length - 1; k >= 0; k--) {
    const f = w.figures[k];
    const h = height(f);
    for (let dy = 0; dy < h; dy++) {
      const dx = f.x - cx;
      const ddy = f.y - dy - cy;
      if (dx * dx + ddy * ddy <= r2) {
        w.figures.splice(k, 1);
        break;
      }
    }
  }
}

/** Advance every figure one frame. Called by World.step(), inside the step. */
export function updateFigures(w: World): void {
  if (w.frame % SCAN_EVERY === 0) scan(w);
  for (let k = w.figures.length - 1; k >= 0; k--) {
    const f = w.figures[k];
    live(w, f);
    if (f.health <= 0 || f.age >= f.lifespan) die(w, k);
  }
}

// ---------------------------------------------------------------- emergence and children

/** Spirit cells found by the last scan (reused, so a scan allocates nothing once warm). */
const spiritCells: number[] = [];
const MAX_SPIRIT_SCAN = 400;

function scan(w: World): void {
  spiritCells.length = 0;
  const { mat, size } = w;
  for (let i = 0; i < size && spiritCells.length < MAX_SPIRIT_SCAN; i++) if (mat[i] === M.Spirit) spiritCells.push(i);
  if (spiritCells.length < SPIRIT_PER_FIGURE || w.figures.length >= MAX_FIGURES) return;
  const width = w.width;

  // Two grown, well-fed, healthy figures side by side, with spare spirit near them: a child.
  const figs = w.figures;
  for (let a = 0; a < figs.length; a++) {
    const p = figs[a];
    if (!ready(p)) continue;
    for (let b = a + 1; b < figs.length; b++) {
      const q = figs[b];
      if (!ready(q) || Math.abs(p.x - q.x) > 3 || Math.abs(p.y - q.y) > 2) continue;
      const cx = (p.x + q.x) >> 1;
      const cy = Math.min(p.y, q.y);
      if (!takeSpirit(w, cx, cy - 2, SPARE_RADIUS)) continue;
      const child = addFigure(w, cx, cy, SPIRIT_PER_FIGURE);
      if (!child) return;
      p.childCooldown = q.childCooldown = 4 * GROWN_AT;
      emitLoosh(w, p, true, 3);
      emitLoosh(w, q, true, 3);
      return;
    }
  }

  // Spirit gathered close: a figure emerges from it.
  for (const s of spiritCells) {
    const sx = s % width;
    const sy = (s - sx) / width;
    let near = 0;
    for (const t of spiritCells) {
      const dx = (t % width) - sx;
      const dy = ((t - (t % width)) / width) - sy;
      if (dx * dx + dy * dy <= GATHER_RADIUS * GATHER_RADIUS) near++;
    }
    if (near < SPIRIT_PER_FIGURE) continue;
    if (!takeSpirit(w, sx, sy, GATHER_RADIUS)) continue;
    const f = addFigure(w, sx, Math.min(w.height - 1, sy + 2), SPIRIT_PER_FIGURE);
    if (f) emitLoosh(w, f, true, 2);
    return;
  }
}

function ready(f: Figure): boolean {
  return f.age >= GROWN_AT && f.childCooldown <= 0 && f.hunger < WELL_FED && f.health > 60 && !f.airborne;
}

/** Remove the SPIRIT_PER_FIGURE spirit cells nearest (x, y), if that many lie within r. */
function takeSpirit(w: World, x: number, y: number, r: number): boolean {
  const width = w.width;
  const near: [number, number][] = [];
  for (const s of spiritCells) {
    if (w.mat[s] !== M.Spirit) continue;
    const dx = (s % width) - x;
    const dy = ((s - (s % width)) / width) - y;
    const d = dx * dx + dy * dy;
    if (d <= r * r) near.push([d, s]);
  }
  if (near.length < SPIRIT_PER_FIGURE) return false;
  near.sort((a, b) => a[0] - b[0]);
  for (let k = 0; k < SPIRIT_PER_FIGURE; k++) w.setCell(near[k][1], M.Empty);
  return true;
}

// ---------------------------------------------------------------- one figure, one frame

function live(w: World, f: Figure): void {
  f.age++;
  f.hunger++;
  if (f.childCooldown > 0) f.childCooldown--;
  if (f.hurtCooldown > 0) f.hurtCooldown--;
  if (f.hurt > 0) f.hurt--;
  const h = height(f);
  const hw = half(f);
  feel(w, f, h);
  if (f.health <= 0) return;
  unstick(w, f, h, hw);
  if (f.airborne) {
    fly(w, f, h, hw);
    return;
  }
  const headWet = liquid(w, f.x, f.y - h + 1);
  const waistWet = liquid(w, f.x, f.y - (h >> 1));
  if (headWet) {
    // Under water: swim up for air.
    if (w.frame % 3 === 0 && !row(w, f.x, f.y - h, hw)) f.y--;
    return;
  }
  if (!waistWet && !row(w, f.x, f.y + 1, hw)) {
    f.airborne = true;
    f.vx = f.vy = f.fx = f.fy = 0;
    return;
  }
  if (f.flee > 0) f.flee--;
  // A grown figure standing on thin ice now and then breaks through it.
  if (hw > 0 && f.y + 1 < w.height && w.rng.chance(THIN_ICE_GIVES)) {
    const under = (f.y + 1) * w.width + f.x;
    if (w.mat[under] === M.ThinIce) {
      w.transform(under, M.Water);
      w.noise.cracks++;
      emitLoosh(w, f, false, 1);
    }
  }
  // Standing on a running conveyor, it's carried along.
  if (f.y + 1 < w.height && w.frame % 3 === 0) {
    const under = (f.y + 1) * w.width + f.x;
    if (w.mat[under] === M.Conveyor && w.life[under] > 0 && w.vel[under] !== 0) {
      const d = w.vel[under] === 1 ? 1 : -1;
      if (bodyFree(w, f.x + d, f.y, h, hw)) f.x += d;
    }
  }
  if (w.frame % THINK_EVERY === (f.serial % THINK_EVERY)) think(w, f, h);
  const every = f.flee > 0 ? FLEE_EVERY : waistWet ? WALK_EVERY * 2 : WALK_EVERY;
  if (f.dir !== 0 && w.frame % every === 0) walk(w, f, h, hw);
  else if (f.slide > 0 && w.frame % 2 === 0) skid(w, f, h, hw);
}

/** Chance a frame that a bee touching a figure near honey stings it. */
const STING_CHANCE = 0.08;
/** How near honey a figure has to be for the bees to take offence. */
const HONEY_GUARDED = 8;
/** What a sting takes from a figure's health. */
const STING = 4;
const HONEY = table([M.Honey]);

/**
 * A bee sting: it smarts (a little health) and gives off a wisp of violet loosh, every time. The
 * bee (at cell `bee`) dies of it, as a honeybee does after stinging.
 */
function sting(w: World, f: Figure, bee: number): void {
  w.setCell(bee, M.Empty);
  f.health -= STING;
  f.hurt = 8;
  emitLoosh(w, f, false, 1);
  w.figureStings++;
}

/** Sliding on ice: a cell on in the way it was going, while there's ice under it and room ahead. */
function skid(w: World, f: Figure, h: number, hw: number): void {
  const under = f.y + 1 < w.height ? w.mat[(f.y + 1) * w.width + f.x] : 0;
  if (!SLIPPERY[under] || !bodyFree(w, f.x + f.slideDir, f.y, h, hw)) {
    f.slide = 0;
    return;
  }
  f.x += f.slideDir;
  f.slide--;
}

/** Hurt the figure, and now and then feel it as bad loosh. */
function harm(w: World, f: Figure, amount: number): void {
  f.health -= amount;
  f.hurt = 8;
  if (f.hurtCooldown === 0) {
    f.hurtCooldown = 30;
    emitLoosh(w, f, false, 1);
  }
}

/** What the world is doing to it: heat, fire, shocks, blasts, water, hunger. */
function feel(w: World, f: Figure, h: number): void {
  const temp = w.temp;
  const { width } = w;
  let burnt = false;
  let shocked = false;
  let bee = -1;
  const hw = half(f);
  for (let k = -1; k <= h; k++) {
    const y = f.y - k;
    if (y < 0 || y >= w.height) continue;
    for (let dx = -hw - 1; dx <= hw + 1; dx++) {
      const x = f.x + dx;
      if (x < 0 || x >= width) continue;
      const i = y * width + x;
      const m = w.mat[i];
      const inside = dx >= -hw && dx <= hw && k >= 0 && k < h;
      if (inside && (HURTS[m] || w.burn[i] > 0)) burnt = true;
      else if (!inside && k >= 0 && k < h && m === M.Lava) burnt = true;
      // (A conveyor's rubber belt is insulated: riding one is safe.)
      if (w.pulseAt(i) && m !== M.Conveyor) shocked = true;
      if (m === M.Bee) bee = i;
    }
  }
  if (burnt) harm(w, f, 3);
  if (shocked) harm(w, f, 12);
  // Bees guard their honey: one touching a figure near honey now and then stings it.
  if (bee >= 0 && w.rng.chance(STING_CHANCE) && nearest(w, f, HONEY_GUARDED, h + 4, 4, HONEY, false) >= 0) sting(w, f, bee);
  const t = temp[Math.max(0, f.y - (h >> 1)) * width + f.x];
  if (t > 70) harm(w, f, (t - 70) * 0.02);
  else if (t < -15) harm(w, f, 0.05);
  // Blasts this frame: thrown, and hurt the nearer it was.
  for (let b = 0; b < w.blastCount; b++) {
    const dx = f.x - w.blastX[b];
    const dy = f.y - 2 - w.blastY[b];
    const r = w.blastR[b];
    const outer = r * 2;
    const d2 = dx * dx + dy * dy;
    if (d2 > outer * outer) {
      // Out of reach but heard: it jumps in fright and runs the other way.
      const heard = r * BLAST_HEARD + 20;
      if (d2 <= heard * heard && f.health > 0) {
        if (!f.airborne && f.flee === 0) {
          f.airborne = true;
          f.vy = -0.7;
        }
        runFrom(w, f, w.blastX[b], BLAST_FLEE);
      }
      continue;
    }
    const d = Math.sqrt(d2) || 1;
    // Behind a wall, it's sheltered: hurt and thrown less, or not at all (it still hears it).
    const reach = w.blastReaching(w.blastX[b], w.blastY[b], f.x, f.y - 2, r);
    if (reach < 0.3) {
      runFrom(w, f, w.blastX[b], BLAST_FLEE);
      continue;
    }
    harm(w, f, (d <= r ? 70 : 20) * reach);
    const speed = (1 + (outer - d) * 0.15) * reach;
    f.airborne = true;
    f.vx += (dx / d) * speed;
    f.vy += (dy / d) * speed - reach;
  }
  // Holding its breath under water.
  if (liquid(w, f.x, f.y - h + 1)) {
    if (--f.breath <= 0) harm(w, f, 0.5);
  } else {
    f.breath = Math.min(BREATH, f.breath + 2);
  }
  if (f.hunger > STARVING) {
    f.health -= 0.03;
    if (f.hunger % 240 === 0) emitLoosh(w, f, false, 1);
  }
}

/** Something has fallen into the space it stands in: dig out soft stuff, or climb out of it. */
function unstick(w: World, f: Figure, h: number, hw: number): void {
  for (let k = 0; k < h; k++) {
    const y = f.y - k;
    for (let x = f.x - hw; x <= f.x + hw; x++) {
      if (!solid(w, x, y)) continue;
      const i = w.inBounds(x, y) ? y * w.width + x : -1;
      if (i >= 0 && DIGGABLE[w.mat[i]] && w.pinned[i] === 0) {
        dig(w, f, i);
        return;
      }
      // Wedged in something hard (or a wall): up a cell if there's room above, else nudge aside.
      if (!row(w, f.x, f.y - h, hw)) f.y--;
      else if (bodyFree(w, f.x + 1, f.y, h, hw)) f.x++;
      else if (bodyFree(w, f.x - 1, f.y, h, hw)) f.x--;
      return;
    }
  }
}

function fly(w: World, f: Figure, h: number, hw: number): void {
  const wet = liquid(w, f.x, f.y) || liquid(w, f.x, f.y - (h >> 1));
  f.vy = Math.min(f.vy + GRAVITY, f.age < EMERGING ? 0.3 : MAX_FALL);
  if (wet) {
    f.vy = Math.min(f.vy, 0.35);
    f.vx *= 0.85;
  } else if (w.wind !== 0) {
    f.vx += w.wind * 0.004;
  }
  f.fx += f.vx;
  f.fy += f.vy;
  while (f.fx >= 1 || f.fx <= -1) {
    const d = f.fx > 0 ? 1 : -1;
    if (bodyFree(w, f.x + d, f.y, h, hw)) {
      f.x += d;
      f.fx -= d;
    } else {
      f.fx = 0;
      f.vx = 0;
    }
  }
  while (f.fy <= -1) {
    if (!row(w, f.x, f.y - h, hw)) {
      f.y--;
      f.fy += 1;
    } else {
      f.fy = 0;
      f.vy = 0;
    }
  }
  while (f.fy >= 1) {
    if (row(w, f.x, f.y + 1, hw) || (liquid(w, f.x, f.y - (h >> 1)) && f.vy <= 0.35)) {
      land(w, f, wet);
      return;
    }
    f.y++;
    f.fy -= 1;
  }
  if (f.vy >= 0 && (row(w, f.x, f.y + 1, hw) || liquid(w, f.x, f.y - (h >> 1)))) land(w, f, wet);
}

function land(w: World, f: Figure, wet: boolean): void {
  if (!wet && f.vy > FALL_HURT && f.age >= EMERGING) harm(w, f, (f.vy - FALL_HURT) * 80);
  f.airborne = false;
  f.vx = f.vy = f.fx = f.fy = 0;
}

/** Decide what to do next. */
function think(w: World, f: Figure, h: number): void {
  f.purpose = false;
  // A lit fuse on anything explosive: run, and keep running for a while.
  const fuse = litFuse(w, f);
  if (fuse >= 0) {
    runFrom(w, f, fuse % w.width, FUSE_FLEE);
    return;
  }
  // Cold, it'll go nearer a fire (to warm itself) than it otherwise would.
  const cold = w.temp[Math.max(0, f.y - (h >> 1)) * w.width + f.x] < FEELS_COLD;
  const danger = nearest(w, f, cold ? HUDDLE : 7, h + 2, 2, HURTS, true);
  if (danger >= 0) {
    const dx = (danger % w.width) - f.x;
    f.dir = dx > 0 ? -1 : dx < 0 ? 1 : f.dir || 1;
    f.flee = 40;
    return;
  }
  if (f.flee > 0) return;
  if (cold && seekWarmth(w, f)) return;
  if (f.hunger > HUNGRY) {
    if (eatBeside(w, f, h)) return;
    const food = nearest(w, f, 24, 12, 6, FOOD, false);
    if (food >= 0) {
      const dx = (food % w.width) - f.x;
      f.dir = dx > 0 ? 1 : dx < 0 ? -1 : f.dir || 1;
      f.purpose = true;
      return;
    }
  }
  if (f.carrying === M.Seed && f.hunger < HUNGRY && plant(w, f)) return;
  if (f.carrying === M.Empty && f.hunger < HUNGRY) pickUpSeed(w, f, h);
  if (ready(f)) {
    let best: Figure | null = null;
    let bestD = 40;
    for (const g of w.figures) {
      if (g === f || !ready(g)) continue;
      const d = Math.abs(g.x - f.x) + Math.abs(g.y - f.y);
      if (d < bestD) {
        best = g;
        bestD = d;
      }
    }
    if (best) {
      const dx = best.x - f.x;
      f.dir = Math.abs(dx) <= 1 ? 0 : dx > 0 ? 1 : -1;
      f.purpose = true;
      return;
    }
  }
  // Wander: now and then turn round, or stand a while.
  const r = w.rng.next();
  if (r < 0.1) f.dir = -(f.dir || 1);
  else if (r < 0.2) f.dir = 0;
  else if (f.dir === 0) f.dir = w.rng.chance(0.5) ? 1 : -1;
}

/**
 * In the cold: head for the nearest warm spot it can see (a fire, lava's glow, a heater: anything at
 * WARM or more), and huddle a few cells off it, glad of it now and then. With nowhere warm it
 * shivers (a wisp of violet loosh now and then) and carries on. Returns true if it's seeing to it.
 */
function seekWarmth(w: World, f: Figure): boolean {
  const { width } = w;
  const t = w.temp;
  let best = -1;
  let bestD = Infinity;
  for (let y = Math.max(0, f.y - 12); y <= Math.min(w.height - 1, f.y + 4); y++) {
    for (let x = Math.max(0, f.x - WARMTH_SEEN); x <= Math.min(width - 1, f.x + WARMTH_SEEN); x++) {
      const i = y * width + x;
      if (t[i] < WARM) continue;
      const d = Math.abs(x - f.x);
      if (d < bestD) {
        best = i;
        bestD = d;
      }
    }
  }
  if (best < 0) {
    if (w.rng.chance(0.05)) emitLoosh(w, f, false, 1);
    return false;
  }
  const dx = (best % width) - f.x;
  if (Math.abs(dx) <= HUDDLE) {
    f.dir = 0;
    if (w.rng.chance(0.05)) emitLoosh(w, f, true, 1);
  } else {
    f.dir = dx > 0 ? 1 : -1;
    f.purpose = true;
  }
  return true;
}

/** The nearest explosive cell with a lit fuse within FUSE_SEEN of the figure, or -1. */
function litFuse(w: World, f: Figure): number {
  const { width } = w;
  let best = -1;
  let bestD = Infinity;
  for (let y = Math.max(0, f.y - FUSE_SEEN); y <= Math.min(w.height - 1, f.y + FUSE_SEEN); y++) {
    for (let x = Math.max(0, f.x - FUSE_SEEN); x <= Math.min(width - 1, f.x + FUSE_SEEN); x++) {
      const i = y * width + x;
      if (!EXPLOSIVE[w.mat[i]] || w.burn[i] === 0) continue;
      const d = Math.abs(x - f.x) + Math.abs(y - f.y);
      if (d < bestD) {
        best = i;
        bestD = d;
      }
    }
  }
  return best;
}

/** Run away from column x for `frames` frames (at a run), afraid: a wisp of violet loosh. */
function runFrom(w: World, f: Figure, x: number, frames: number): void {
  f.dir = x > f.x ? -1 : x < f.x ? 1 : f.dir || (w.rng.chance(0.5) ? 1 : -1);
  if (f.flee === 0 && f.hurtCooldown === 0) {
    f.hurtCooldown = 30;
    emitLoosh(w, f, false, 1);
  }
  f.flee = Math.max(f.flee, frames);
}

/**
 * The nearest cell of a listed material in a box around the figure (`across` either side, `up`
 * above its feet and `down` below), or -1. With `burning`, any burning cell counts too.
 */
function nearest(w: World, f: Figure, across: number, up: number, down: number, table: Uint8Array, burning: boolean): number {
  const { width } = w;
  let best = -1;
  let bestD = Infinity;
  for (let y = Math.max(0, f.y - up); y <= Math.min(w.height - 1, f.y + down); y++) {
    for (let x = Math.max(0, f.x - across); x <= Math.min(width - 1, f.x + across); x++) {
      const i = y * width + x;
      if (!table[w.mat[i]] && !(burning && w.burn[i] > 0)) continue;
      const d = Math.abs(x - f.x) + Math.abs(y - f.y) * 0.5;
      if (d < bestD) {
        best = i;
        bestD = d;
      }
    }
  }
  return best;
}

/** Eat food touching it (beside its body or under its feet). */
function eatBeside(w: World, f: Figure, h: number): boolean {
  const reach = half(f) + 1;
  for (let k = -1; k < h; k++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const x = f.x + dx;
      const y = f.y - k;
      if (!w.inBounds(x, y)) continue;
      const i = y * w.width + x;
      const m = w.mat[i];
      if (!FOOD[m]) continue;
      w.setCell(i, M.Empty);
      f.hunger = Math.max(0, f.hunger - MEAL);
      f.health = Math.min(100, f.health + 10);
      emitLoosh(w, f, true, 1);
      // A fish caught leaves the water it swam in.
      if (m === M.Fish) w.setCell(i, M.Water);
      // It keeps a seed from a fruit, to plant later.
      if (m === M.Fruit && f.carrying === M.Empty && w.rng.chance(0.5)) f.carrying = M.Seed;
      return true;
    }
  }
  return false;
}

/** Plant the seed it carries in soil beside it, if there's water within reach (and, with the seasons on, it's spring or summer). */
function plant(w: World, f: Figure): boolean {
  if (w.yearLength > 0 && (w.yearClock % w.yearLength) / w.yearLength >= 0.5) return false;
  const x = f.x + (f.dir || 1) * (half(f) + 1);
  if (!w.inBounds(x, f.y) || w.mat[f.y * w.width + x] !== M.Empty || !w.inBounds(x, f.y + 1)) return false;
  if (!SOIL[w.mat[(f.y + 1) * w.width + x]]) return false;
  if (nearest(w, f, 10, 6, 6, WATER, false) < 0) return false;
  w.set(x, f.y, M.Seed);
  f.carrying = M.Empty;
  emitLoosh(w, f, true, 1);
  return true;
}

const WATER = table([M.Water]);

function pickUpSeed(w: World, f: Figure, h: number): void {
  const reach = half(f) + 1;
  for (let k = -1; k < h; k++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const x = f.x + dx;
      const y = f.y - k;
      if (w.inBounds(x, y) && w.mat[y * w.width + x] === M.Seed) {
        w.setCell(y * w.width + x, M.Empty);
        f.carrying = M.Seed;
        return;
      }
    }
  }
}

/** Dig cell i: it's gone, and if empty-handed the figure carries it. */
function dig(w: World, f: Figure, i: number): void {
  const m = w.mat[i] as MaterialId;
  w.setCell(i, M.Empty);
  if (f.carrying === M.Empty) f.carrying = m;
}

/** Put down what it carries at (x, y), packed so it holds as a step. */
function build(w: World, f: Figure, x: number, y: number): void {
  if (!w.inBounds(x, y) || w.mat[y * w.width + x] !== M.Empty) return;
  const m = f.carrying;
  f.carrying = M.Empty;
  w.set(x, y, m);
  if (w.canPin(m)) w.pinned[y * w.width + x] = 1;
}

/** One step in its direction: on, up a step, down off a ledge, or digging and building its way. */
function walk(w: World, f: Figure, h: number, hw: number): void {
  const nx = f.x + f.dir;
  const urgent = f.purpose || f.flee > 0;
  if (nx < 0 || nx >= w.width) {
    f.dir = -f.dir;
    return;
  }
  if (bodyFree(w, nx, f.y, h, hw)) {
    // Don't walk off a cliff on a whim: bridge it with what it carries, or turn back. Running from
    // danger it will jump a few cells down, but not a drop that would really hurt.
    let drop = 0;
    while (drop < 9 && !row(w, nx, f.y + 1 + drop, hw) && !liquid(w, nx, f.y + 1 + drop)) drop++;
    if (drop >= 9 || (drop >= 5 && f.flee === 0)) {
      if (urgent && f.carrying !== M.Empty && drop < 8) build(w, f, nx + f.dir * hw, f.y + 1);
      else f.dir = -f.dir;
      return;
    }
    f.x = nx;
    f.steps++;
    // On ice it skids on after the step.
    if (f.y + 1 < w.height && SLIPPERY[w.mat[(f.y + 1) * w.width + f.x]]) {
      f.slide = SKID;
      f.slideDir = f.dir;
    }
    return;
  }
  if (bodyFree(w, nx, f.y - 1, h, hw) && !row(w, f.x, f.y - h, hw)) {
    f.x = nx;
    f.y--;
    f.steps++;
    return;
  }
  if (!urgent) {
    f.dir = -f.dir;
    return;
  }
  // In the way: dig through soft ground at its leading edge, a cell at a time, lowest first.
  const front = nx + f.dir * hw;
  for (let k = 0; k < h; k++) {
    const y = f.y - k;
    if (!solid(w, front, y)) continue;
    if (!w.inBounds(front, y)) break;
    const i = y * w.width + front;
    if (DIGGABLE[w.mat[i]] && w.pinned[i] === 0) {
      if (w.rng.chance(0.4)) dig(w, f, i);
      return;
    }
    break;
  }
  // Too hard to dig: climb it by piling what it carries under its own feet, a cell at a time.
  if (f.carrying !== M.Empty && !row(w, f.x, f.y - h, hw)) {
    const old = f.y;
    f.y--;
    build(w, f, f.x, old);
    return;
  }
  f.dir = -f.dir;
}

/** Give off loosh around its head: gold if good, violet if bad. */
function emitLoosh(w: World, f: Figure, good: boolean, count: number): void {
  const h = height(f);
  for (let tries = 0; tries < count * 4 && count > 0; tries++) {
    const x = f.x + w.rng.int(-2, 2);
    const y = f.y - h - w.rng.int(-1, 2);
    if (!w.inBounds(x, y)) continue;
    const i = y * w.width + x;
    if (w.mat[i] !== M.Empty) continue;
    w.setCell(i, M.Loosh);
    w.shade[i] = good ? LOOSH_GOOD + 4 + w.rng.int(0, 3) : w.rng.int(0, 3);
    count--;
  }
}

/** The figure at index k dies: its spirit comes back out, and those near it grieve. */
function die(w: World, k: number): void {
  const f = w.figures[k];
  w.figures.splice(k, 1);
  w.figureDeaths++;
  let left = f.spirit;
  const cy = f.y - 2;
  for (let r = 0; r <= 10 && left > 0; r++) {
    for (let dy = -r; dy <= r && left > 0; dy++) {
      for (let dx = -r; dx <= r && left > 0; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = f.x + dx;
        const y = cy + dy;
        if (!w.inBounds(x, y)) continue;
        const i = y * w.width + x;
        const m = w.mat[i];
        if (m === M.Empty || (m !== M.Spirit && kindOf[m] === 'gas')) {
          w.setCell(i, M.Spirit);
          left--;
        }
      }
    }
  }
  for (const g of w.figures) if (Math.abs(g.x - f.x) + Math.abs(g.y - f.y) < 24) emitLoosh(w, g, false, 2);
}
