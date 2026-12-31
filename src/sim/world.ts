/**
 * The simulation grid and its update loop. Pure logic: no DOM, no rendering, no input.
 *
 * Each cell is an index i = y * width + x into parallel typed arrays:
 *   mat   material id (see ids.ts)
 *   shade colour variation, 0..SHADES-1, picked when the particle is created and carried with it
 *   life  remaining lifetime in frames, for short-lived materials (fire, smoke, steam)
 *   burn  > 0 while the cell is burning: frames left before it burns out (or, for explosives, the fuse)
 *   vel   consecutive frames spent falling; drives acceleration and nitroglycerin's impact trigger
 *         (clouds never fall: in a cloud cell it counts down to a lightning strike)
 *   temp  temperature (AMBIENT_TEMP is room temperature); spreads between neighbours every frame
 *   vx,vy velocity of a particle in flight (thrown by an explosion), in 1/SUB cells per frame
 *   charge electricity in a conductor: CHARGE_ACTIVE for one frame, then counting down (cooldown)
 *
 * The grid is updated bottom-up, alternating left-to-right and right-to-left each frame, and every
 * cell moves at most once per frame (tracked with `stamp`).
 */
import { M, type MaterialId } from './ids';
import {
  AMBIENT_TEMP,
  BURNING_TEMP,
  NIGHT_CHILL,
  NIGHT_HEAT,
  SUN_HEAT,
  SUN_WARMTH,
  MATERIALS,
  MAX_BLAST_RADIUS,
  MAX_CHARGE_CELLS,
  MAX_CHARGE_RADIUS,
  MAX_EXPLOSIONS_PER_FRAME,
  MAX_VENT_CELLS_PER_FRAME,
  type MaterialDef,
  type Reaction,
} from './materials';
import { Rng } from './rng';
import { eraseFigures, exposedFigure, figureAt, figureStandingOn, updateFigures, type Figure } from './figures';

/** Number of colour variations per material. */
export const SHADES = 16;
/** A falling particle moves at most this many cells per frame. */
const MAX_FALL_STEPS = 4;

/** density[id] and fluid[id] (empty, liquid or gas: can be displaced by a heavier mover). */
const DENSITY = Float32Array.from(MATERIALS, (d) => d.density);
const FLUID = Uint8Array.from(MATERIALS, (d) => (d.kind === 'empty' || d.kind === 'liquid' || d.kind === 'gas' ? 1 : 0));
const FLAMMABLE = Uint8Array.from(MATERIALS, (d) => (d.flammability > 0 ? 1 : 0));
const EXTINGUISHES = Uint8Array.from(MATERIALS, (d) => (d.extinguishes ? 1 : 0));
const CONDUCTS = Uint8Array.from(MATERIALS, (d) => (d.conducts ? 1 : 0));
/**
 * Materials that never do anything by themselves (static, no behaviour, reactions, phase changes,
 * lifetime or flammability), like stone. step() skips their cells entirely unless they're burning.
 * Electricity and temperature are handled in their own passes, so those still reach them.
 */
const INERT = Uint8Array.from(MATERIALS, (d) =>
  d.kind === 'static' &&
  !d.update &&
  !d.reactions &&
  !d.above &&
  !d.below &&
  d.ignitesAt === undefined &&
  !d.lifetime &&
  d.flammability === 0 &&
  !d.explosive
    ? 1
    : 0,
);

/**
 * Electricity. A conductor cell's charge is CHARGE_ACTIVE for one frame (when it passes the charge
 * on to idle conducting neighbours), then counts down through a cooldown to 0, so a pulse travels
 * along a wire one cell per frame and can't flow back the way it came.
 */
export const CHARGE_ACTIVE = 4;
/** Marks a cell that will become active at the end of this frame's electricity pass. */
const CHARGE_PENDING = 255;
/**
 * How much an active conductor warms up per pulse: a wire a lot, a conducting liquid (salt water,
 * mercury) hardly at all, as it carries the heat away. At the wire's rate, the few pulses of one
 * lightning strike into the sea boiled the whole sea away into salt.
 */
const CHARGE_HEAT = Float32Array.from(MATERIALS, (d) => (d.kind === 'liquid' ? 1 : 20));
/**
 * After carrying a pulse, a conducting liquid rests this long before it can carry another (a wire
 * only CHARGE_ACTIVE - 1 frames). Its charge counts down from CHARGE_ACTIVE + LIQUID_REST and skips
 * straight to 0 below CHARGE_ACTIVE + 1, so it never passes through "active" again. Without the long
 * rest a pulse could run round and round any obstacle in a body of salt water (a grain of salt, a
 * strand of seaweed), so a sea struck once by lightning kept pulsing for ever. A wire, a cell
 * wide, can't loop like that.
 */
const LIQUID_REST = 90;
const RESTS = Uint8Array.from(MATERIALS, (d) => (d.kind === 'liquid' && d.conducts ? 1 : 0));
/**
 * Conductors colder than this are superconductors: a pulse reaching one crosses the whole cold
 * stretch it belongs to at once, and doesn't warm it. (Real ones need far colder; this is where dry
 * ice can take copper.)
 */
export const SUPERCONDUCT_TEMP = -40;
/** Creatures a shock kills, into a pinch of ash, as a pulse passes beside them (an electric fence). */
const SHOCK_KILLS: readonly MaterialId[] = [
  M.Earthworm, M.Termite, M.Ant, M.Snail, M.Bee, M.Firefly, M.GlowWorm, M.Seagull, M.Crow, M.Owl, M.Bat,
];
/** 1: killed by a shock; 2: stunned by it (fish). */
const SHOCKED = Uint8Array.from(MATERIALS, (d) => (d.id === M.Fish ? 2 : SHOCK_KILLS.includes(d.id) ? 1 : 0));
/** Chance a pulse through salt water plates the iron it reaches, and how far it looks for copper. */
const PLATE_CHANCE = 0.25;
const PLATE_REACH = 24;
/** Chance a fish stunned by a shock in salt water comes round as an electric eel. */
const EEL_CHANCE = 0.03;
const CONDUCTIVITY = Float32Array.from(MATERIALS, (d) => d.conductivity);
/** The temperature each material drifts towards, and how fast (its heat source, or ambient cooling). */
const HOLD_TEMP = Float32Array.from(MATERIALS, (d) => (d.heat ? d.heat.temp : AMBIENT_TEMP));
/** Materials that settle to the air's temperature (World.ambient, which the seasons move), not one of their own. */
const AMBIENT_HELD = Uint8Array.from(MATERIALS, (d) => (d.heat ? 0 : 1));
const HOLD_RATE = Float32Array.from(MATERIALS, (d) => (d.heat ? d.heat.rate : d.cooling));
const BURN_TEMP = Float32Array.from(MATERIALS, (d) => d.burnTemp ?? BURNING_TEMP);
const WIND = Float32Array.from(MATERIALS, (d) => d.wind);
const DRIFTS = Float32Array.from(MATERIALS, (d) => d.drifts ?? 0);
const LOFTS = Float32Array.from(MATERIALS, (d) => d.lofts ?? 0);
/**
 * Stasis pockets: at most MAX_STASIS take effect at once, each slowing the cells within STASIS_REACH
 * to one update in STASIS_SLOW frames (staggered, so the pocket moves in slow motion, not in jerks).
 */
const MAX_STASIS = 32;
/** At most this many linked gates are linked at once. */
const MAX_GATES = 64;
const STASIS_REACH = 7;
const STASIS_SLOW = 8;
const STASIS: number = M.StasisPocket;
/** How many cells of the same liquid below make it deep (see `deepBelow`). */
const DEEP_LIQUID = 4;
/** Powders that the "fixed" drawing option can pin in place: not creatures, seeds and other life, which move by themselves. */
const PINNABLE = Uint8Array.from(MATERIALS, (d) => (d.kind === 'powder' && d.category !== 'life' ? 1 : 0));
/** For sound: glass that shatters audibly in a blast, and ice that cracks as it melts. */
/** With structural collapse on: how far each material reaches from support (0: never collapses). */
const SPAN = Uint8Array.from(MATERIALS, (d) => d.strength?.span ?? 0);
/** ...and a powder drawn fixed (pinned): it holds together only a little way. */
const PINNED_SPAN = 2;
/** ...the weight each can carry from above over open space (see `strength.load`), and a pinned powder's. */
const LOAD = Float32Array.from(MATERIALS, (d) => d.strength?.load ?? 0);
const PINNED_LOAD = 60;
/**
 * Liquid levels (connected vessels): every LEVEL_EVERY frames, each body of one liquid whose highest
 * resting surface stands LEVEL_DIFF or more rows above its lowest sends a cell from the top of the
 * high side to the low side, as pressure would push it round a U-bend.
 */
const LEVEL_EVERY = 3;
const LEVEL_DIFF = 3;
const NO_SUPPORT = 255;
/** Impacts: fall speed counts up to this many frames of falling (a terminal velocity). */
const IMPACT_TERMINAL = 16;
const BRITTLE_FORCE = Float32Array.from(MATERIALS, (d) => d.brittle?.force ?? 0);
const SPLAT_SPEED = Uint8Array.from(MATERIALS, (d) => d.splats?.speed ?? 0);
/** A grain hitting a liquid this fast (frames of falling) splashes it up. */
const SPLASH_SPEED = 6;
const GLASSY = Uint8Array.from(MATERIALS, (d) => (d.id === M.Glass || d.id === M.StainedGlass || d.id === M.Icicle ? 1 : 0));
const ICY = Uint8Array.from(MATERIALS, (d) => (d.id === M.Ice || d.id === M.ThinIce || d.id === M.Icicle ? 1 : 0));
/** Sunlight shines through these (air, gases, glass) and stops at the first thing that isn't. */
const TRANSPARENT = Uint8Array.from(MATERIALS, (d) => ((d.transparent ?? (d.kind === 'gas' || d.kind === 'empty')) ? 1 : 0));
const SUNLIT_CHANCE = Float32Array.from(MATERIALS, (d) => d.sunlit?.chance ?? 0);
const NIGHT_CHANCE = Float32Array.from(MATERIALS, (d) => d.night?.chance ?? 0);
/** Each material's kind as a small number, for the open-edges pass. */
const KIND_EMPTY = 0;
const KIND_STATIC = 1;
const KIND_POWDER = 2;
const KIND_LIQUID = 3;
const KIND_GAS = 4;
const KIND = Uint8Array.from(MATERIALS, (d) =>
  d.kind === 'static' ? KIND_STATIC : d.kind === 'powder' ? KIND_POWDER : d.kind === 'liquid' ? KIND_LIQUID : d.kind === 'gas' ? KIND_GAS : KIND_EMPTY,
);
/** Clouds that move as a body: they leave by open edges only with the wind. */
const IS_CLOUD = Uint8Array.from(MATERIALS, (d) => (d.id === M.Cloud || d.id === M.StormCloud ? 1 : 0));
/** Under the night sky, cells colder than this take their `night.cold` change (-Infinity: none). */
const NIGHT_COLD_TEMP = Float32Array.from(MATERIALS, (d) => d.night?.cold?.temp ?? -Infinity);

// Module-local copies of imported constants used in hot loops. (Under Vitest's module transform,
// every read of an imported binding is a property lookup, which made benchmarks misleading.)
const EMPTY: number = M.Empty;
const MATS = MATERIALS;

/** High explosives whose connected cells go off together as one charge. */
const COMBINES = Uint8Array.from(MATERIALS, (d) => (d.explosive?.combines ? 1 : 0));
/** Each explosive cell's energy: its own blast radius squared. */
const BLAST_ENERGY = Float32Array.from(MATERIALS, (d) => (d.explosive ? d.explosive.radius * d.explosive.radius : 0));
/** How hard a blast must be to break each material (0: anything inside the radius does). */
const TOUGHNESS = Float32Array.from(MATERIALS, (d) => d.toughness ?? 0);
/** What each tough material cracks into short of breaking (-1: nothing, it just holds). */
const CRACKS = Int16Array.from(MATERIALS, (d) => d.cracksInto ?? d.shattersInto ?? -1);
/**
 * How much of a blast's strength each material soaks up as the blast crosses one cell of it (for a
 * blast one cell can make; bigger blasts lose proportionally less). Air and gas nothing, liquids and
 * loose powders a little, solids more the tougher they are, unbreakable rock most: so a thick wall
 * shelters what's behind it.
 */
const ABSORB = Float32Array.from(MATERIALS, (d) =>
  d.kind === 'empty' || d.kind === 'gas'
    ? 0
    : d.kind === 'liquid'
      ? 0.04
      : d.kind === 'powder'
        ? 0.05
        : d.indestructible
          ? 0.3 + 0.4 * (d.toughness ?? 0.5)
          : 0.1 + 0.4 * (d.toughness ?? 0),
);
/**
 * Blasts at least this big (nitroglycerin's) fracture stone, splitting it with fissures. Concrete
 * and obsidian, the bunker materials, give only to combined charges (bigger than one cell can make).
 */
const FRACTURE_RADIUS = 8;
const FRACTURE_AT = Uint8Array.from(MATERIALS, (d) => (d.id === M.Concrete || d.id === M.Obsidian ? MAX_BLAST_RADIUS + 1 : FRACTURE_RADIUS));
/** Unbreakable-to-ordinary-blasts rock (stone, concrete, obsidian): it fractures instead. */
const ROCK = Uint8Array.from(MATERIALS, (d) => (d.indestructible && (d.toughness ?? 0) > 0 ? 1 : 0));
/**
 * Volcanic winter: ash grains thrown up off the top of the grid join a veil high in the sky. At
 * VEIL_FULL grains it's at its thickest, dimming the sun by VEIL_DIMS and chilling the air by
 * VEIL_CHILL degrees; each grain stays up about VEIL_SETTLE frames, then falls back as ash.
 */
const VEIL_FULL = 200;
const VEIL_DIMS = 0.7;
const VEIL_CHILL = 8;
const VEIL_SETTLE = 5400;
/** Of the sun's warmth, the share snow takes in (it reflects the rest: its albedo). */
const SNOW_ABSORBS = 0.2;
/** A bimetal strip this warm (or warmer) has bent shut: it carries a pulse. */
const BIMETAL_CLOSES = 60;
/** Conductors that pass a pulse only sometimes (see World.gateOpen). */
const GATED = Uint8Array.from(MATERIALS, (d) => (d.id === M.SolarCell || d.id === M.Bimetal ? 1 : 0));
/** The chance, each time the sun reaches it, that ash lying on snow melts the snow under it. */
const DIRTY_SNOW = 0.02;
/** The mineral sweep runs every MINERAL_EVERY frames over one of MINERAL_STRIPS strips of rows. */
const MINERAL_EVERY = 16;
const MINERAL_STRIPS = 16;
/** Rock that crystals grow on (or out of), crystals already grown included. */
const CRYSTAL_BED = Uint8Array.from(MATERIALS, (d) => ([M.Stone, M.Basalt, M.Quartz, M.Stalactite] as MaterialId[]).includes(d.id) ? 1 : 0);
/** Rock that frost can split, and the chance water freezing against it does. */
const WEDGES = Uint8Array.from(MATERIALS, (d) => ([M.Stone, M.Concrete, M.Brick, M.Basalt] as MaterialId[]).includes(d.id) ? 1 : 0);
const WEDGE_CHANCE = 0.25;
/** Chance that water freezing shut against glass bursts it. */
const BURST_CHANCE = 0.3;
/** Blasts at least this big set off avalanches, out to this many times their outer radius (at most AVALANCHE_MAX cells). */
const AVALANCHE_FROM = 4;
const AVALANCHE_REACH = 4;
const AVALANCHE_MAX = 90;
/** One fissure for each this much blast radius, up to MAX_FISSURES. */
const FISSURE_EVERY = 4;
const MAX_FISSURES = 10;
/** Rock a fissure can run through. */
const SPLITS = Uint8Array.from(MATERIALS, (d) => ([M.Stone, M.Obsidian, M.Concrete, M.Basalt, M.Brick] as MaterialId[]).includes(d.id) ? 1 : 0);
/** On a freezing night, the chance a visit of the cold leaves frost under a pane of glass. */
const FROST_ON_GLASS = 0.05;
/** Burning glass: the narrowest lens that focuses, how far either side a lens can reach, and how
 * many rows down from where the light meets the glass to look for its widest row. */
const LENS_MIN = 5;
const LENS_MAX = 24;
const LENS_ROWS = 6;
/** Focused light heats this many times faster than plain sunshine (as well as hotter). */
const LENS_HEAT = 3;
/** A cell inside the radius reached with less strength than this is only shaken, not destroyed. */
const SHELTERED = 0.3;
/** Blasts at least this big leave a mushroom of smoke and a flash. */
const BIG_BLAST = 16;

/** Frames a fish stays stunned after a blast (counted down in its `vel`). */
const FISH_STUN = 150;

/** Flight velocities are stored in 1/SUB cells per frame, so they fit an Int8Array. */
export const SUB = 8;
/** Downward acceleration of particles in flight, in 1/SUB cells per frame per frame. */
const GRAVITY = 2;

const N4: readonly (readonly [number, number])[] = [
  [0, -1],
  [-1, 0],
  [1, 0],
  [0, 1],
];
/** The eight neighbours as flat offset arrays, for hot loops. */
const DX8 = Int8Array.of(-1, 0, 1, -1, 1, -1, 0, 1);
const DY8 = Int8Array.of(-1, -1, -1, 0, 0, 1, 1, 1);

export class World {
  readonly width: number;
  readonly height: number;
  readonly size: number;
  readonly mat: Uint8Array;
  readonly shade: Uint8Array;
  readonly life: Int16Array;
  readonly burn: Int16Array;
  readonly vel: Uint8Array;
  readonly vx: Int8Array;
  readonly vy: Int8Array;
  readonly charge: Uint8Array;
  /**
   * 1 for a powder drawn with "fixed" on (`drawFixed`): it stays where it was put instead of
   * falling or sliding (it still burns, melts and reacts). Anything that becomes something else
   * loses it.
   */
  readonly pinned: Uint8Array;
  /**
   * With structural collapse on: each structural cell's distance (in cells) from support, through
   * structure, counting sideways and hanging steps but not climbing a column (see updateSupport).
   * It belongs to the position, like `stamp`, not to the material moving through it: only things
   * that don't move (static structure and pinned powders) use it, so swap() leaves it alone.
   */
  readonly support: Uint8Array;
  /** Where the pointer is over the grid (-1: not over it), set by the UI each frame: watching stone stops when watched. */
  watchX = -1;
  watchY = -1;
  /** Structural collapse: unsupported stone, brick, glass and pinned powders give way (the Collapse button). */
  collapse = false;
  /** While set, powders drawn with the brush or the shape tools are pinned (see `pinned`). */
  drawFixed = false;

  /** Stasis pockets that registered last frame (their x, y), which slow the cells around them this frame. */
  private readonly stasisX = new Int32Array(MAX_STASIS);
  private readonly stasisY = new Int32Array(MAX_STASIS);
  private stasisCount = 0;
  /** ...and those registering this frame, for the next. */
  private readonly stasisNextX = new Int32Array(MAX_STASIS);
  private readonly stasisNextY = new Int32Array(MAX_STASIS);
  private stasisNextCount = 0;

  /** A stasis pocket at (x, y) slows time around it next frame (called from its behaviour). */
  holdStasis(x: number, y: number): void {
    if (this.stasisNextCount >= MAX_STASIS) return;
    this.stasisNextX[this.stasisNextCount] = x;
    this.stasisNextY[this.stasisNextCount++] = y;
  }

  /** Linked gates that registered last frame (cell indices), and those registering this frame. */
  private readonly gates = new Int32Array(MAX_GATES);
  private gatesFound = 0;
  private readonly gatesNext = new Int32Array(MAX_GATES);
  private gatesNextCount = 0;

  /** A linked gate at cell i is open next frame (called from its behaviour). */
  holdGate(i: number): void {
    if (this.gatesNextCount < MAX_GATES) this.gatesNext[this.gatesNextCount++] = i;
  }

  /** How many linked gates were open last frame. */
  get gateCount(): number {
    return this.gatesFound;
  }

  /** The cell index of open gate k (0 to gateCount - 1). It may since have been erased: check the cell. */
  gateAt(k: number): number {
    return this.gates[k];
  }

  /** Whether (x, y) lies within reach of a stasis pocket this frame. */
  private inStasis(x: number, y: number): boolean {
    for (let k = 0; k < this.stasisCount; k++) {
      const dx = x - this.stasisX[k];
      const dy = y - this.stasisY[k];
      if (dx * dx + dy * dy <= STASIS_REACH * STASIS_REACH) return true;
    }
    return false;
  }

  /** Whether a cell of material m can be pinned: a powder that isn't alive (worms and seeds move by themselves). */
  canPin(m: MaterialId): boolean {
    return PINNABLE[m] === 1;
  }
  /** Current temperatures. Double-buffered, so this array is replaced every frame: don't hold on to it. */
  temp: Float32Array;
  private tempBack: Float32Array;
  readonly rng: Rng;
  /** Frames simulated so far. */
  frame = 0;
  /** Sideways wind, -1 (full left) to 1 (full right). Pushes gases and falling particles. */
  wind = 0;
  /**
   * Audible events since the UI last looked (it reads and zeroes these; the simulation itself makes
   * no sound): explosions and the biggest radius among them, lightning strikes, frames of charge
   * building before a strike (corona), acid eating something, fireworks bursting, popcorn popping,
   * glass shattering in a blast, ice cracking (melting, or a pond skinning over).
   */
  /** Running totals of one-off events since the world was made (the sound zeroes `noise` every frame; goals read these). */
  readonly totals = { blasts: 0, strikes: 0 };
  readonly noise = { blasts: 0, blastRadius: 0, strikes: 0, corona: 0, fizzes: 0, bursts: 0, pops: 0, shatters: 0, cracks: 0, tolls: 0, rings: 0, zaps: 0 };
  /**
   * Sunshine, 0 (none) to 1 (full). Light comes straight down each column and warms the first thing
   * it reaches, which may also change (`sunlit` in the material table): water evaporates, clouds burn off.
   * Below 0 it's a clear night, down to -1: the first thing under the open sky in each column loses
   * heat to it, towards NIGHT_CHILL below ambient, and may change (`night`). Whatever is under a
   * cloud or a roof stays warm.
   */
  sun = 0;
  /**
   * Frames in a whole day and night (0: no cycle, `sun` stays as set). While cycling, `sun` follows
   * the time of day, starting at sunrise when `dayClock` is 0.
   */
  dayLength = 0;
  /** Frames since sunrise of the first day; step() advances it while `dayLength` is set. */
  dayClock = 0;
  /**
   * The air's temperature, which ordinary materials settle to (AMBIENT_TEMP, room temperature, unless
   * the seasons are on). Whole degrees, so cells settle exactly and the temperature pass's fast path
   * takes over between changes.
   */
  ambient = AMBIENT_TEMP;
  /**
   * Seasons: with `yearLength` set (frames in a year), `ambient` follows the time of year
   * (`seasonAt`), starting at the beginning of spring when `yearClock` is 0, and the sun is weaker
   * in winter. Meant to run with `dayLength`.
   */
  yearLength = 0;
  yearClock = 0;
  /**
   * Volcanic ash thrown high into the sky (off the top of the grid), counted in grains: a veil
   * spread across the stratosphere. It dims the sun and chills the air (a volcanic winter) for a
   * while, settling out a grain at a time as a slow fall of ash.
   */
  veil = 0;
  /** Whole degrees the veil is taking off `ambient` now. */
  chill = 0;
  /** How thick the veil is, 0..1. */
  get haze(): number {
    return Math.min(1, this.veil / VEIL_FULL);
  }
  /** Set `ambient` back to the plain air's temperature (seasons off), less the veil's chill. */
  resetAmbient(): void {
    if (this.yearLength === 0) this.ambient = AMBIENT_TEMP - this.chill;
  }
  /** Gusty wind: while set, step() varies `wind` smoothly, in strength and now and then in direction. */
  gusty = false;
  /**
   * Open edges: instead of walls, the grid's edges let things leave. Sand, liquids and creatures
   * fall out of the bottom, liquids and gases flow out of the sides, gases rise out of the top,
   * clouds sail off a side the wind is blowing towards, and anything flying off the grid is gone.
   * Solid things (stone, wood, walls you draw) stay put, so you can build a floor. (`get` still
   * reports Stone outside the grid either way: things reaching an open edge drain away instead.)
   */
  openEdges = false;
  /** Frame number in which each cell last moved or was created; such cells are skipped. */
  private readonly stamp: Uint32Array;
  /** Scratch for levelLiquids: the body each liquid cell was found in this pass, and a queue. */
  private readonly levelMark: Uint32Array;
  private readonly levelQueue: Int32Array;
  private levelPass = 0;
  private explosionsThisFrame = 0;
  /** This frame's explosions (centre and radius), for figures caught in them. */
  readonly blastX = new Int32Array(MAX_EXPLOSIONS_PER_FRAME);
  readonly blastY = new Int32Array(MAX_EXPLOSIONS_PER_FRAME);
  readonly blastR = new Int32Array(MAX_EXPLOSIONS_PER_FRAME);
  blastCount = 0;
  /** Frames left of a big blast's flash (the renderer whitens the picture while it lasts). */
  flash = 0;
  /** Scratch for gathering a combined charge: its cells, and a mark per cell (by generation). */
  private readonly chargeQueue = new Int32Array(MAX_CHARGE_CELLS);
  private readonly chargeMark: Uint32Array;
  private chargeGen = 0;
  /** What each cell struck by the current blast held before it was struck (rays soak by this). */
  private readonly blastBefore: Uint8Array;
  /** The figures living in the world (see figures.ts): not cells, drawn over the grid. */
  readonly figures: Figure[] = [];
  /** Numbers each new figure (for its colours), and counts figures that have died. */
  figureSerial = 0;
  figureDeaths = 0;
  /** Bee stings figures have taken (see figures.ts). */
  figureStings = 0;
  /** How many more cells vents may release this frame (refilled by step(); see MAX_VENT_CELLS_PER_FRAME). */
  ventBudget = 0;
  /**
   * How many cells of each material the simulation itself has created (in step(), not by the brush
   * or by loading a scene). Discovery mode watches this to unlock materials.
   */
  readonly created: Uint32Array = new Uint32Array(MATERIALS.length);
  private stepping = false;

  constructor(width: number, height: number, seed?: number) {
    this.width = width;
    this.height = height;
    this.size = width * height;
    this.mat = new Uint8Array(this.size);
    this.shade = new Uint8Array(this.size);
    this.life = new Int16Array(this.size);
    this.burn = new Int16Array(this.size);
    this.vel = new Uint8Array(this.size);
    this.vx = new Int8Array(this.size);
    this.vy = new Int8Array(this.size);
    this.charge = new Uint8Array(this.size);
    this.pinned = new Uint8Array(this.size);
    this.support = new Uint8Array(this.size);
    this.temp = new Float32Array(this.size).fill(AMBIENT_TEMP);
    this.tempBack = new Float32Array(this.size).fill(AMBIENT_TEMP);
    this.stamp = new Uint32Array(this.size);
    this.levelMark = new Uint32Array(this.size);
    this.chargeMark = new Uint32Array(this.size);
    this.blastBefore = new Uint8Array(this.size);
    this.levelQueue = new Int32Array(this.size);
    this.rng = new Rng(seed);
  }

  // ---------------------------------------------------------------- cell access

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  idx(x: number, y: number): number {
    return y * this.width + x;
  }

  /** Material at (x, y). Outside the grid counts as Stone, i.e. a solid wall. */
  get(x: number, y: number): MaterialId {
    return this.inBounds(x, y) ? (this.mat[y * this.width + x] as MaterialId) : M.Stone;
  }

  /** Material definition at (x, y); outside the grid counts as Stone. */
  defAt(x: number, y: number): MaterialDef {
    return MATS[this.get(x, y)];
  }

  /** True if any cell within `r` (a square) of (x, y) holds material m. */
  near(x: number, y: number, r: number, m: MaterialId): boolean {
    for (let dy = -r; dy <= r; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= this.height) continue;
      for (let dx = -r; dx <= r; dx++) {
        const nx = x + dx;
        if (nx >= 0 && nx < this.width && this.mat[ny * this.width + nx] === m) return true;
      }
    }
    return false;
  }

  /** True if any of the 4 neighbours of (x, y) is open air. */
  touchesAir(x: number, y: number): boolean {
    return (
      this.get(x - 1, y) === M.Empty ||
      this.get(x + 1, y) === M.Empty ||
      this.get(x, y - 1) === M.Empty ||
      this.get(x, y + 1) === M.Empty
    );
  }

  /** True for walls, static materials and powders (things fluids can't pass through). */
  isSolid(x: number, y: number): boolean {
    if (!this.inBounds(x, y)) return true;
    const kind = MATS[this.mat[y * this.width + x]].kind;
    return kind === 'static' || kind === 'powder';
  }

  /** Place a fresh particle at (x, y). Ignored outside the grid. */
  set(x: number, y: number, m: MaterialId): void {
    if (this.inBounds(x, y)) this.setCell(y * this.width + x, m);
  }

  /**
   * Replace cell i with a fresh particle of material m (new colour shade and lifetime, not burning,
   * not moving, at room temperature or its own heat source's temperature).
   * The new particle does not act until the next frame.
   */
  setCell(i: number, m: MaterialId): void {
    const def = MATS[m];
    this.mat[i] = m;
    this.shade[i] = (this.rng.next() * SHADES) | 0;
    this.life[i] = def.lifetime ? this.rng.int(def.lifetime[0], def.lifetime[1]) : 0;
    this.burn[i] = 0;
    this.vel[i] = 0;
    this.vx[i] = 0;
    this.vy[i] = 0;
    this.charge[i] = 0;
    this.pinned[i] = 0;
    this.support[i] = 0;
    this.temp[i] = def.heat ? def.heat.temp : (def.startTemp ?? AMBIENT_TEMP);
    this.stamp[i] = this.frame;
    if (this.stepping) this.created[m]++;
  }

  /**
   * Like setCell, but keeps the cell's temperature (for melting, boiling, cooling to stone...),
   * unless the new material has a `startTemp`.
   */
  transform(i: number, m: MaterialId): void {
    const t = this.temp[i];
    this.setCell(i, m);
    // A material with its own starting temperature (frost, molten metal) takes that instead.
    if (MATS[m].startTemp === undefined) this.temp[i] = t;
  }

  /** Throw particle i with a velocity in cells per frame (positive y is down). */
  launch(i: number, vxCells: number, vyCells: number): void {
    // Thrown, a fixed grain comes loose.
    this.pinned[i] = 0;
    this.vx[i] = Math.max(-127, Math.min(127, Math.round(vxCells * SUB)));
    this.vy[i] = Math.max(-127, Math.min(127, Math.round(vyCells * SUB)));
  }

  /** Swap two cells (all their state) and mark both as moved this frame. */
  swap(a: number, b: number): void {
    const { mat, shade, life, burn, vel, vx, vy, temp, charge, pinned } = this;
    let t: number;
    t = mat[a]; mat[a] = mat[b]; mat[b] = t;
    t = shade[a]; shade[a] = shade[b]; shade[b] = t;
    t = life[a]; life[a] = life[b]; life[b] = t;
    t = burn[a]; burn[a] = burn[b]; burn[b] = t;
    t = vel[a]; vel[a] = vel[b]; vel[b] = t;
    t = vx[a]; vx[a] = vx[b]; vx[b] = t;
    t = vy[a]; vy[a] = vy[b]; vy[b] = t;
    t = temp[a]; temp[a] = temp[b]; temp[b] = t;
    t = charge[a]; charge[a] = charge[b]; charge[b] = t;
    t = pinned[a]; pinned[a] = pinned[b]; pinned[b] = t;
    this.stamp[a] = this.frame;
    this.stamp[b] = this.frame;
  }

  clear(): void {
    this.mat.fill(M.Empty);
    this.shade.fill(0);
    this.life.fill(0);
    this.burn.fill(0);
    this.vel.fill(0);
    this.vx.fill(0);
    this.vy.fill(0);
    this.charge.fill(0);
    this.pinned.fill(0);
    this.support.fill(0);
    this.stasisCount = this.stasisNextCount = 0;
    this.gatesFound = this.gatesNextCount = 0;
    this.figures.length = 0;
    this.flash = 0;
    this.veil = this.chill = 0;
    this.resetAmbient();
    this.temp.fill(AMBIENT_TEMP);
    this.tempBack.fill(AMBIENT_TEMP);
    this.stamp.fill(0);
  }

  /** Number of cells holding material m. */
  count(m: MaterialId): number {
    let n = 0;
    for (let i = 0; i < this.size; i++) if (this.mat[i] === m) n++;
    return n;
  }

  // ---------------------------------------------------------------- drawing

  /**
   * Brush: fill a disc with material m. Particles only go into empty cells; Empty (the eraser)
   * clears everything; Fire also sets flammable cells alight; Lightning sparks conductors. Loose materials are scattered a
   * little so they look poured rather than stamped.
   */
  paint(cx: number, cy: number, radius: number, m: MaterialId): void {
    const r = Math.max(0, Math.floor(radius));
    const r2 = r * r + r;
    const kind = MATS[m].kind;
    // Drawn fixed, a powder goes down solid, as drawn; otherwise loose materials are scattered a little.
    const pin = this.drawFixed && PINNABLE[m] === 1;
    const scatter = r === 0 || kind === 'static' || pin ? 1 : 0.5;
    if (m === M.Empty) eraseFigures(this, cx, cy, r);
    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= this.height) continue;
      for (let dx = -r; dx <= r; dx++) {
        const x = cx + dx;
        if (x < 0 || x >= this.width || dx * dx + dy * dy > r2) continue;
        const i = y * this.width + x;
        const t = this.mat[i];
        if (m === M.Empty) {
          if (t !== M.Empty) this.setCell(i, M.Empty);
        } else if (t === M.Empty) {
          if (this.rng.chance(scatter)) {
            this.setCell(i, m);
            if (pin) this.pinned[i] = 1;
          }
        } else if (m === M.Fire) {
          this.ignite(i);
        } else if (m === M.Lightning) {
          this.electrify(i);
        }
      }
    }
  }

  /**
   * Draw material m into each of the first `count` cells listed (from rasterShape), by the brush's
   * rules but solid, with no scattering: the shape tools.
   */
  paintCells(cells: Int32Array, count: number, m: MaterialId): void {
    const pin = this.drawFixed && PINNABLE[m] === 1;
    for (let k = 0; k < count; k++) {
      const i = cells[k];
      const t = this.mat[i];
      if (m === M.Empty) {
        if (this.figures.length > 0 && figureAt(this, i % this.width, (i / this.width) | 0)) eraseFigures(this, i % this.width, (i / this.width) | 0, 0);
        if (t !== M.Empty) this.setCell(i, M.Empty);
      } else if (t === M.Empty) {
        this.setCell(i, m);
        if (pin) this.pinned[i] = 1;
      } else if (m === M.Fire) {
        this.ignite(i);
      } else if (m === M.Lightning) {
        this.electrify(i);
      }
    }
  }

  /**
   * The replace brush: within the disc, turn every cell of material `from` into `to` (or, if `from`
   * is Empty, every cell that isn't empty). Empty space stays empty.
   */
  replace(cx: number, cy: number, radius: number, from: MaterialId, to: MaterialId): void {
    const r = Math.max(0, Math.floor(radius));
    const r2 = r * r + r;
    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= this.height) continue;
      for (let dx = -r; dx <= r; dx++) {
        const x = cx + dx;
        if (x < 0 || x >= this.width || dx * dx + dy * dy > r2) continue;
        const i = y * this.width + x;
        const t = this.mat[i];
        if (t === M.Empty || t === to || (from !== M.Empty && t !== from)) continue;
        this.setCell(i, to);
        if (this.drawFixed && PINNABLE[to] === 1) this.pinned[i] = 1;
      }
    }
  }

  /** The replace brush along a line, for smooth strokes when the pointer moves fast. */
  replaceLine(x0: number, y0: number, x1: number, y1: number, radius: number, from: MaterialId, to: MaterialId): void {
    const dist = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    const stride = Math.max(1, Math.floor(radius / 2));
    const steps = Math.max(1, Math.ceil(dist / stride));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      this.replace(Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t), radius, from, to);
    }
  }

  /** Paint along a line, for smooth strokes when the pointer moves fast. */
  paintLine(x0: number, y0: number, x1: number, y1: number, radius: number, m: MaterialId): void {
    const dist = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    const stride = Math.max(1, Math.floor(radius / 2));
    const steps = Math.max(1, Math.ceil(dist / stride));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      this.paint(Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t), radius, m);
    }
  }

  // ---------------------------------------------------------------- fire

  /**
   * Set cell i alight if it is flammable and not already burning. Returns true if it caught.
   * The cell doesn't act again until next frame.
   */
  ignite(i: number): boolean {
    const def = MATS[this.mat[i]];
    if (def.flammability <= 0 || this.burn[i] > 0) return false;
    // Materials with no burn time (nitroglycerin) get a short fuse instead.
    this.burn[i] = def.burnTime[1] > 0 ? this.rng.int(def.burnTime[0], def.burnTime[1]) : this.rng.int(1, 4);
    // Like a new particle, a cell that has just caught fire waits until next frame to act,
    // so fire spreads the same way whichever direction the scan runs.
    this.stamp[i] = this.frame;
    return true;
  }

  /** Start an electric pulse in cell i if it conducts and isn't already charged. Returns true if it did. */
  electrify(i: number): boolean {
    if (!CONDUCTS[this.mat[i]] || this.charge[i] !== 0) return false;
    if (this.mat[i] === M.Bimetal && this.temp[i] < BIMETAL_CLOSES) return false;
    this.charge[i] = CHARGE_ACTIVE;
    return true;
  }

  /**
   * For a lightning bolt coming down from (x, y): the column of a figure within `reach` either side
   * standing exposed and higher than anything around it, which draws the strike (now and then), or -1.
   */
  figureInTheOpen(x: number, y: number, reach: number): number {
    return this.figures.length > 0 ? exposedFigure(this, x, y, reach) : -1;
  }

  /** Whether a figure is standing on cell (x, y) (a pressure plate feels its weight). */
  figureOn(x: number, y: number): boolean {
    return this.figures.length > 0 && figureStandingOn(this, x, y);
  }

  /** Where and when the last lightning bolt struck (figures nearby are startled by the thunder). */
  strikeX = 0;
  strikeY = 0;
  strikeFrame = -1;

  /** Whether cell i is carrying a live pulse this frame (a figure touching it gets a shock). */
  pulseAt(i: number): boolean {
    return this.charge[i] === CHARGE_ACTIVE;
  }

  /**
   * Whether a pulse has just arrived beside (x, y): a neighbouring conductor's charge is active,
   * having reached it in this frame's electricity pass. (A pulse a cell sent out itself has already
   * cooled a step by its next turn, so this sees only pulses coming in.)
   */
  pulseBeside(x: number, y: number): boolean {
    const { width: w, charge } = this;
    return (
      (x > 0 && charge[y * w + x - 1] === CHARGE_ACTIVE) ||
      (x < w - 1 && charge[y * w + x + 1] === CHARGE_ACTIVE) ||
      (y > 0 && charge[(y - 1) * w + x] === CHARGE_ACTIVE) ||
      (y < this.height - 1 && charge[(y + 1) * w + x] === CHARGE_ACTIVE)
    );
  }

  /** Whether sunlight reaches (x, y): the sun is out and everything above it lets light through. */
  inSunlight(x: number, y: number): boolean {
    if (this.sun <= 0 || !this.inBounds(x, y)) return false;
    for (let i = (y - 1) * this.width + x; i >= 0; i -= this.width) if (!TRANSPARENT[this.mat[i]]) return false;
    return true;
  }

  /** Give each flammable neighbour of (x, y) its own chance (its flammability) of catching fire. */
  igniteNeighbours(x: number, y: number): void {
    // Plain index loops (no destructuring): this runs for every burning cell, every frame.
    const { width: w, height: h, mat, burn } = this;
    for (let k = 0; k < 8; k++) {
      const nx = x + DX8[k];
      const ny = y + DY8[k];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const n = ny * w + nx;
      const t = mat[n];
      if (FLAMMABLE[t] && burn[n] === 0 && this.rng.chance(MATS[t].flammability)) this.ignite(n);
    }
  }

  // ---------------------------------------------------------------- explosions

  /**
   * Blast at (cx, cy). Everything destructible within `radius` (capped at MAX_BLAST_RADIUS) is
   * cleared, some of it to fire. In a ring beyond that, loose particles are thrown outwards (they fly
   * on later frames), flammable ones may catch, and other explosives get a short fuse, so chains
   * spread over several frames instead of recursing. Returns false, doing nothing, if this frame's
   * explosion budget (MAX_EXPLOSIONS_PER_FRAME, reset by step()) is spent; try again next frame.
   */
  explode(cx: number, cy: number, radius: number): boolean {
    if (this.explosionsThisFrame >= MAX_EXPLOSIONS_PER_FRAME) return false;
    this.blastX[this.explosionsThisFrame] = cx;
    this.blastY[this.explosionsThisFrame] = cy;
    this.blastR[this.explosionsThisFrame] = Math.max(1, Math.min(Math.round(radius), MAX_CHARGE_RADIUS));
    this.explosionsThisFrame++;
    this.blastCount = this.explosionsThisFrame;

    const r = Math.max(1, Math.min(Math.round(radius), MAX_CHARGE_RADIUS));
    this.noise.blasts++;
    this.totals.blasts++;
    if (r > this.noise.blastRadius) this.noise.blastRadius = r;
    const outer = r + Math.ceil(r * 0.75);
    const blast = this.blast;
    blast.cx = cx;
    blast.cy = cy;
    blast.r = r;
    blast.r2 = r * r;
    blast.outer = outer;
    // Bigger blasts hit harder at the same fraction of their radius, and punch through more.
    blast.power = 0.6 + 0.4 * Math.min(2, r / MAX_BLAST_RADIUS);
    const soak = MAX_BLAST_RADIUS / Math.max(r, MAX_BLAST_RADIUS);
    const o2 = outer * outer;
    const { width: w, height: h, mat } = this;
    const mark = this.chargeMark;
    const before = this.blastBefore;
    const gen = ++this.chargeGen;

    // Rays from the centre to every cell on the edge of the blast's square: together they cross
    // every cell inside it. Each cell is struck once, by the first ray to reach it, with that ray's
    // strength; a ray weakens as it crosses material (by ABSORB, as it was before the blast), so
    // whatever lies behind a thick wall is sheltered.
    if (cx >= 0 && cy >= 0 && cx < w && cy < h) {
      const c = cy * w + cx;
      mark[c] = gen;
      before[c] = mat[c];
      this.strike(c, 0, 0, 0, 1);
    }
    for (let side = 0; side < 4; side++) {
      for (let t = -outer; t < outer; t++) {
        const ex = side === 0 ? t : side === 1 ? outer : side === 2 ? -t : -outer;
        const ey = side === 0 ? -outer : side === 1 ? t : side === 2 ? outer : -t;
        let energy = 1;
        for (let k = 1; k <= outer; k++) {
          const dx = Math.round((ex * k) / outer);
          const dy = Math.round((ey * k) / outer);
          const d2 = dx * dx + dy * dy;
          if (d2 > o2) break;
          const x = cx + dx;
          const y = cy + dy;
          if (x < 0 || y < 0 || x >= w || y >= h) break;
          const i = y * w + x;
          if (mark[i] !== gen) {
            mark[i] = gen;
            before[i] = mat[i];
            this.strike(i, dx, dy, d2, energy);
          }
          // Rock that gave way (fractured) passes the blast on more easily than rock that held.
          energy -= ABSORB[before[i]] * soak * (ROCK[before[i]] && mat[i] !== before[i] ? 0.4 : 1);
          if (energy <= 0) break;
        }
      }
    }
    if (r >= FRACTURE_RADIUS) this.fissures(cx, cy, r);
    if (r >= AVALANCHE_FROM) this.avalanche(cx, cy, outer);
    if (r >= BIG_BLAST) this.mushroom(cx, cy, r);
    return true;
  }

  /** The blast now going off, for strike(). */
  private readonly blast = { cx: 0, cy: 0, r: 0, r2: 0, outer: 0, power: 1 };

  /**
   * One cell struck by the blast in `blast`, at offset (dx, dy) from its centre, with the strength
   * left in the ray that reached it (1 in the open, less behind cover). Inside the radius, with
   * strength enough, it's destroyed (tough materials only near the centre of a strong blast);
   * further out, or sheltered, it's thrown, lit, stunned or has its fuse lit.
   */
  private strike(i: number, dx: number, dy: number, d2: number, energy: number): void {
    const { r, r2, outer, power } = this.blast;
    const def = MATS[this.mat[i]];
    if (d2 <= r2 && energy >= SHELTERED) {
      // A diamond crushed in a blast, now and then, collapses into a gravity knot.
      if (def.id === M.Diamond && this.rng.chance(0.25)) {
        this.setCell(i, M.GravityKnot);
        return;
      }
      // Tough materials take a strong enough blast to break: short of that they crack, or hold.
      const tough = TOUGHNESS[def.id];
      if (tough > 0) {
        const s = (1 - Math.sqrt(d2) / (r + 0.5)) * power * energy;
        const crack = CRACKS[def.id];
        if (def.indestructible) {
          // Rock gives only to strong blasts (nitroglycerin, dynamite and up): pulverised right at
          // the heart, cracked to gravel around it.
          if (r < FRACTURE_AT[def.id] || s < tough || crack < 0) return;
          if (s >= tough * 1.5) this.setCell(i, this.rng.chance(0.2) ? M.Fire : M.Empty);
          else this.setCell(i, crack as MaterialId);
          this.noise.cracks++;
          return;
        }
        if (s < tough) {
          if (crack >= 0 && s >= tough * 0.5) this.setCell(i, crack as MaterialId);
          return;
        }
      }
      if (GLASSY[def.id]) this.noise.shatters++;
      if (def.shattersInto !== undefined) this.setCell(i, def.shattersInto);
      else if (!def.indestructible) this.setCell(i, this.rng.chance(0.25) ? M.Fire : M.Empty);
      return;
    }
    if (def.kind === 'empty') return;
    if (def.explosive) {
      if (this.burn[i] === 0) {
        this.burn[i] = this.rng.int(2, 6);
        this.stamp[i] = this.frame;
      }
      return;
    }
    // Fish at the edge of a blast are stunned: they float up, and come round a little later.
    if (def.id === M.Fish && energy > 0.2) this.vel[i] = FISH_STUN;
    if (def.flammability > 0 && this.rng.chance(0.5 * energy)) this.ignite(i);
    if ((def.kind === 'powder' || def.kind === 'liquid') && d2 > 0) {
      // Faster nearer the blast, with a kick upwards; slower behind cover.
      const dist = Math.sqrt(d2);
      const speed = (1.5 + (outer - dist) * 0.6 + this.rng.next() * 1.5) * energy;
      this.launch(i, (dx / dist) * speed, (dy / dist) * speed - 1.5 * energy);
    }
  }

  /**
   * A blast shakes loose snow lying on slopes around it, out to AVALANCHE_REACH times its outer
   * radius: any snow with open air beside it or diagonally below is thrown a little downhill (away
   * from the blast's side), and the snow above it follows, so a snowfield slides.
   */
  private avalanche(cx: number, cy: number, outer: number): void {
    const reach = Math.min(AVALANCHE_MAX, outer * AVALANCHE_REACH);
    const { width: w, height: h, mat } = this;
    for (let y = Math.max(0, cy - reach); y < Math.min(h - 1, cy + reach); y++) {
      for (let x = Math.max(1, cx - reach); x < Math.min(w - 1, cx + reach); x++) {
        const i = y * w + x;
        if (mat[i] !== M.Snow) continue;
        const left = mat[i + w - 1] === EMPTY || mat[i - 1] === EMPTY;
        const right = mat[i + w + 1] === EMPTY || mat[i + 1] === EMPTY;
        if (!left && !right) continue;
        if (!this.rng.chance(0.6)) continue;
        // Downhill: to the open side (away from the blast if both are open).
        const d = left && right ? (x < cx ? -1 : 1) : left ? -1 : 1;
        this.launch(i, d * (0.6 + this.rng.next() * 1.2), 0.3);
      }
    }
  }

  /**
   * A strong blast in rock splits it: a few jagged fissures (one per FISSURE_EVERY of radius, up to
   * MAX_FISSURES) start inside the blast and run outward through rock (stone, obsidian, concrete,
   * basalt, brick) up to twice the radius, opening a crack a cell wide (now and then left as
   * gravel). A fissure stops where it leaves rock beyond the blast. Bounded: at most
   * MAX_FISSURES × 2r cells.
   */
  private fissures(cx: number, cy: number, r: number): void {
    const n = Math.min(MAX_FISSURES, Math.floor(r / FISSURE_EVERY));
    const { width: w, height: h, mat } = this;
    for (let f = 0; f < n; f++) {
      const angle = this.rng.next() * Math.PI * 2;
      let ax = Math.cos(angle);
      let ay = Math.sin(angle);
      const length = r * (1 + this.rng.next());
      let px = cx + ax * r * 0.5;
      let py = cy + ay * r * 0.5;
      let lx = Math.round(px);
      let ly = Math.round(py);
      for (let k = 0; k < length; k++) {
        // A jagged path: the heading wanders a little each step.
        const turn = (this.rng.next() - 0.5) * 0.6;
        const nax = ax * Math.cos(turn) - ay * Math.sin(turn);
        ay = ax * Math.sin(turn) + ay * Math.cos(turn);
        ax = nax;
        px += ax;
        py += ay;
        const x = Math.round(px);
        const y = Math.round(py);
        if (x < 0 || y < 0 || x >= w || y >= h) break;
        const i = y * w + x;
        if (!SPLITS[mat[i]] || r < FRACTURE_AT[mat[i]]) {
          // Out of the rock: the crack has run its course (unless it's still in the blast's crater).
          if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) break;
          lx = x;
          ly = y;
          continue;
        }
        // A diagonal step opens one of the two cells at its corner too, so the crack is joined edge
        // to edge and water or lava can run along it.
        if (x !== lx && y !== ly) {
          const j = this.rng.chance(0.5) ? ly * w + x : y * w + lx;
          if (SPLITS[mat[j]] && r >= FRACTURE_AT[mat[j]]) this.setCell(j, M.Empty);
        }
        this.setCell(i, this.rng.chance(0.15) ? M.Gravel : M.Empty);
        lx = x;
        ly = y;
      }
    }
  }

  /**
   * A big blast's aftermath: a flash, and a column of smoke and dust rising from it with a broad cap
   * (smoke has a lifetime, so it clears). Bounded by the radius.
   */
  private mushroom(cx: number, cy: number, r: number): void {
    this.flash = Math.max(this.flash, Math.min(24, r));
    const top = Math.max(1, cy - r * 2);
    for (let y = cy; y >= top; y--) {
      for (let k = 0; k < 3; k++) {
        const x = cx + this.rng.int(-2, 2);
        if (this.inBounds(x, y) && this.mat[y * this.width + x] === M.Empty) this.setCell(y * this.width + x, M.Smoke);
      }
    }
    const capR = Math.max(4, r >> 1);
    for (let dy = -capR >> 1; dy <= capR >> 1; dy++) {
      for (let dx = -capR; dx <= capR; dx++) {
        if ((dx * dx) / (capR * capR) + (4 * dy * dy) / (capR * capR) > 1 || !this.rng.chance(0.6)) continue;
        const x = cx + dx;
        const y = top + dy;
        if (this.inBounds(x, y) && this.mat[y * this.width + x] === M.Empty) this.setCell(y * this.width + x, M.Smoke);
      }
    }
  }

  // ---------------------------------------------------------------- update loop

  /** Advance the simulation by one frame. */
  step(): void {
    this.frame++;
    this.explosionsThisFrame = 0;
    this.blastCount = 0;
    if (this.flash > 0) this.flash--;
    this.ventBudget = MAX_VENT_CELLS_PER_FRAME;
    this.stepping = true;
    this.updateTemperature();
    this.updateElectricity();
    if (this.yearLength > 0) {
      const phase = (this.yearClock++ % this.yearLength) / this.yearLength;
      this.ambient = seasonAt(phase) - this.chill;
    }
    if (this.veil > 0 || this.chill !== 0) this.settleVeil();
    if (this.dayLength > 0) {
      const s = sunAt(this.dayClock++, this.dayLength);
      // Winter days are dim; summer's sun is full.
      this.sun = s > 0 && this.yearLength > 0 ? s * daylightAt((this.yearClock % this.yearLength) / this.yearLength) : s;
    }
    if (this.gusty) this.wind = gustAt(this.frame);
    if (this.sun !== 0) this.updateSunlight();
    if (this.openEdges) this.drainEdges();
    if (this.collapse) {
      this.updateSupport();
      this.updateLoad();
    }
    if (this.frame % LEVEL_EVERY === 0) this.levelLiquids();
    if (this.frame % MINERAL_EVERY === 0) this.minerals();
    // The stasis pockets that registered last frame slow time around them this frame.
    this.stasisX.set(this.stasisNextX);
    this.stasisY.set(this.stasisNextY);
    this.stasisCount = this.stasisNextCount;
    this.stasisNextCount = 0;
    this.gates.set(this.gatesNext);
    this.gatesFound = this.gatesNextCount;
    this.gatesNextCount = 0;
    const stasis = this.stasisCount > 0;
    const { width: w, height: h, mat, stamp } = this;
    const f = this.frame;
    const leftToRight = (f & 1) === 0;
    for (let y = h - 1; y >= 0; y--) {
      const row = y * w;
      for (let k = 0; k < w; k++) {
        const x = leftToRight ? k : w - 1 - k;
        const i = row + x;
        const m = mat[i];
        if (m === EMPTY || stamp[i] === f || (INERT[m] && this.burn[i] === 0)) continue;
        if (stasis && m !== STASIS && (f + i) % STASIS_SLOW !== 0 && this.inStasis(x, y)) continue;
        this.updateCell(x, y, i, MATS[m]);
      }
    }
    if (this.figures.length > 0 || this.frame % 30 === 0) updateFigures(this);
    this.stepping = false;
  }

  /**
   * With open edges, whatever has reached an edge it can leave by is gone (see `openEdges`): the
   * bottom row loses its sand, liquids and creatures, the side columns anything that isn't solid,
   * and the top row its gases. Clouds only leave by a side the wind blows towards, and never by
   * the top (they sink back down from there).
   */
  private drainEdges(): void {
    const { width: w, height: h, mat } = this;
    const bottom = (h - 1) * w;
    for (let x = 0; x < w; x++) {
      const kind = KIND[mat[bottom + x]];
      if ((kind === KIND_POWDER && this.pinned[bottom + x] === 0) || kind === KIND_LIQUID) this.setCell(bottom + x, M.Empty);
      if (KIND[mat[x]] === KIND_GAS && !IS_CLOUD[mat[x]]) this.setCell(x, M.Empty);
    }
    for (let y = 0; y < h; y++) {
      for (let side = 0; side < 2; side++) {
        const i = y * w + (side === 0 ? 0 : w - 1);
        const m = mat[i];
        const kind = KIND[m];
        if (kind === KIND_STATIC || kind === KIND_EMPTY || this.pinned[i] !== 0) continue;
        if (IS_CLOUD[m] && (this.wind === 0 || (this.wind < 0) !== (side === 0))) continue;
        this.setCell(i, M.Empty);
      }
    }
  }

  /**
   * The veil of high ash settles out, a grain at a time, falling back as ash from the top of the sky
   * (lost if something blocks it there), and chills the air in proportion to what's left.
   */
  private settleVeil(): void {
    if (this.veil > 0 && this.rng.chance(Math.min(1, this.veil / VEIL_SETTLE))) {
      this.veil--;
      const x = this.rng.int(0, this.width - 1);
      if (this.mat[x] === M.Empty) this.setCell(x, M.Ash);
    }
    const chill = Math.round(VEIL_CHILL * this.haze);
    if (chill !== this.chill) {
      this.ambient += this.chill - chill;
      this.chill = chill;
    }
  }

  /**
   * Sunlight: every 4th column each frame (taking turns), light travels down from the top through
   * anything transparent and stops at the first cell that isn't. That cell warms towards a hot
   * summer surface temperature (never cooling something already hotter), and may change in the sun.
   * Whatever lies under it is in its shade.
   *
   * At night (`sun` below 0) the same cell instead loses heat to the clear sky, towards NIGHT_CHILL
   * below ambient (never warming something colder), and may change under the night sky. A cloud,
   * fog or a roof is that first cell itself, so whatever lies under it keeps warm.
   */
  private updateSunlight(): void {
    const { width: w, height: h, mat } = this;
    const t = this.temp;
    // A veil of volcanic ash high in the sky dims the day.
    const sun = this.sun > 0 && this.veil > 0 ? this.sun * (1 - VEIL_DIMS * this.haze) : this.sun;
    const night = sun < 0;
    const strength = night ? -sun : sun;
    const amb = this.ambient;
    const target = night ? amb - NIGHT_CHILL * strength : amb + SUN_WARMTH * sun;
    const heat = (night ? NIGHT_HEAT : SUN_HEAT) * strength;
    const chances = night ? NIGHT_CHANCE : SUNLIT_CHANCE;
    const end = w * h;
    for (let x = this.frame & 3; x < w; x += 4) {
      let i = x;
      let focus = 1;
      while (i < end && TRANSPARENT[mat[i]]) {
        // A freezing night frosts the underside of glass panes (melting off by day).
        if (night && amb < 0 && mat[i] === M.Glass && i + w < end && mat[i + w] === EMPTY && this.rng.chance(FROST_ON_GLASS * strength)) {
          this.setCell(i + w, M.Frost);
        }
        // Glass holds the warmth in: the night sky chills the pane, not what's under it (a greenhouse).
        if (night && mat[i] === M.Glass) break;
        // A convex lens of glass bends the day's light towards its focus (a burning glass).
        if (!night && mat[i] === M.Glass && this.lens(x, (i - x) / w)) {
          const hit = this.focused(x, (i - x) / w);
          i = hit;
          focus = this.lensFocus;
          break;
        }
        i += w;
      }
      if (i < 0 || i >= end) continue;
      const m = mat[i];
      if (night) {
        if (t[i] > target) t[i] = Math.max(target, t[i] - heat);
        const cold = NIGHT_COLD_TEMP[m];
        if (t[i] < cold) {
          this.transform(i, MATS[m].night!.cold!.into);
          this.noise.cracks++;
          if (m === M.Water) this.frostWedge(i % w, (i - (i % w)) / w);
          continue;
        }
      } else {
        // Focused, the light can drive what it lands on far hotter than plain sunshine.
        // (Snow throws most of the light back: in hard cold the sun hardly warms it.)
        const goal = m === M.Snow ? amb + (target - amb) * SNOW_ABSORBS : focus > 1 ? amb + (target - amb) * focus : target;
        if (t[i] < goal) t[i] = Math.min(goal, t[i] + heat * (focus > 1 ? LENS_HEAT : 1));
        // Dark ash lying on snow soaks up the light and melts the snow under it, even in the cold.
        // (The ash sinks as the snow goes, and the meltwater runs off over it.)
        if (m === M.Ash && i + w < end && mat[i + w] === M.Snow && this.rng.chance(DIRTY_SNOW * strength)) {
          this.transform(i + w, M.Water);
          this.swap(i, i + w);
        }
      }
      if (chances[m] > 0 && this.rng.chance(chances[m] * strength)) {
        const change = night ? MATS[m].night! : MATS[m].sunlit!;
        // What it sometimes leaves (salt from salt water) is left only where it's shallow (a tray,
        // a still, a drying pool): over deep water it stays dissolved, so a sea in the sun doesn't
        // fill up with salt.
        const other = change.sometimes && !this.deepBelow(i, m) ? change.sometimes : undefined;
        this.transform(i, other && this.rng.chance(other.chance) ? other.into : change.into);
      }
    }
  }

  /** The lens found by lens(): its focus, its width, and how concentrated the last focused ray was. */
  private lensX = 0;
  private lensY = 0;
  private lensWidth = 0;
  private lensFocus = 1;

  /**
   * Whether the glass the sunlight reaches at (x, y) is part of a convex lens: in the widest row of
   * glass below it (within a few rows), a run at least LENS_MIN wide whose middle is two or more
   * cells thick and whose ends are one. A flat pane or a slab isn't a lens. Sets lensX/lensY (the
   * focus, a lens-width below the lens) and lensWidth.
   */
  private lens(x: number, y: number): boolean {
    const { width: w, height: h, mat } = this;
    let bestL = 0;
    let lx = 0;
    let rx = 0;
    let row = y;
    for (let ry = y; ry < Math.min(h, y + LENS_ROWS) && mat[ry * w + x] === M.Glass; ry++) {
      let a = x;
      let b = x;
      while (a > 0 && x - a < LENS_MAX && mat[ry * w + a - 1] === M.Glass) a--;
      while (b < w - 1 && b - x < LENS_MAX && mat[ry * w + b + 1] === M.Glass) b++;
      if (b - a + 1 > bestL) {
        bestL = b - a + 1;
        lx = a;
        rx = b;
        row = ry;
      }
    }
    if (bestL < LENS_MIN) return false;
    const cx = (lx + rx) >> 1;
    if (this.glassThickness(cx, row) < 2 || this.glassThickness(lx, row) !== 1 || this.glassThickness(rx, row) !== 1) return false;
    this.lensX = cx;
    this.lensY = row + bestL;
    this.lensWidth = bestL;
    return true;
  }

  /** How many cells of glass stand in an unbroken column through (x, row). */
  private glassThickness(x: number, row: number): number {
    const { width: w, height: h, mat } = this;
    let n = 1;
    for (let ry = row - 1; ry >= 0 && mat[ry * w + x] === M.Glass; ry--) n++;
    for (let ry = row + 1; ry < h && mat[ry * w + x] === M.Glass; ry++) n++;
    return n;
  }

  /**
   * Follow a ray of sunlight bent by the lens from (x, y) towards the lens's focus (and on past it),
   * through anything transparent, to the first cell that isn't. Returns that cell (or -1 off the
   * grid), and sets lensFocus: how concentrated the light is there (the lens's width over the beam's
   * width at that row, at least 1).
   */
  private focused(x: number, y: number): number {
    const { width: w, height: h, mat } = this;
    const fx = this.lensX;
    const fy = this.lensY;
    const span = fy - y;
    for (let r = y + 1; r < h; r++) {
      const px = Math.round(x + ((fx - x) * (r - y)) / span);
      if (px < 0 || px >= w) return -1;
      const i = r * w + px;
      if (TRANSPARENT[mat[i]]) continue;
      const beam = (this.lensWidth * Math.abs(fy - r)) / span;
      this.lensFocus = Math.max(1, Math.min(this.lensWidth, this.lensWidth / Math.max(1, beam)));
      return i;
    }
    return -1;
  }

  /**
   * How much of a blast's strength is left after crossing the cells between (x0, y0) and (x1, y1),
   * as a blast of radius r: 1 in the open, less behind cover (see ABSORB), never below 0.
   */
  blastReaching(x0: number, y0: number, x1: number, y1: number, r: number): number {
    const soak = MAX_BLAST_RADIUS / Math.max(r, MAX_BLAST_RADIUS);
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    let energy = 1;
    for (let s = 1; s < steps && energy > 0; s++) {
      const x = Math.round(x0 + ((x1 - x0) * s) / steps);
      const y = Math.round(y0 + ((y1 - y0) * s) / steps);
      if (!this.inBounds(x, y)) break;
      energy -= ABSORB[this.mat[y * this.width + x]] * soak;
    }
    return Math.max(0, energy);
  }

  /**
   * Minerals from water, a strip of rows at a time (each cell's turn comes round every
   * MINERAL_EVERY × MINERAL_STRIPS frames, so it costs next to nothing). Water hemmed in by rock on
   * three or four sides (the bottom of a crack) lays down quartz, so a fissure slowly fills with
   * crystal from the bottom up: a geode. Water dripping out of a narrow crack (rock either side, air
   * below) leaves a stalactite at the crack's mouth.
   */
  private minerals(): void {
    const { width: w, height: h, mat } = this;
    const strip = (this.frame / MINERAL_EVERY) % MINERAL_STRIPS;
    for (let y = strip; y < h; y += MINERAL_STRIPS) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (mat[i] !== M.Water) continue;
        let rock = 0;
        if (x > 0 && CRYSTAL_BED[mat[i - 1]]) rock++;
        if (x < w - 1 && CRYSTAL_BED[mat[i + 1]]) rock++;
        if (y > 0 && CRYSTAL_BED[mat[i - w]]) rock++;
        if (y < h - 1 && CRYSTAL_BED[mat[i + w]]) rock++;
        if (rock >= 3) {
          if (this.rng.chance(0.3)) this.transform(i, M.Quartz);
        } else if (y < h - 1 && mat[i + w] === EMPTY && x > 0 && x < w - 1 && CRYSTAL_BED[mat[i - 1]] && CRYSTAL_BED[mat[i + 1]] && this.rng.chance(0.3)) {
          this.transform(i, M.Stalactite);
        }
      }
    }
  }

  /**
   * Frost wedging: water freezing at (x, y) against rock, hemmed in with no open air beside it (in a
   * crack, at the bottom of a pothole or a hollow), expands and now and then splits a cell of that
   * rock into gravel. Each freeze and thaw can widen the hole a little more, as frost makes potholes
   * in a road. Water freezing at an open surface just pushes up, and splits nothing.
   */
  frostWedge(x: number, y: number): void {
    let rock = 0;
    let pick = -1;
    let glass = 0;
    let pane = -1;
    for (let k = 0; k < 4; k++) {
      const nx = k === 0 ? x - 1 : k === 1 ? x + 1 : x;
      const ny = k === 2 ? y - 1 : k === 3 ? y + 1 : y;
      if (!this.inBounds(nx, ny)) continue;
      const n = ny * this.width + nx;
      const t = this.mat[n];
      if (t === EMPTY || KIND[t] === KIND_GAS) return;
      if (t === M.Glass) {
        glass++;
        if (pane < 0 || this.rng.chance(1 / glass)) pane = n;
        continue;
      }
      if (!WEDGES[t]) continue;
      rock++;
      if (pick < 0 || this.rng.chance(1 / rock)) pick = n;
    }
    // Water freezing shut inside glass bursts it (a bottle left out in the frost).
    if (glass > 0 && this.rng.chance(BURST_CHANCE)) {
      this.transform(pane, M.Sand);
      this.noise.cracks++;
      return;
    }
    if (rock === 0 || !this.rng.chance(WEDGE_CHANCE)) return;
    this.transform(pick, M.Gravel);
    this.noise.cracks++;
  }

  /** Whether at least DEEP_LIQUID more cells of material m lie straight below cell i. */
  private deepBelow(i: number, m: number): boolean {
    for (let k = 1; k <= DEEP_LIQUID; k++) {
      const j = i + k * this.width;
      if (j >= this.size || this.mat[j] !== m) return false;
    }
    return true;
  }

  /**
   * Structural collapse: one relaxation pass of each structural cell's distance from support, then
   * whatever reaches further than its span gives way (static structure crumbles into its loose
   * form; a pinned powder comes loose and falls). Support from below costs nothing (a column holds
   * at any height); from the side or from above, a step each. The floor, and anything solid that
   * isn't itself structural (sand at rest, metal, wood), is support. Unsupported structure climbs
   * by a cell a frame until it passes its span, so collapses ripple out rather than happening at once.
   */
  private updateSupport(): void {
    const { width: w, height: h, mat, support, pinned } = this;
    const leftToRight = (this.frame & 1) === 0;
    for (let y = h - 1; y >= 0; y--) {
      const row = y * w;
      for (let k = 0; k < w; k++) {
        const x = leftToRight ? k : w - 1 - k;
        const i = row + x;
        const m = mat[i];
        const span = SPAN[m] !== 0 ? SPAN[m] : pinned[i] !== 0 ? PINNED_SPAN : 0;
        if (span === 0) continue;
        let s = y === h - 1 ? 0 : this.supportFrom(i + w, 0);
        if (s > 0) {
          if (x > 0) s = Math.min(s, this.supportFrom(i - 1, 1));
          if (x < w - 1) s = Math.min(s, this.supportFrom(i + 1, 1));
          if (y > 0) s = Math.min(s, this.supportFrom(i - w, 1));
        }
        support[i] = s;
        if (s > span) {
          if (SPAN[m] !== 0) {
            if (GLASSY[m]) this.noise.shatters++;
            this.transform(i, MATS[m].strength!.into);
          } else {
            pinned[i] = 0;
            support[i] = 0;
          }
        }
      }
    }
  }

  /**
   * Weight on top: down each column, add up the weight resting on each cell (the densities of
   * everything above it, back to the last gap of air or gas). A structural cell with open space
   * (air, liquid or gas) beneath it, the underside of a floor or bridge, gives way if that's more
   * than it can carry. Structure passes the load down without adding its own (it holds itself up:
   * that's what the span is for), and anything resting on something solid passes it straight on.
   */
  private updateLoad(): void {
    const { width: w, height: h, mat, pinned } = this;
    for (let x = 0; x < w; x++) {
      let carry = 0;
      for (let y = 0; y < h; y++) {
        const i = y * w + x;
        const m = mat[i];
        const kind = KIND[m];
        if (kind === KIND_EMPTY || kind === KIND_GAS) {
          carry = 0;
          continue;
        }
        const pin = pinned[i] !== 0;
        if (SPAN[m] === 0 && !pin) {
          carry += DENSITY[m];
          continue;
        }
        if (carry === 0 || y === h - 1) continue;
        const below = KIND[mat[i + w]];
        if (below !== KIND_EMPTY && below !== KIND_LIQUID && below !== KIND_GAS) continue;
        if (carry > (SPAN[m] !== 0 ? LOAD[m] : PINNED_LOAD)) {
          if (SPAN[m] !== 0) {
            if (GLASSY[m]) this.noise.shatters++;
            this.transform(i, MATS[m].strength!.into);
          } else {
            pinned[i] = 0;
          }
          carry = 0;
        }
      }
    }
  }

  /**
   * Connected vessels. Finds each body of one liquid (cells of the same material touching, through
   * cells at rest only, so a stream pouring from one pool into another doesn't join them), and
   * where its highest resting surface (a cell with air or gas above) stands LEVEL_DIFF or more rows
   * above its lowest, moves the cell at the top of the high side to just above the low side. So
   * water finds its level through a U-bend or a pipe between two tanks. Ripples (a row or two)
   * and flowing or falling water are left to ordinary movement.
   */
  private levelLiquids(): void {
    const { width: w, height: h, mat, vel, levelMark: mark, levelQueue: queue } = this;
    const pass = ++this.levelPass;
    const size = this.size;
    for (let start = 0; start < size; start++) {
      const m = mat[start];
      if (KIND[m] !== KIND_LIQUID || mark[start] === pass || vel[start] > 1) continue;
      // Flood the body from here, noting its highest and lowest resting surface cells.
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      mark[start] = pass;
      let high = -1;
      let highY = h;
      let low = -1;
      let lowY = -1;
      while (head < tail) {
        const i = queue[head++];
        const y = (i / w) | 0;
        const x = i - y * w;
        if (y > 0) {
          const above = KIND[mat[i - w]];
          if ((above === KIND_EMPTY || above === KIND_GAS) && (y === h - 1 || !FLUID[mat[i + w]] || mat[i + w] === m)) {
            if (y < highY) {
              highY = y;
              high = i;
            }
            if (y > lowY) {
              lowY = y;
              low = i;
            }
          }
          const n = i - w;
          if (mat[n] === m && mark[n] !== pass && vel[n] <= 1) {
            mark[n] = pass;
            queue[tail++] = n;
          }
        }
        if (x > 0) {
          const n = i - 1;
          if (mat[n] === m && mark[n] !== pass && vel[n] <= 1) {
            mark[n] = pass;
            queue[tail++] = n;
          }
        }
        if (x < w - 1) {
          const n = i + 1;
          if (mat[n] === m && mark[n] !== pass && vel[n] <= 1) {
            mark[n] = pass;
            queue[tail++] = n;
          }
        }
        if (y < h - 1) {
          const n = i + w;
          if (mat[n] === m && mark[n] !== pass && vel[n] <= 1) {
            mark[n] = pass;
            queue[tail++] = n;
          }
        }
      }
      if (high >= 0 && lowY - highY >= LEVEL_DIFF && mat[low - w] === EMPTY) this.swap(high, low - w);
    }
  }

  /** The support a structural cell gets from neighbour n, `step` further away (NO_SUPPORT: none). */
  private supportFrom(n: number, step: number): number {
    const m = this.mat[n];
    if (SPAN[m] !== 0 || this.pinned[n] !== 0) return Math.min(NO_SUPPORT, this.support[n] + step);
    const kind = KIND[m];
    // Empty, liquid or gas: nothing to rest on. Loose powder (a sand pile) only holds up what rests
    // on top of it, not a beam from the side or from above. Anything else solid (metal, wood) is support.
    if (kind === KIND_EMPTY || kind === KIND_LIQUID || kind === KIND_GAS) return NO_SUPPORT;
    if (kind === KIND_POWDER && step !== 0) return NO_SUPPORT;
    return step;
  }

  /**
   * Spread heat: each cell moves towards the average of its four neighbours (by its conductivity),
   * then towards its own heat source's temperature, or back towards ambient. Burning cells are hot.
   * Grid edges reuse the cell's own temperature for the missing neighbour.
   */
  private updateTemperature(): void {
    const { width: w, height: h, mat, burn } = this;
    const t = this.temp;
    const out = this.tempBack;
    const amb = this.ambient;
    const amb4 = amb * 4;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const upOff = y > 0 ? -w : 0;
      const downOff = y < h - 1 ? w : 0;
      for (let x = 0; x < w; x++) {
        const i = row + x;
        const c = t[i];
        const sum = t[i + upOff] + t[i + downOff] + t[x > 0 ? i - 1 : i] + t[x < w - 1 ? i + 1 : i];
        const m = mat[i];
        const hold = AMBIENT_HELD[m] ? amb : HOLD_TEMP[m];
        // Fast path: idle cells at the air's temperature, among neighbours at it too.
        if (c === amb && sum === amb4 && hold === amb && burn[i] === 0) {
          out[i] = amb;
          continue;
        }
        let v = c + (sum * 0.25 - c) * CONDUCTIVITY[m];
        if (burn[i] > 0) {
          v += (BURN_TEMP[m] - v) * 0.3;
        } else {
          v += (hold - v) * HOLD_RATE[m];
          // Snap when close, so cooling settles exactly and the fast path can take over.
          if (v - hold < 0.05 && hold - v < 0.05) v = hold;
        }
        out[i] = v;
      }
    }
    this.tempBack = t;
    this.temp = out;
  }

  /**
   * Move electricity along conductors (see CHARGE_ACTIVE). An active cell passes its charge to idle
   * conducting neighbours, warms up, may set flammable neighbours alight, and splits neighbouring
   * fresh water into hydrogen. Charge left in a cell that no longer conducts is dropped.
   */
  private updateElectricity(): void {
    const { width: w, height: h, mat, charge, temp } = this;
    let pending = 0;
    for (let i = 0; i < this.size; i++) {
      const c = charge[i];
      if (c === 0 || c === CHARGE_PENDING) continue;
      if (!CONDUCTS[mat[i]]) {
        charge[i] = 0;
        continue;
      }
      if (c === CHARGE_ACTIVE) {
        const x = i % w;
        const y = (i - x) / w;
        if (temp[i] >= SUPERCONDUCT_TEMP) temp[i] += CHARGE_HEAT[mat[i]];
        for (let k = 0; k < 4; k++) {
          const nx = k === 0 ? x - 1 : k === 1 ? x + 1 : x;
          const ny = k === 2 ? y - 1 : k === 3 ? y + 1 : y;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const n = ny * w + nx;
          const t = mat[n];
          if (CONDUCTS[t] && (GATED[t] === 0 || this.gateOpen(i, n))) {
            // Electroplating: a current through salt water into iron, with copper in the bath,
            // carries the copper over onto the iron.
            if (t === M.Iron && mat[i] === M.SaltWater && this.rng.chance(PLATE_CHANCE)) this.plate(nx, ny);
            if (charge[n] === 0) {
              charge[n] = CHARGE_PENDING;
              pending++;
              if (temp[n] < SUPERCONDUCT_TEMP) pending += this.superconduct(n);
            }
          } else if (SHOCKED[t]) {
            if (SHOCKED[t] === 1) this.setCell(n, M.Ash);
            else if (this.vel[n] === 0) {
              this.vel[n] = FISH_STUN;
              if (mat[i] === M.SaltWater && this.rng.chance(EEL_CHANCE)) this.setCell(n, M.Eel);
            }
          } else if (FLAMMABLE[t]) {
            if (this.rng.chance(0.5)) this.ignite(n);
          } else if (t === M.Water && this.rng.chance(0.05)) {
            this.setCell(n, M.Hydrogen); // electrolysis
          }
        }
        // Electrified salt water gives off chlorine into the air above it.
        if (mat[i] === M.SaltWater && y > 0 && mat[i - w] === EMPTY && this.rng.chance(0.05)) {
          this.setCell(i - w, M.Chlorine);
        }
        charge[i] = RESTS[mat[i]] ? CHARGE_ACTIVE + LIQUID_REST : c - 1;
        continue;
      }
      charge[i] = c === CHARGE_ACTIVE + 1 ? 0 : c - 1;
    }
    if (pending === 0) return;
    for (let i = 0; i < this.size; i++) if (charge[i] === CHARGE_PENDING) charge[i] = CHARGE_ACTIVE;
  }

  /**
   * Electroplating, at iron cell (x, y) in charged salt water: the nearest copper within PLATE_REACH
   * that's also touching salt water dissolves into it, and the iron turns to copper.
   */
  private plate(x: number, y: number): void {
    let best = -1;
    let bestD = Infinity;
    for (let dy = -PLATE_REACH; dy <= PLATE_REACH; dy++) {
      for (let dx = -PLATE_REACH; dx <= PLATE_REACH; dx++) {
        const cx = x + dx;
        const cy = y + dy;
        if (!this.inBounds(cx, cy)) continue;
        const c = cy * this.width + cx;
        const d = dx * dx + dy * dy;
        if (this.mat[c] !== M.Copper || d >= bestD) continue;
        if (this.get(cx - 1, cy) !== M.SaltWater && this.get(cx + 1, cy) !== M.SaltWater && this.get(cx, cy - 1) !== M.SaltWater && this.get(cx, cy + 1) !== M.SaltWater) continue;
        best = c;
        bestD = d;
      }
    }
    if (best < 0) return;
    this.transform(best, M.SaltWater);
    this.transform(y * this.width + x, M.Copper);
  }

  /**
   * A pulse has reached cold conductor n: pass it at once to every conductor of the cold stretch
   * joined to n (breadth first, with the liquid-levelling queue as scratch). Returns how many cells
   * it charged.
   */
  /**
   * Whether a pulse may pass from conductor i into gated conductor n: not from N-type silicon into a
   * solar cell (the junction is a diode), and not into a bimetal strip below BIMETAL_CLOSES.
   */
  private gateOpen(i: number, n: number): boolean {
    const t = this.mat[n];
    if (t === M.SolarCell) return this.mat[i] !== M.NSilicon;
    return this.temp[n] >= BIMETAL_CLOSES;
  }

  private superconduct(n: number): number {
    const { width: w, height: h, mat, charge, temp } = this;
    const queue = this.levelQueue;
    let head = 0;
    let tail = 0;
    queue[tail++] = n;
    while (head < tail) {
      const j = queue[head++];
      const x = j % w;
      const y = (j - x) / w;
      for (let k = 0; k < 4; k++) {
        const nx = k === 0 ? x - 1 : k === 1 ? x + 1 : x;
        const ny = k === 2 ? y - 1 : k === 3 ? y + 1 : y;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const m = ny * w + nx;
        if (charge[m] !== 0 || !CONDUCTS[mat[m]] || temp[m] >= SUPERCONDUCT_TEMP || (GATED[mat[m]] !== 0 && !this.gateOpen(j, m))) continue;
        charge[m] = CHARGE_PENDING;
        queue[tail++] = m;
      }
    }
    return tail - 1;
  }

  private updateCell(x: number, y: number, i: number, def: MaterialDef): void {
    if (this.burn[i] > 0 && this.updateBurning(x, y, i, def)) return;

    // Temperature-driven changes: melting and boiling, and catching fire from heat alone.
    const t = this.temp[i];
    const above = def.above;
    // (Burning cells are hot because they're burning: they don't melt until they've stopped.)
    if (above && t > above.temp && this.burn[i] === 0) {
      if (ICY[def.id]) this.noise.cracks++;
      const touching = above.touching;
      if (touching && (this.get(x - 1, y) === touching.with || this.get(x + 1, y) === touching.with || this.get(x, y - 1) === touching.with || this.get(x, y + 1) === touching.with)) {
        this.transform(i, touching.into);
        return;
      }
      const other = above.sometimes;
      this.transform(i, other && this.rng.chance(other.chance) ? other.into : above.into);
      return;
    }
    const below = def.below;
    if (below && t < below.temp) {
      this.transform(i, below.into);
      return;
    }
    if (def.ignitesAt !== undefined && this.burn[i] === 0 && t >= def.ignitesAt && this.ignite(i)) return;

    if (def.reactions && this.react(x, y, i, def.reactions)) return;

    if (def.lifetime && --this.life[i] <= 0) {
      const decay = def.decay;
      this.setCell(i, decay && this.rng.chance(decay.chance) ? decay.into : M.Empty);
      return;
    }

    if (def.update && def.update(this, x, y, i)) return;

    if ((this.vx[i] | this.vy[i]) !== 0 && (def.kind === 'powder' || def.kind === 'liquid') && this.fly(x, y, i)) {
      return;
    }

    switch (def.kind) {
      case 'powder':
        // Drawn fixed: it stays put.
        if (this.pinned[i] === 0) this.movePowder(x, y, i, def);
        break;
      case 'liquid':
        this.moveLiquid(x, y, i, def);
        break;
      case 'gas':
        this.moveGas(x, y, i, def);
        break;
      default:
        break;
    }
  }

  /** Try this cell's reactions against one random neighbour. Returns true if the cell changed. */
  private react(x: number, y: number, i: number, reactions: readonly Reaction[]): boolean {
    const k = this.rng.int(0, 3);
    const nx = k === 0 ? x - 1 : k === 1 ? x + 1 : x;
    const ny = k === 2 ? y - 1 : k === 3 ? y + 1 : y;
    if (!this.inBounds(nx, ny)) return false;
    const n = ny * this.width + nx;
    const other = this.mat[n];
    for (let r = 0; r < reactions.length; r++) {
      const re = reactions[r];
      if (re.with !== other || (re.whileBurning && this.burn[i] === 0)) continue;
      if (re.side && re.side !== (k === 2 ? 'above' : k === 3 ? 'below' : 'beside')) continue;
      if (re.minTemp !== undefined && this.temp[i] < re.minTemp) continue;
      if (re.maxTemp !== undefined && this.temp[i] > re.maxTemp) continue;
      if (!this.rng.chance(re.chance)) continue;
      if (re.spacing !== undefined && re.otherInto !== undefined && this.near(nx, ny, re.spacing, re.otherInto)) continue;
      if (re.depth !== undefined && !this.isDeep(x, y, re.depth)) continue;
      if (re.otherInto !== undefined) this.transform(n, re.otherInto);
      if (re.into !== undefined) {
        this.transform(i, re.into);
        return true;
      }
      return false;
    }
    return false;
  }

  /** Whether the material at (x, y) carries on straight down for `depth` cells, itself included. */
  private isDeep(x: number, y: number, depth: number): boolean {
    const m = this.get(x, y);
    for (let k = 1; k < depth; k++) if (this.get(x, y + k) !== m) return false;
    return true;
  }

  /** One frame of a burning cell. Returns true if the cell burned out (or exploded). */
  private updateBurning(x: number, y: number, i: number, def: MaterialDef): boolean {
    for (const [dx, dy] of N4) {
      const t = this.get(x + dx, y + dy);
      if (!EXTINGUISHES[t] || !this.inBounds(x + dx, y + dy)) continue;
      // Carbon dioxide only smothers a burning cell once it has cut off the air entirely.
      if (t === M.CarbonDioxide && this.touchesAir(x, y)) continue;
      const n = this.idx(x + dx, y + dy);
      // Water boils away into steam and foam pops; carbon dioxide just smothers and stays.
      const usedUp = t === M.Water || t === M.SaltWater ? M.Steam : t === M.Foam ? M.Empty : -1;
      if (this.rng.chance(def.extinguishChance)) {
        this.burn[i] = 0;
        if (usedUp >= 0 && this.rng.chance(0.5)) this.setCell(n, usedUp as MaterialId);
        return false;
      }
      // Too hot to put out: the water slowly boils (or the foam pops) instead.
      if (usedUp >= 0 && this.rng.chance(0.04)) this.setCell(n, usedUp as MaterialId);
      break;
    }

    if (--this.burn[i] <= 0) {
      const ex = def.explosive;
      if (ex && (ex.chance === undefined || this.rng.chance(ex.chance))) {
        this.detonate(x, y, i, def);
      } else {
        const residue = def.residue;
        const other = residue?.sometimes;
        this.setCell(
          i,
          other && this.rng.chance(other.chance) ? other.into : residue && this.rng.chance(residue.chance) ? residue.into : def.burnsInto,
        );
      }
      return true;
    }

    this.igniteNeighbours(x, y);
    // Bellows: in the wind, embers carry a cell or two downwind, so a fire races before the wind.
    if (this.wind !== 0 && this.rng.chance(Math.abs(this.wind) * 0.3)) {
      const ex = x + (this.wind > 0 ? 1 : -1) * this.rng.int(1, 2);
      const ey = y - this.rng.int(0, 1);
      if (this.inBounds(ex, ey)) {
        const n = ey * this.width + ex;
        if (this.rng.chance(MATS[this.mat[n]].flammability)) this.ignite(n);
      }
    }

    // Flames and a little smoke (or other fumes) above the burning cell.
    if (this.rng.chance(def.flames)) {
      const fx = x + this.rng.int(-1, 1);
      if (this.get(fx, y - 1) === M.Empty) this.set(fx, y - 1, M.Fire);
    } else if (this.rng.chance(0.02) && this.get(x, y - 1) === M.Empty) {
      this.set(x, y - 1, def.fumes ?? M.Smoke);
    }
    return false;
  }

  /**
   * Set off the explosive at cell i. Gunpowder, fireworks and the like go off a cell at a time. High
   * explosives (`combines`) go off as one charge with every connected cell of high explosive around
   * them (a flood fill, at most MAX_CHARGE_CELLS): the cells' energies (radius squared) add up, so the
   * blast's radius is the square root of the total, centred on the charge, up to MAX_CHARGE_RADIUS.
   * A combined charge counts once against the frame's explosion budget.
   */
  private detonate(x: number, y: number, i: number, def: MaterialDef): void {
    if (!def.explosive) return;
    // Over this frame's budget: keep the fuse lit and try again next frame.
    if (this.explosionsThisFrame >= MAX_EXPLOSIONS_PER_FRAME) {
      this.burn[i] = 1;
      return;
    }
    if (!COMBINES[def.id]) {
      this.explode(x, y, def.explosive.radius);
      return;
    }
    const { width: w, height: h, mat } = this;
    const queue = this.chargeQueue;
    const mark = this.chargeMark;
    const gen = ++this.chargeGen;
    let n = 1;
    let head = 0;
    let energy = 0;
    let sx = 0;
    let sy = 0;
    queue[0] = i;
    mark[i] = gen;
    while (head < n) {
      const j = queue[head++];
      const jx = j % w;
      const jy = (j - jx) / w;
      energy += BLAST_ENERGY[mat[j]];
      sx += jx;
      sy += jy;
      for (let k = 0; k < 4 && n < MAX_CHARGE_CELLS; k++) {
        const nx = k === 0 ? jx - 1 : k === 1 ? jx + 1 : jx;
        const ny = k === 2 ? jy - 1 : k === 3 ? jy + 1 : jy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const m = ny * w + nx;
        if (COMBINES[mat[m]] && mark[m] !== gen) {
          mark[m] = gen;
          queue[n++] = m;
        }
      }
    }
    // The whole charge is spent in the one blast.
    for (let k = 0; k < n; k++) this.setCell(queue[k], M.Empty);
    this.explode(Math.round(sx / n), Math.round(sy / n), Math.sqrt(energy));
  }

  /**
   * Fall straight down, accelerating, through empty cells or lighter fluids.
   * Returns true if the particle moved.
   */
  private fall(x: number, y: number, i: number, def: MaterialDef): boolean {
    const w = this.width;
    const steps = Math.min(1 + (this.vel[i] >> 2), MAX_FALL_STEPS);
    let ci = i;
    let cy = y;
    for (let s = 0; s < steps && cy + 1 < this.height; s++) {
      const ni = ci + w;
      const t = this.mat[ni];
      if (t === M.Empty) {
        this.swap(ci, ni);
        ci = ni;
        cy++;
        continue;
      }
      if (FLUID[t] && DENSITY[t] < def.density) {
        // Sinking through a liquid: one cell, and it slows the fall. A grain hitting a liquid's
        // surface fast splashes the liquid it pushed aside up out of the way.
        const fast = this.vel[ci] >= SPLASH_SPEED && def.kind === 'powder' && KIND[t] === KIND_LIQUID;
        this.swap(ci, ni);
        if (fast) {
          const speed = Math.min(this.vel[ni], IMPACT_TERMINAL);
          this.launch(ci, (this.rng.next() - 0.5) * 1.6, -(0.6 + speed * 0.09 + this.rng.next() * 0.5));
        }
        ci = ni;
        if (this.vel[ci] > 3) this.vel[ci] = 3;
      }
      break;
    }

    if (ci !== i) {
      if (this.vel[ci] < 255) this.vel[ci]++;
      // Wind blows falling particles sideways.
      const wind = this.wind * WIND[def.id];
      if (wind !== 0 && this.rng.chance(Math.abs(wind))) this.tryDisplace(ci, x + Math.sign(wind), cy, def);
      return true;
    }

    // Landed. A hard landing on something solid sets off impact-sensitive explosives.
    const impact = def.explosive?.impactSpeed;
    if (impact !== undefined && this.vel[i] >= impact && this.isSolid(x, y + 1)) {
      this.vel[i] = 0;
      this.detonate(x, y, i, def);
      return true;
    }
    // A hard landing breaks something brittle underneath (glass, ice), or bursts the faller itself.
    if (this.vel[i] > 0 && def.kind === 'powder' && y + 1 < this.height) {
      const speed = Math.min(this.vel[i], IMPACT_TERMINAL);
      const n = i + w;
      const under = this.mat[n];
      const force = BRITTLE_FORCE[under];
      if (force > 0 && def.density * speed >= force) {
        if (GLASSY[under]) this.noise.shatters++;
        else if (ICY[under]) this.noise.cracks++;
        this.transform(n, MATS[under].brittle!.into);
      }
      const splat = SPLAT_SPEED[def.id];
      if (splat > 0 && speed >= splat) {
        this.vel[i] = 0;
        this.transform(i, def.splats!.into);
        return true;
      }
    }
    this.vel[i] = 0;
    return false;
  }

  /** Move to (nx, ny) if it is empty or a fluid lighter than def (moving down or sideways). */
  private tryDisplace(i: number, nx: number, ny: number, def: MaterialDef): boolean {
    if (!this.inBounds(nx, ny)) return false;
    const n = ny * this.width + nx;
    const t = this.mat[n];
    if (t !== M.Empty && !(FLUID[t] && DENSITY[t] < def.density)) return false;
    this.swap(i, n);
    return true;
  }

  /** Move to (nx, ny) if it is empty or a fluid heavier than def (gases moving up). */
  private tryRise(i: number, nx: number, ny: number, def: MaterialDef): boolean {
    if (!this.inBounds(nx, ny)) return false;
    const n = ny * this.width + nx;
    const t = this.mat[n];
    if (t !== M.Empty && !(FLUID[t] && DENSITY[t] > def.density)) return false;
    this.swap(i, n);
    return true;
  }

  private movePowder(x: number, y: number, i: number, def: MaterialDef): void {
    if (this.fall(x, y, i, def)) return;
    // In the wind, a light grain on top of a pile or on its windward face is now and then blown up
    // into the air and carried off downwind (sawdust, ash), stripping the pile grain by grain.
    if (this.wind !== 0 && LOFTS[def.id] > 0 && this.rng.chance(LOFTS[def.id] * Math.abs(this.wind))) {
      const d = this.wind > 0 ? 1 : -1;
      if ((this.get(x, y - 1) === EMPTY || this.get(x - d, y) === EMPTY) && this.get(x + d, y - 1) === EMPTY) {
        const n = this.idx(x + d, y - 1);
        this.swap(i, n);
        // The lighter the powder (the more readily it lofts), the higher and further it's thrown.
        const w = Math.abs(this.wind) * (1 + LOFTS[def.id] * 4);
        this.launch(n, d * w * (1 + this.rng.next() * 2), -(0.4 + this.rng.next() * 0.8) * w);
        return;
      }
    }
    // In the wind, an exposed grain is now and then lifted a cell downwind: dunes creep, snow drifts.
    if (this.wind !== 0 && DRIFTS[def.id] > 0 && this.rng.chance(DRIFTS[def.id] * Math.abs(this.wind))) {
      const d = this.wind > 0 ? 1 : -1;
      if (this.get(x, y - 1) === EMPTY && this.get(x + d, y - 1) === EMPTY) {
        this.swap(i, this.idx(x + d, y - 1));
        return;
      }
    }
    // Sticky powders (clay) hold on to their own kind at either side, and otherwise rarely slide.
    if (def.viscosity > 0) {
      if (this.get(x - 1, y) === def.id || this.get(x + 1, y) === def.id || this.rng.chance(def.viscosity)) return;
    }
    const dir = this.rng.sign();
    if (this.tryDisplace(i, x + dir, y + 1, def)) return;
    this.tryDisplace(i, x - dir, y + 1, def);
  }

  private moveLiquid(x: number, y: number, i: number, def: MaterialDef): void {
    if (this.fall(x, y, i, def)) return;
    if (def.viscosity > 0 && this.rng.chance(def.viscosity)) return;
    const dir = this.rng.sign();
    if (this.tryDisplace(i, x + dir, y + 1, def)) return;
    if (this.tryDisplace(i, x - dir, y + 1, def)) return;
    if (this.flow(x, y, i, def, dir)) return;
    this.flow(x, y, i, def, -dir);
  }

  /**
   * Spread sideways up to `dispersion` cells. Stops early above a gap (so liquid pours over edges
   * rather than skipping across them) or when it meets a lighter liquid, which it swaps with.
   */
  private flow(x: number, y: number, i: number, def: MaterialDef, dir: number): boolean {
    let target = -1;
    for (let s = 1; s <= def.dispersion; s++) {
      const nx = x + dir * s;
      if (nx < 0 || nx >= this.width) break;
      const n = i + dir * s;
      const t = this.mat[n];
      if (t === M.Empty) {
        target = n;
        const below = this.get(nx, y + 1);
        if (below === M.Empty || (FLUID[below] && DENSITY[below] < def.density)) break;
        continue;
      }
      if (FLUID[t] && DENSITY[t] < def.density) target = n;
      break;
    }
    if (target < 0) return false;
    this.swap(i, target);
    return true;
  }

  /**
   * Move a particle in flight along its velocity, under gravity. It stops when it hits something,
   * unless that is another particle still in flight, in which case it waits and tries again.
   * Returns true if the particle used its move (moved, or is waiting).
   */
  private fly(x: number, y: number, i: number): boolean {
    const vx = this.vx[i];
    const vy = Math.min(127, this.vy[i] + GRAVITY);
    const mx = this.stochasticRound(vx / SUB);
    const my = this.stochasticRound(vy / SUB);
    const steps = Math.max(Math.abs(mx), Math.abs(my));
    let ci = i;
    let blocked = false;
    let waiting = false;
    for (let s = 1; s <= steps; s++) {
      const nx = x + Math.round((mx * s) / steps);
      const ny = y + Math.round((my * s) / steps);
      if (!this.inBounds(nx, ny)) {
        // Ash thrown up off the top of the sky joins the veil up there.
        if (ny < 0 && this.mat[ci] === M.Ash) {
          this.setCell(ci, M.Empty);
          this.veil++;
          return true;
        }
        if (this.openEdges) {
          // Flown off the grid through an open edge: gone.
          this.setCell(ci, M.Empty);
          return true;
        }
        blocked = true;
        break;
      }
      const n = ny * this.width + nx;
      if (n === ci) continue;
      const t = this.mat[n];
      if (t === M.Empty || MATS[t].kind === 'gas') {
        this.swap(ci, n);
        ci = n;
        continue;
      }
      blocked = true;
      waiting = (this.vx[n] | this.vy[n]) !== 0;
      break;
    }
    if (blocked && !waiting) {
      this.vx[ci] = 0;
      this.vy[ci] = 0;
      this.vel[ci] = 0;
      return ci !== i;
    }
    this.vx[ci] = vx;
    this.vy[ci] = vy;
    this.stamp[ci] = this.frame;
    return true;
  }

  /** Round to an integer, up or down at random in proportion, so slow speeds still average out. */
  private stochasticRound(v: number): number {
    const f = Math.floor(v);
    return f + (this.rng.next() < v - f ? 1 : 0);
  }

  private moveGas(x: number, y: number, i: number, def: MaterialDef): void {
    // Wind first: gases are pushed sideways (and up) in its direction.
    const wind = this.wind * WIND[def.id];
    if (wind !== 0 && this.rng.chance(Math.abs(wind))) {
      const d = Math.sign(wind);
      if (this.tryRise(i, x + d, y - 1, def)) return;
      if (this.get(x + d, y) === M.Empty) {
        this.swap(i, this.idx(x + d, y));
        return;
      }
    }
    // `rise` is how often it heads straight up; otherwise it climbs diagonally or just drifts.
    const r = this.rng.next();
    if (r < def.rise && this.tryRise(i, x, y - 1, def)) return;
    const dir = this.rng.sign();
    if (r < def.rise + (1 - def.rise) * 0.6) {
      if (this.tryRise(i, x + dir, y - 1, def)) return;
      if (this.tryRise(i, x - dir, y - 1, def)) return;
    }
    // Drift sideways into open air, trying the other side if the first is blocked.
    if (this.get(x + dir, y) === M.Empty) this.swap(i, this.idx(x + dir, y));
    else if (this.get(x - dir, y) === M.Empty) this.swap(i, this.idx(x - dir, y));
  }
}

/**
 * The sun at `clock` frames after the first sunrise, in a day and night `length` frames long: up
 * through the morning to full sun at midday and down to sunset halfway through, then a clear night,
 * coldest at midnight. It rises and sets quickly (the sine is scaled up and clipped), so most of
 * the day is bright and most of the night properly dark.
 */
export function sunAt(clock: number, length: number): number {
  const s = Math.sin((2 * Math.PI * (clock % length)) / length) * 1.6;
  return s > 1 ? 1 : s < -1 ? -1 : s;
}

/** The air's temperature through the year: mild in spring and autumn, warm in summer, below freezing in winter. */
export const SEASON_MID = 12;
export const SEASON_SWING = 16;

/**
 * The air's temperature at a point in the year (`phase` 0..1: spring, summer, autumn and winter a
 * quarter each, from the start of spring): a whole number of degrees, SEASON_MID ± SEASON_SWING,
 * warmest in midsummer (0.375), coldest in midwinter (0.875): about 28° and −4°.
 */
export function seasonAt(phase: number): number {
  return Math.round(SEASON_MID + SEASON_SWING * Math.sin(2 * Math.PI * (phase - 0.125)));
}

/** How strong the day's sun is at a point in the year: full in midsummer, 0.55 in midwinter. */
export function daylightAt(phase: number): number {
  return 0.775 + 0.225 * Math.sin(2 * Math.PI * (phase - 0.125));
}

/** The season at a point in the year, by name. */
export function seasonName(phase: number): 'Spring' | 'Summer' | 'Autumn' | 'Winter' {
  const p = ((phase % 1) + 1) % 1;
  return p < 0.25 ? 'Spring' : p < 0.5 ? 'Summer' : p < 0.75 ? 'Autumn' : 'Winter';
}

/**
 * Gusty wind at a given frame: three slow waves with unrelated periods, so it swells and drops,
 * lulls now and then, and every so often swings round to blow the other way. Mostly between light
 * and strong; -1 to 1 like `World.wind`.
 */
export function gustAt(frame: number): number {
  const v = 0.75 * Math.sin(frame * 0.0023) + 0.4 * Math.sin(frame * 0.0107 + 1.3) + 0.25 * Math.sin(frame * 0.041 + 0.7);
  return v > 1 ? 1 : v < -1 ? -1 : v;
}
