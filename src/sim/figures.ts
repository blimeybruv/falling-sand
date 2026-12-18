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
 * Bees guard their honey: a bee touching a figure near honey now and then stings it (unless smoke calms
 * it). Live wiring crackling close by sends a figure stepping away.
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
  /** Frames left that it wants to be under cover (since it last saw rain, snow or hail falling). */
  shelter: number;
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
/** A tree's leaves, flowers and fruit (and vines): it walks through them and can't stand on them. */
const FOLIAGE = table([M.Leaf, M.AutumnLeaf, M.Needles, M.Bud, M.Flower, M.Fruit, M.Vine]);
const WOOD = table([M.Wood, M.Worldwood]);
/** Trees and the like, which it walks past rather than into (see blocks and floor). */
const TREE = table([M.Wood, M.Worldwood, M.Bamboo, M.Cactus, M.Leaf, M.AutumnLeaf, M.Needles, M.Bud, M.Flower, M.Fruit, M.Vine]);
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

/** Anything solid at (x, y), trees included (a roof overhead, something taller beside it). */
function solid(w: World, x: number, y: number): boolean {
  if (x < 0 || x >= w.width || y >= w.height) return true;
  if (y < 0) return false;
  const m = w.mat[y * w.width + x];
  const k = kindOf[m];
  return (k === 'static' || k === 'powder') && PASSABLE[m] === 0;
}

/** Whether (x, y) is in a figure's way. Trees aren't: it walks past trunks and through foliage, as if they stood behind it. */
function blocks(w: World, x: number, y: number): boolean {
  return solid(w, x, y) && (y < 0 || x < 0 || x >= w.width || y >= w.height || TREE[w.mat[y * w.width + x]] === 0);
}

/**
 * Whether a figure can stand on (x, y). Not foliage, cactus or bamboo (it drops through a tree's
 * crown), and not wood inside a trunk (wood above it) or among leaves (a branch, a treetop): only
 * the top of wood away from foliage holds it, so a wooden floor or bridge you build still does.
 */
function floor(w: World, x: number, y: number): boolean {
  if (!solid(w, x, y)) return false;
  if (x < 0 || x >= w.width || y >= w.height) return true;
  const m = w.mat[y * w.width + x];
  if (!TREE[m]) return true;
  if (m !== M.Wood && m !== M.Worldwood) return false;
  if (y > 0 && WOOD[w.mat[(y - 1) * w.width + x]]) return false;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < w.width && ny < w.height && FOLIAGE[w.mat[ny * w.width + nx]]) return false;
    }
  }
  return true;
}

/** Whether (x, y) is part of a tree (which breaks a figure's fall). */
function inTree(w: World, x: number, y: number): boolean {
  return w.inBounds(x, y) && TREE[w.mat[y * w.width + x]] === 1;
}
/** The column of the nearest trunk (wood at or below row y, within a few columns of x), or -1. */
function trunkNear(w: World, x: number, y: number): number {
  for (let d = 0; d <= 8; d++) {
    for (let s = -1; s <= 1; s += 2) {
      const cx = x + s * d;
      if (cx < 0 || cx >= w.width) continue;
      for (let ry = Math.max(0, y); ry <= Math.min(w.height - 1, y + 16); ry++) if (WOOD[w.mat[ry * w.width + cx]]) return cx;
      if (d === 0) break;
    }
  }
  return -1;
}
/** The fastest a figure falls through a tree: slow enough to land unhurt. */
const TREE_FALL = 0.6;

/** Whether anything in its way lies in row y across columns x - hw to x + hw. */
function row(w: World, x: number, y: number, hw: number): boolean {
  for (let c = x - hw; c <= x + hw; c++) if (blocks(w, c, y)) return true;
  return false;
}

/** Whether anything it could stand on lies in row y across columns x - hw to x + hw. */
function ground(w: World, x: number, y: number, hw: number): boolean {
  for (let c = x - hw; c <= x + hw; c++) if (floor(w, c, y)) return true;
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

/** The chance a figure standing high in the open draws a lightning bolt coming down near it. */
const DRAWS_LIGHTNING = 0.5;
/** "High": nothing within this many columns either side reaches above its head. */
const STANDS_OUT = 4;
/** A strike this near startles it (and sends it for cover). */
const THUNDER_NEAR = 40;
/** What a direct hit from lightning takes from its health (then it burns a little while the bolt lasts). */
const STRUCK = 40;

/**
 * For a bolt coming down from row y near column x: the column of the nearest figure within `reach`
 * standing in the open (open sky above it, up to the cloud) and higher than anything around it, which
 * draws the strike, half the time; otherwise -1.
 */
export function exposedFigure(w: World, x: number, y: number, reach: number): number {
  let best = -1;
  let bestD = reach + 1;
  for (const f of w.figures) {
    const d = Math.abs(f.x - x);
    if (f.airborne || f.health <= 0 || d >= bestD) continue;
    const head = f.y - height(f);
    if (head <= y) continue;
    let open = true;
    for (let cx = Math.max(0, f.x - STANDS_OUT); cx <= Math.min(w.width - 1, f.x + STANDS_OUT) && open; cx++) {
      for (let ry = y + 1; ry <= head; ry++) {
        if (solid(w, cx, ry)) {
          open = false;
          break;
        }
      }
    }
    if (!open) continue;
    best = f.x;
    bestD = d;
  }
  return best >= 0 && w.rng.chance(DRAWS_LIGHTNING) ? best : -1;
}

/** Whether a figure is standing on cell (x, y): on its feet, with that cell under its body. */
export function figureStandingOn(w: World, x: number, y: number): boolean {
  for (const f of w.figures) if (!f.airborne && f.y === y - 1 && Math.abs(f.x - x) <= half(f)) return true;
  return false;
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
    shelter: 0,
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

/**
 * The most spirit gathered close enough to count towards one figure: the spirit within reach of the
 * best-placed spirit cell (the journal shows it against SPIRIT_PER_FIGURE). Not for hot paths.
 */
export function mostSpiritGathered(w: World): number {
  const { width, size, mat } = w;
  const cells: number[] = [];
  for (let i = 0; i < size && cells.length < MAX_SPIRIT_SCAN; i++) if (mat[i] === M.Spirit) cells.push(i);
  let best = 0;
  for (const s of cells) {
    const sx = s % width;
    const sy = (s - sx) / width;
    let near = 0;
    for (const t of cells) {
      const dx = (t % width) - sx;
      const dy = (t - (t % width)) / width - sy;
      if (dx * dx + dy * dy <= GATHER_RADIUS * GATHER_RADIUS) near++;
    }
    if (near > best) best = near;
  }
  return best;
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
  if (!waistWet && !ground(w, f.x, f.y + 1, hw)) {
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
/** Smoke within this many cells of a bee (or of the figure's body) calms it. */
const SMOKE_CALMS = 3;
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
  let struck = false;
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
      if (inside && m === M.Lightning) struck = true;
      else if (!inside && k >= 0 && k < h && m === M.Lava) burnt = true;
      // (A conveyor's rubber belt is insulated: riding one is safe.)
      if (w.pulseAt(i) && m !== M.Conveyor) shocked = true;
      if (m === M.Bee) bee = i;
    }
  }
  // Struck by lightning: a heavy blow, once (it shows as hurt while the bolt burns on).
  if (struck && f.hurt === 0) {
    harm(w, f, STRUCK);
    if (!f.airborne) {
      f.airborne = true;
      f.vy = -0.5;
    }
  }
  if (burnt) harm(w, f, 3);
  if (shocked) harm(w, f, 12);
  // Bees guard their honey: one touching a figure near honey now and then stings it.
  // Smoke drifting round the bee (or the figure) calms it, as a beekeeper's smoker does, so it won't sting.
  if (
    bee >= 0 &&
    w.rng.chance(STING_CHANCE) &&
    nearest(w, f, HONEY_GUARDED, h + 4, 4, HONEY, false) >= 0 &&
    !w.near(bee % w.width, (bee - (bee % w.width)) / w.width, SMOKE_CALMS, M.Smoke) &&
    !w.near(f.x, f.y - (h >> 1), SMOKE_CALMS + (h >> 1), M.Smoke)
  )
    sting(w, f, bee);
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
  // Thunder close by: it jumps, and hurries for cover.
  if (w.strikeFrame === w.frame && f.health > 0) {
    const dx = f.x - w.strikeX;
    const dy = f.y - w.strikeY;
    if (dx * dx + dy * dy <= THUNDER_NEAR * THUNDER_NEAR) {
      if (!f.airborne) {
        f.airborne = true;
        f.vy = -0.6;
      }
      f.shelter = SHELTER_WAIT;
      if (f.hurtCooldown === 0) {
        f.hurtCooldown = 30;
        emitLoosh(w, f, false, 1);
      }
    }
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
      if (!blocks(w, x, y)) continue;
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
  } else if (inTree(w, f.x, f.y) || inTree(w, f.x, f.y - (h >> 1))) {
    // Falling through a tree, the branches break its fall: it makes for the trunk, and climbs down it.
    f.vy = Math.min(f.vy, TREE_FALL);
    f.vx *= 0.85;
    const trunk = trunkNear(w, f.x, f.y);
    if (trunk >= 0 && trunk !== f.x && w.frame % 2 === 0) {
      const d = trunk > f.x ? 1 : -1;
      if (bodyFree(w, f.x + d, f.y, h, hw)) f.x += d;
    }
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
    if (ground(w, f.x, f.y + 1, hw) || (liquid(w, f.x, f.y - (h >> 1)) && f.vy <= 0.35)) {
      land(w, f, wet);
      return;
    }
    f.y++;
    f.fy -= 1;
  }
  if (f.vy >= 0 && (ground(w, f.x, f.y + 1, hw) || liquid(w, f.x, f.y - (h >> 1)))) land(w, f, wet);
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
  // Live wiring crackling close by: it steps away rather than walk into a shock.
  const spark = sparking(w, f, h);
  if (spark >= 0) {
    const dx = (spark % w.width) - f.x;
    f.dir = dx > 0 ? -1 : dx < 0 ? 1 : f.dir || 1;
    f.flee = SPARK_FLEE;
    return;
  }
  if (f.flee > 0) return;
  if (cold && seekWarmth(w, f)) return;
  // On a cold day, warm or not just now, it keeps a fire in sight going.
  if (w.ambient < FEELS_COLD && f.hunger < HUNGRY) {
    const fire = fireInSight(w, f);
    if (fire >= 0 && tend(w, f, fire)) return;
  }
  if (f.hunger > HUNGRY) {
    if (eatBeside(w, f, h)) return;
    if (iceFish(w, f)) return;
    const food = nearest(w, f, 24, 12, 6, FOOD, false);
    if (food >= 0) {
      const dx = (food % w.width) - f.x;
      f.dir = dx > 0 ? 1 : dx < 0 ? -1 : f.dir || 1;
      f.purpose = true;
      return;
    }
  }
  // Caught in rain, snow or hail: head for cover, and wait under it until the weather passes.
  if (shelter(w, f, h)) return;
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
  // Idle, it rakes up fallen leaves lying about into heaps (a spark, lightning or a heat lamp does the rest).
  if (f.hunger < HUNGRY && (rake(w, f, h) || snowPlay(w, f, h))) return;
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
  // By a fire, it keeps it going with fuel it fetches from round about.
  const fire = fireInSight(w, f);
  if (fire >= 0 && tend(w, f, fire)) return true;
  if (Math.abs(dx) <= HUDDLE) {
    f.dir = 0;
    if (w.rng.chance(0.05)) emitLoosh(w, f, true, 1);
  } else {
    f.dir = dx > 0 ? 1 : -1;
    f.purpose = true;
  }
  return true;
}

/** Falling weather (rain, snow, hail: a cell of these with `vel` set), how far up it looks for it, and how far either side. */
const WEATHER = table([M.Water, M.Snow, M.Hail]);
const WEATHER_SEEN = 80;
const WEATHER_AROUND = 3;
/** How far either side it looks for cover, and how long after the last drop it waits under it. */
const COVER_SEEN = 30;
const SHELTER_WAIT = 360;
const ROOFED = 0;
const OPEN = 1;
const WET = 2;

/**
 * Looking up column x from row y: ROOFED if something solid (or standing water) lies overhead,
 * otherwise OPEN to the sky, or WET if rain, snow or hail is falling in it within WEATHER_SEEN rows.
 */
function sky(w: World, x: number, y: number): number {
  if (x < 0 || x >= w.width) return OPEN;
  let wet = false;
  for (let ry = Math.min(y, w.height - 1); ry >= 0; ry--) {
    const i = ry * w.width + x;
    const m = w.mat[i];
    if (WEATHER[m] && w.vel[i] > 0) {
      if (y - ry <= WEATHER_SEEN) wet = true;
      continue;
    }
    if (solid(w, x, ry) || isLiquidM[m]) return ROOFED;
  }
  return wet ? WET : OPEN;
}

/**
 * Whether rain, snow or hail is falling near column x, looking up from row y: in the first few
 * open columns either side (from under cover, out past its edge, up to COVER_SEEN away).
 */
function seesWeather(w: World, x: number, y: number): boolean {
  for (let s = -1; s <= 1; s += 2) {
    let seen = 0;
    for (let d = s < 0 ? 1 : 0; d <= COVER_SEEN && seen <= WEATHER_AROUND; d++) {
      const v = sky(w, x + s * d, y);
      if (v === WET) return true;
      if (v === OPEN) seen++;
    }
  }
  return false;
}

/** Whether a figure h tall could stand in column x (at about row y: up or down a step or three) under cover. */
function coverAt(w: World, x: number, y: number, h: number): boolean {
  let fy = y;
  for (let k = 0; k < 4 && blocks(w, x, fy); k++) fy--;
  for (let k = 0; k < 4 && !floor(w, x, fy + 1); k++) fy++;
  if (blocks(w, x, fy)) return false;
  for (let ry = fy - 1; ry > fy - h; ry--) if (blocks(w, x, ry)) return false;
  // (A tree's crown over its head is cover too, even one it stands in.)
  for (let ry = fy - 1; ry > fy - h; ry--) if (solid(w, x, ry)) return true;
  return sky(w, x, fy - h) === ROOFED;
}

/**
 * Rain, snow or hail falling near it (seen even from under cover, in the open beside it): it wants
 * shelter until SHELTER_WAIT after the last it saw. Under cover, it waits there; in the open, it
 * heads for the nearest cover (an overhang, a roof, a tree's crown) or, with none in sight, trudges
 * on miserably. Returns true if it's seeing to it.
 */
function shelter(w: World, f: Figure, h: number): boolean {
  const top = f.y - h;
  if (seesWeather(w, f.x, top)) f.shelter = SHELTER_WAIT;
  if (f.shelter <= 0) return false;
  f.shelter -= THINK_EVERY;
  const hw = half(f);
  let roofed = true;
  for (let x = f.x - hw; x <= f.x + hw && roofed; x++) roofed = sky(w, x, top) === ROOFED;
  if (roofed) {
    f.dir = 0;
    return true;
  }
  for (let d = 1; d <= COVER_SEEN; d++) {
    for (let s = -1; s <= 1; s += 2) {
      const x = f.x + s * d;
      if (coverAt(w, x - hw, f.y, h) && coverAt(w, x, f.y, h) && coverAt(w, x + hw, f.y, h)) {
        f.dir = s;
        return true;
      }
    }
  }
  if (w.rng.chance(0.03)) emitLoosh(w, f, false, 1);
  return false;
}

/** How far it looks for leaves to rake (either side, and up or down), and how wide a heap spreads (either side of its middle). */
const RAKE_SEEN = 16;
const RAKE_UP = 8;
const HEAP_SPREAD = 2;

/** Fallen leaves lying in column x within a few rows of y: the size of the heap there. */
function heapAt(w: World, x: number, y: number): number {
  if (x < 0 || x >= w.width) return 0;
  let n = 0;
  for (let ry = Math.max(0, y - RAKE_UP); ry <= Math.min(w.height - 1, y + 2); ry++) if (w.mat[ry * w.width + x] === M.FallenLeaf) n++;
  return n;
}

/** Fallen leaves lying in and around column x (HEAP_SPREAD either side) near row y. */
function heapAround(w: World, x: number, y: number): number {
  let n = 0;
  for (let c = x - HEAP_SPREAD; c <= x + HEAP_SPREAD; c++) n += heapAt(w, c, y);
  return n;
}

/** Whether the leaves in column x near row y are strays: none lie beside them. */
function stray(w: World, x: number, y: number): boolean {
  const n = heapAt(w, x, y);
  return n > 0 && heapAround(w, x, y) === n;
}

/** Whether fallen leaves lie in sight of the figure other than in or beside column x (so there's somewhere to take a leaf from x). */
function leavesBeyond(w: World, f: Figure, x: number): boolean {
  for (let c = f.x - RAKE_SEEN; c <= f.x + RAKE_SEEN; c++) if (Math.abs(c - x) > HEAP_SPREAD && heapAt(w, c, f.y) > 0) return true;
  return false;
}

/**
 * Raking leaves: with a fallen leaf in hand, it carries it to the biggest heap of them in sight (or
 * another stray) and drops it on top; empty-handed, it picks up a stray leaf beside it (one with no
 * others lying by it), or walks to the nearest it can see. Returns true if it's seeing to it.
 */
function rake(w: World, f: Figure, h: number): boolean {
  const { width } = w;
  const reach = half(f) + 1;
  if (f.carrying === M.FallenLeaf) {
    let best = -1;
    let bestN = 0;
    for (let x = Math.max(0, f.x - RAKE_SEEN); x <= Math.min(width - 1, f.x + RAKE_SEEN); x++) {
      if (heapAt(w, x, f.y) === 0) continue;
      const n = heapAround(w, x, f.y);
      if (n > bestN || (n === bestN && Math.abs(x - f.x) < Math.abs(best - f.x))) {
        best = x;
        bestN = n;
      }
    }
    if (best >= 0 && Math.abs(best - f.x) > reach) {
      f.dir = best > f.x ? 1 : -1;
      return true;
    }
    // At the heap (or with none to take it to, where it stands): drop it on top.
    const x = best >= 0 && Math.abs(best - f.x) >= reach ? best : f.x + (f.dir || 1) * reach;
    let y = f.y - h;
    while (y > 0 && y < f.y + 2 && w.inBounds(x, y + 1) && w.mat[(y + 1) * width + x] === M.Empty) y++;
    if (!w.inBounds(x, y) || w.mat[y * width + x] !== M.Empty) return false;
    w.set(x, y, M.FallenLeaf);
    f.carrying = M.Empty;
    f.dir = 0;
    return true;
  }
  if (f.carrying !== M.Empty) return false;
  // A stray leaf within reach: pick it up.
  for (let k = -1; k < h; k++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const x = f.x + dx;
      const y = f.y - k;
      if (!w.inBounds(x, y) || w.mat[y * width + x] !== M.FallenLeaf || !stray(w, x, f.y) || !leavesBeyond(w, f, x)) continue;
      w.setCell(y * width + x, M.Empty);
      f.carrying = M.FallenLeaf;
      return true;
    }
  }
  // One in sight: go and get it.
  let best = -1;
  for (let d = reach + 1; d <= RAKE_SEEN && best < 0; d++) {
    for (let s = -1; s <= 1 && best < 0; s += 2) {
      const x = f.x + s * d;
      if (stray(w, x, f.y) && leavesBeyond(w, f, x)) best = x;
    }
  }
  if (best < 0) return false;
  f.dir = best > f.x ? 1 : -1;
  return true;
}

const ICE = table([M.Ice, M.ThinIce]);
const FISH = table([M.Fish]);
/** How far below the ice it looks for fish, and the chance each time it thinks that one takes the line. */
const FISH_BELOW = 10;
const BITE = 0.15;

/**
 * Ice fishing: hungry, standing on ice with fish swimming under it, it cuts a hole through the ice
 * beside it (clearing any snow), a cell at a time, then waits there; now and then a fish takes the
 * line. Returns true if it's seeing to it.
 */
function iceFish(w: World, f: Figure): boolean {
  const { width } = w;
  if (f.y + 1 >= w.height || !ICE[w.mat[(f.y + 1) * width + f.x]]) return false;
  const fish = nearest(w, f, 4, 0, FISH_BELOW, FISH, false);
  if (fish < 0) return false;
  const reach = half(f) + 1;
  const hx = f.x + reach < width ? f.x + reach : f.x - reach;
  f.dir = 0;
  for (let y = f.y; y < Math.min(w.height, f.y + 1 + FISH_BELOW); y++) {
    const i = y * width + hx;
    const m = w.mat[i];
    if (m === M.Empty && y === f.y) continue;
    if (ICE[m] || m === M.Snow) {
      if (w.rng.chance(0.5)) {
        if (m === M.Snow) w.setCell(i, M.Empty);
        else {
          w.transform(i, M.Water);
          w.noise.cracks++;
        }
      }
      return true;
    }
    if (m === M.Water || m === M.Fish) break;
    return false;
  }
  // Through the hole: now and then one bites.
  if (w.rng.chance(BITE)) {
    w.setCell(fish, M.Water);
    f.hunger = Math.max(0, f.hunger - MEAL);
    f.health = Math.min(100, f.health + 10);
    emitLoosh(w, f, true, 1);
  }
  return true;
}

/** A snowman is this many cells of snow, piled (and packed) on the ground. */
const SNOWMAN = 4;

/** Packed snow (a snowman's, built by figures) in column x within a few rows of y: its top row and height. */
let snowTop = 0;
function snowmanAt(w: World, x: number, y: number): number {
  if (x < 0 || x >= w.width) return 0;
  let n = 0;
  for (let ry = Math.max(0, y - RAKE_UP); ry <= Math.min(w.height - 1, y + 2); ry++) {
    const i = ry * w.width + x;
    if (w.mat[i] === M.Snow && w.pinned[i] === 1) {
      if (n === 0) snowTop = ry;
      n++;
    }
  }
  return n;
}

/**
 * Snow play: with snow underfoot, it scoops some up and piles it, packed, into a snowman a few
 * cells tall (beside it, or one it can see that isn't finished), glad of it now and then.
 * Returns true if it's seeing to it.
 */
function snowPlay(w: World, f: Figure, h: number): boolean {
  const { width } = w;
  const reach = half(f) + 1;
  let site = -1;
  let siteN = 0;
  let finished = false;
  for (let d = 0; d <= RAKE_SEEN && site < 0; d++) {
    for (let s = -1; s <= 1 && site < 0; s += 2) {
      const n = snowmanAt(w, f.x + s * d, f.y);
      if (n >= SNOWMAN) finished = true;
      else if (n > 0) {
        site = f.x + s * d;
        siteN = n;
      }
    }
  }
  // One finished snowman in sight is enough: it only starts another where it can't see one.
  if (site < 0 && finished) {
    if (f.carrying === M.Snow) {
      const x = f.x + (f.dir || 1) * reach;
      if (w.inBounds(x, f.y) && w.mat[f.y * width + x] === M.Empty) {
        w.set(x, f.y, M.Snow);
        f.carrying = M.Empty;
      }
    }
    return false;
  }
  if (f.carrying === M.Snow) {
    if (site < 0) site = f.x + (f.dir || 1) * reach;
    if (site < 0 || site >= width) return false;
    if (Math.abs(site - f.x) !== reach) {
      // Stand beside it (to its side, not on it).
      const to = site + (site > f.x ? -reach : reach);
      f.dir = to > f.x ? 1 : -1;
      return true;
    }
    let y = siteN > 0 ? snowTop - 1 : f.y - h;
    if (siteN === 0) while (y + 1 < w.height && w.mat[(y + 1) * width + site] === M.Empty) y++;
    build(w, f, site, y);
    f.dir = 0;
    if (siteN + 1 >= SNOWMAN) emitLoosh(w, f, true, 2);
    return true;
  }
  if (f.carrying !== M.Empty || f.y + 1 >= w.height) return false;
  // Scoop up loose snow lying underfoot or beside it.
  for (let dx = -reach; dx <= reach; dx++) {
    for (let k = -1; k <= 0; k++) {
      const x = f.x + dx;
      const y = f.y - k;
      if (!w.inBounds(x, y) || x === site) continue;
      const i = y * width + x;
      if (w.mat[i] !== M.Snow || w.pinned[i] === 1) continue;
      dig(w, f, i);
      return true;
    }
  }
  return false;
}

/** Loose fuel a figure will carry to a fire, how near the fire it looks for it, and how far off it tosses it on. */
const FUEL = table([M.FallenLeaf, M.Sawdust, M.Charcoal, M.Coal, M.Paper, M.Peat]);
const FETCH = 12;
/** Fuel hotter than this is part of the fire already (or about to be): it's left where it is. */
const COOL_FUEL = 60;
const TOSS = 8;

/** The nearest burning cell it can see (not a lit charge: a fire to feed), or -1. */
function fireInSight(w: World, f: Figure): number {
  const fire = nearest(w, f, WARMTH_SEEN, 12, 4, NOTHING, true);
  return fire >= 0 && !FUEL_SPENT[w.mat[fire]] ? fire : -1;
}
const NOTHING = table([]);
/** (Burning things that aren't a fire to feed: a lit fuse on a charge, say.) */
const FUEL_SPENT = Uint8Array.from(MATERIALS, (d) => (d.explosive ? 1 : 0));

/**
 * Tending a fire (at cell `fire`): carrying fuel, it takes it to the fire and tosses it on from a
 * few cells off; empty-handed, it picks up fuel beside it, or goes to fetch some it can see lying
 * near the fire (not already alight). Returns true if it's seeing to it.
 */
function tend(w: World, f: Figure, fire: number): boolean {
  const { width } = w;
  const fx = fire % width;
  const fy = (fire - fx) / width;
  if (FUEL[f.carrying]) {
    if (Math.abs(fx - f.x) > TOSS) {
      f.dir = fx > f.x ? 1 : -1;
      return true;
    }
    // Toss it on: into the first open cell just above what's burning (it falls on to it).
    let n = -1;
    for (let y = fy - 1; y >= Math.max(0, fy - 6) && n < 0; y--) {
      for (let d = 0; d < 3 && n < 0; d++) {
        const x = fx + (d === 0 ? 0 : d === 1 ? -1 : 1);
        if (x < 0 || x >= width) continue;
        const m = w.mat[y * width + x];
        if (m === M.Empty || kindOf[m] === 'gas') n = y * width + x;
      }
    }
    if (n < 0) return false;
    w.setCell(n, f.carrying);
    f.carrying = M.Empty;
    f.dir = 0;
    if (w.rng.chance(0.3)) emitLoosh(w, f, true, 1);
    return true;
  }
  if (f.carrying !== M.Empty) return false;
  const reach = half(f) + 1;
  for (let k = -1; k < height(f); k++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const x = f.x + dx;
      const y = f.y - k;
      if (!w.inBounds(x, y)) continue;
      const i = y * width + x;
      if (!FUEL[w.mat[i]] || w.burn[i] > 0 || w.temp[i] > COOL_FUEL) continue;
      f.carrying = w.mat[i] as MaterialId;
      w.setCell(i, M.Empty);
      return true;
    }
  }
  let best = -1;
  let bestD = Infinity;
  for (let y = Math.max(0, f.y - 6); y <= Math.min(w.height - 1, f.y + 2); y++) {
    for (let x = Math.max(0, fx - FETCH); x <= Math.min(width - 1, fx + FETCH); x++) {
      const i = y * width + x;
      if (!FUEL[w.mat[i]] || w.burn[i] > 0 || w.temp[i] > COOL_FUEL) continue;
      const d = Math.abs(x - f.x);
      if (d < bestD) {
        best = x;
        bestD = d;
      }
    }
  }
  if (best < 0) return false;
  f.dir = best > f.x ? 1 : best < f.x ? -1 : 0;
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

/** How far either side a figure notices a live pulse (or a spark), and how long it keeps away. */
const SPARK_SEEN = 4;
const SPARK_FLEE = 24;

/** The nearest cell carrying a pulse (or cooling from one), or a spark, close to the figure; -1 if none. */
function sparking(w: World, f: Figure, h: number): number {
  const { width } = w;
  let best = -1;
  let bestD = Infinity;
  for (let y = Math.max(0, f.y - h - 1); y <= Math.min(w.height - 1, f.y + 1); y++) {
    for (let x = Math.max(0, f.x - SPARK_SEEN); x <= Math.min(width - 1, f.x + SPARK_SEEN); x++) {
      const i = y * width + x;
      if (w.charge[i] === 0 && w.mat[i] !== M.Spark) continue;
      const d = Math.abs(x - f.x);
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
    while (drop < 9 && !ground(w, nx, f.y + 1 + drop, hw) && !liquid(w, nx, f.y + 1 + drop)) drop++;
    // Up a tree (on a branch, say), it climbs down the trunk instead, however far it is.
    if (drop >= 5 && f.y + 1 < w.height && WOOD[w.mat[(f.y + 1) * w.width + f.x]]) {
      let y = f.y + drop;
      while (y + 1 < w.height && !ground(w, nx, y + 1, hw) && !liquid(w, nx, y + 1)) y++;
      if (y + 1 < w.height && bodyFree(w, nx, y, h, hw)) {
        f.x = nx;
        f.y = y;
        f.steps++;
        return;
      }
    }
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
    if (!blocks(w, front, y)) continue;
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
