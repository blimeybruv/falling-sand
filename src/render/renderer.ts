/**
 * Draws the world into a canvas through one ImageData buffer (one 32-bit write per cell).
 * The canvas is exactly one pixel per cell; CSS scales it up with `image-rendering: pixelated`.
 * Reads from the sim, never writes to it.
 */
import { AMBIENT_TEMP, CHARGE_ACTIVE, GROWN_AT, M, MATERIALS, SHADES, type World } from '../sim';

export interface RenderOptions {
  /** Colour cells by temperature instead of material. */
  heatView: boolean;
  /** Brush outline to draw, in grid cells, or null for none. */
  cursor: { x: number; y: number; radius: number } | null;
  /** A shape being dragged out: the cells it will cover, lightened as a preview. */
  preview?: { cells: Int32Array; count: number } | null;
  /** Stronger colours and contrast (an accessibility setting). */
  highContrast?: boolean;
  /** A big blast's whole-screen flash: World.flash, held back by a FlashLimiter. */
  flash?: number;
}

/** High contrast: colours are pushed this far from their own grey (more saturated), then through a steeper curve. */
const HC_SATURATION = 1.45;
/** In heat view, cells within this many degrees of room temperature show the scene's layout in grey, this bright. */
const ROOM_BAND = 4;
const DIM_GREY = 0.42;
/** The curve: darks darker, lights lighter, around this middle. */
const HC_CURVE = Uint8Array.from({ length: 256 }, (_, v) => Math.max(0, Math.min(255, Math.round((v - 96) * 1.5 + 96))));

/**
 * Figures, as drawn: a grown one five pixels wide and eight tall, a child three by five, feet on the
 * bottom row. R hair, H face, A hand, T clothes, L leg, '.' nothing. Two leg poses alternate as it
 * walks; in water its arms go up.
 */
const FIGURE_GROWN = ['.RRR.', '.HHH.', 'TTTTT', 'ATTTA', '.TTT.', '.L.L.', '.L.L.', '.L.L.'];
const FIGURE_STRIDE = ['.RRR.', '.HHH.', 'TTTTT', 'ATTTA', '.TTT.', '.L.L.', '.L.L.', 'L...L'];
const FIGURE_SWIM = ['ARRRA', 'THHHT', '.TTT.', '.TTT.', '.TTT.', '.L.L.', '.L.L.', '.L.L.'];
const FIGURE_CHILD = ['.R.', '.H.', 'TTT', 'ATA', 'L.L'];
/** Our figures' colours: hair, skin tones and clothes, picked per figure; legs dark; red while hurt. */
const FIGURE_HAIR: readonly (readonly [number, number, number])[] = [[58, 40, 30], [118, 78, 40], [204, 172, 92], [32, 30, 36], [150, 62, 32], [196, 196, 200]];
const FIGURE_SKIN: readonly (readonly [number, number, number])[] = [[238, 204, 172], [204, 154, 112], [152, 102, 72], [112, 76, 52]];
const FIGURE_CLOTHES: readonly (readonly [number, number, number])[] = [[86, 122, 204], [204, 92, 80], [92, 164, 104], [214, 172, 72], [152, 104, 194], [80, 172, 184]];
const FIGURE_LEGS: readonly [number, number, number] = [58, 54, 70];
const FIGURE_HURT: readonly [number, number, number] = [244, 84, 72];
const IS_LIQUID = Uint8Array.from(MATERIALS, (d) => (d.kind === 'liquid' ? 1 : 0));

/** Gases fade out over their last FADE_FRAMES frames of life. */
const FADE_FRAMES = 40;
/** How strongly steam shows with 0 to 4 cells of steam beside it. */
const STEAM_ALPHA: readonly number[] = [0.22, 0.45, 0.7, 0.9, 1];
/** Clouds darken with depth: the top CLOUD_LIT cells stay bright, full grey CLOUD_DEEP cells further down. */
const CLOUD_LIT = 3;
const CLOUD_DEEP = 24;
const CLOUD_LEVELS = 16;
/** A gap of up to this many rows (minus one) inside a cloud still counts as the same cloud. */
const CLOUD_GAP = 6;

/** Sky colours: a sunny day, a clear night, and the warm tint of dawn and dusk (with Day and night on). */
const DAY_SKY = [26, 34, 54] as const;
const NIGHT_SKY = [5, 7, 16] as const;
const DUSK_SKY = [52, 30, 40] as const;
/** Sunrise and sunset under a veil of volcanic ash: a deep, fiery red. */
const ASH_DUSK = [104, 30, 20] as const;
/** A day sky under a thick veil of volcanic ash: dull grey-brown. */
const ASH_SKY = [46, 42, 38] as const;
/** Stars come out at night in this top fraction of the grid (caves lower down stay starless). */
const STAR_ROWS = 0.45;
/** The rainbow's bands, outside to in. */
const RAINBOW = [
  [255, 70, 60],
  [255, 150, 50],
  [250, 225, 70],
  [90, 210, 90],
  [70, 140, 255],
  [90, 80, 210],
  [150, 80, 200],
] as const;
/** Falling raindrops (counted as the frame is drawn) for a full-strength rainbow. */
const RAINBOW_RAIN = 150;
/** At full strength the rainbow is this see-through: faint, as real ones are. */
const RAINBOW_ALPHA = 0.32;

/**
 * Rain shafts: under a storm cloud, the air in a column where rain is falling is veiled a faint grey,
 * so a downpour reads as streaks hanging from the base rather than scattered drops. A storm cloud
 * starts a shaft at SHAFT_START, every drop falling through it adds SHAFT_DROP (up to 1), and each
 * row of air it passes thins it by SHAFT_FADE; anything solid or a pool stops it.
 */
const SHAFT_START = 0.25;
const SHAFT_DROP = 0.3;
const SHAFT_FADE = 0.975;
const SHAFT_LEVELS = 16;
/** At full strength a shaft blends this far from the sky towards SHAFT_GREY. */
const SHAFT_ALPHA = 0.24;
const SHAFT_GREY = [128, 136, 150] as const;
/**
 * Mammatus: a storm raining itself out (no more than MAMMATUS_DEPTH deep where it ends) hangs
 * rounded pouches under its base, MAMMATUS_WIDTH columns apart and up to MAMMATUS_DROP rows deep.
 */
const MAMMATUS_DEPTH = 20;
const MAMMATUS_WIDTH = 7;
const MAMMATUS_DROP = 3;

/** Anomalies are single cells: each tints the air within HALO_REACH faintly in its own colour, so it can be found. */
const HALO_REACH = 3;
const HALO_ALPHA = 0.22;
const MAX_HALOS = 64;
/** Umbral ooze eats the light within DARK_REACH of it: each nearby pixel is dimmed by DARK_FACTOR per ooze cell, up to MAX_DARK cells a frame. */
const DARK_REACH = 3;
const DARK_FACTOR = 0.78;
const MAX_DARK = 512;

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([0x0a0b0c0d]).buffer)[0] === 0x0d;

function pack(r: number, g: number, b: number): number {
  return LITTLE_ENDIAN
    ? ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0
    : ((r << 24) | (g << 16) | (b << 8) | 255) >>> 0;
}

/** A packed colour (see pack), darkened by factor f (0..1), keeping it opaque. */
function dim(p: number, f: number): number {
  // Alpha is the top byte on little-endian machines, the bottom byte on big-endian ones.
  const shift = LITTLE_ENDIAN ? 0 : 8;
  const a = ((p >>> shift) & 0xff) * f;
  const b = ((p >>> (shift + 8)) & 0xff) * f;
  const c = ((p >>> (shift + 16)) & 0xff) * f;
  const colour = ((c << 16) | (b << 8) | a) << shift;
  return (colour | (LITTLE_ENDIAN ? 0xff000000 : 0xff)) >>> 0;
}

const clamp255 = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));

export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly image: ImageData;
  private readonly pixels: Uint32Array;
  /** Packed colour per (material, shade): lut[id * SHADES + shade]. */
  private readonly lut: Uint32Array;
  /** Unpacked channels, for blending gases into the background. */
  private readonly lutR: Uint8Array;
  private readonly lutG: Uint8Array;
  private readonly lutB: Uint8Array;
  /** Frames over which a material fades out at the end of its life (0: it doesn't). */
  private readonly fadeFrames: Uint8Array;
  private readonly flickers: Uint8Array;
  private readonly isGlow: Uint8Array;
  /** Colour while carrying a pulse: the bright head, and the fading tail behind it (per material). */
  private readonly chargeHead: Uint32Array;
  private readonly chargeTail: Uint32Array;
  /** Colour while lit (`life` above zero), for lamps; 0 for materials that don't glow when lit. */
  private readonly litLut: Uint32Array;
  /** Material colours at 30% brightness, the backdrop for the heat view. */
  private readonly dimLut: Uint32Array;
  /** 256 colours from cold (blue) through ambient (dark) to hot (red, yellow, white). */
  private readonly heatLut: Uint32Array;
  /**
   * For each cloud-shaded material (cloud, storm cloud), its colours from sunlit (level 0) to deep
   * in shadow (CLOUD_LEVELS - 1); cloudBase[m] is where material m's table starts (-1: not shaded).
   */
  private readonly cloudLut: Uint32Array;
  private readonly cloudBase: Int32Array;
  /** Per column while drawing: the row of the last cloud cell seen, and how deep into cloud it was. */
  private readonly cloudRow: Int32Array;
  private readonly cloudDepth: Uint16Array;
  /** Per cloud cell while drawing: how far it is from open sky above it (or to its left), for shading. */
  private readonly cloudDist: Uint8Array;
  /** Per column while drawing: how strong the rain shaft is (0: none), and its colours this frame. */
  private readonly shaft: Float32Array;
  private readonly shaftLut = new Uint32Array(SHAFT_LEVELS);
  /** Per column while drawing: the row of the last storm cloud cell seen, and its shading level (mammatus). */
  private readonly stormRow: Int32Array;
  private readonly stormLevel: Uint8Array;
  /** How many rows deep the mammatus pouch hangs in each column (0: a gap between pouches). */
  private readonly pouch: Uint8Array;
  /** Anomalies seen while drawing this frame (cell indices), haloed afterwards. */
  private readonly halos = new Int32Array(MAX_HALOS);
  private readonly isAnomaly: Uint8Array;
  /** Night glow colour per material (nightGlow), red channel -1 where it has none. */
  private readonly nightR: Int16Array;
  private readonly nightG: Uint8Array;
  private readonly nightB: Uint8Array;
  /** Umbral ooze seen while drawing this frame (cell indices), whose surroundings are dimmed afterwards. */
  private readonly darks = new Int32Array(MAX_DARK);
  private frame = 0;
  /** Air's own colour (Sun off, no day and night): the sky is tinted from this. */
  private readonly background: readonly [number, number, number];
  /** Drawn as sky: air, and materials coloured as air (invisible water vapour). */
  private readonly isAir: Uint8Array;
  /** Brightness (0: none) of the star at each cell, for clear nights. */
  private readonly stars: Uint8Array;
  /** Which rainbow band (1..7, 0 for none) each cell lies in: one arc across the sky. */
  private readonly arc: Uint8Array;
  /** How strong the rainbow is now (0..1): it fades in and out as sun and rain come and go. */
  private rainbow = 0;
  /** The bands' colours blended over the sky at the current strength (index 1..7). */
  private readonly arcColours = new Uint32Array(RAINBOW.length + 1);
  private seed = 0x9e3779b9;

  constructor(canvas: HTMLCanvasElement, world: World) {
    canvas.width = world.width;
    canvas.height = world.height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
    this.image = ctx.createImageData(world.width, world.height);
    this.pixels = new Uint32Array(this.image.data.buffer);

    const n = MATERIALS.length * SHADES;
    this.lut = new Uint32Array(n);
    this.lutR = new Uint8Array(n);
    this.lutG = new Uint8Array(n);
    this.lutB = new Uint8Array(n);
    for (const def of MATERIALS) {
      const end = def.colourEnd ?? def.colour;
      for (let s = 0; s < SHADES; s++) {
        const t = s / (SHADES - 1);
        // Brightness jitter, plus a blend towards colourEnd if the material has one.
        const k = 1 + def.colourJitter * (t * 2 - 1);
        const r = clamp255((def.colour[0] + (end[0] - def.colour[0]) * t) * k);
        const g = clamp255((def.colour[1] + (end[1] - def.colour[1]) * t) * k);
        const b = clamp255((def.colour[2] + (end[2] - def.colour[2]) * t) * k);
        const j = def.id * SHADES + s;
        this.lut[j] = pack(r, g, b);
        this.lutR[j] = r;
        this.lutG[j] = g;
        this.lutB[j] = b;
      }
    }
    this.fadeFrames = Uint8Array.from(MATERIALS, (d) => d.fadeFrames ?? (d.kind === 'gas' ? FADE_FRAMES : 0));
    this.flickers = Uint8Array.from(MATERIALS, (d) => (d.flicker ? 1 : 0));
    this.isGlow = Uint8Array.from(MATERIALS, (d) => (d.glow ? 1 : 0));
    // Electricity: a bright head where the pulse is, a warm glow fading behind it, unless the
    // material glows its own colour (neon).
    this.chargeHead = Uint32Array.from(MATERIALS, (d) => (d.chargeColour ? pack(...d.chargeColour) : pack(255, 252, 200)));
    this.litLut = Uint32Array.from(MATERIALS, (d) => (d.litColour ? pack(...d.litColour) : 0));
    this.chargeTail = Uint32Array.from(MATERIALS, (d) =>
      d.chargeColour ? pack(d.chargeColour[0] * 0.8, d.chargeColour[1] * 0.8, d.chargeColour[2] * 0.8) : pack(240, 200, 90),
    );
    // Heat view draws cells near room temperature as a grey copy of the scene, so its layout stays
    // readable, in grey so it can't be mistaken for a heat colour.
    this.dimLut = this.lut.map((_, j) => {
      const g = (this.lutR[j] * 0.3 + this.lutG[j] * 0.55 + this.lutB[j] * 0.15) * DIM_GREY;
      return pack(g, g, g);
    });
    this.heatLut = Uint32Array.from({ length: 256 }, (_, k) => pack(...heatLevelRgb(k)));
    this.background = MATERIALS[M.Empty].colour;
    const air = this.background;
    this.isAir = Uint8Array.from(MATERIALS, (d) =>
      d.id === M.Empty || (d.colourJitter === 0 && !d.colourEnd && d.colour.every((c, k) => c === air[k])) ? 1 : 0,
    );
    // A fixed scatter of stars (about one cell in 250), some brighter than others.
    this.stars = new Uint8Array(world.size);
    let s = 0x2545f491;
    const starCells = Math.floor(world.height * STAR_ROWS) * world.width;
    for (let i = 0; i < starCells; i++) {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      if ((s >>> 0) % 250 === 0) this.stars[i] = 90 + ((s >>> 8) % 160);
    }
    // The rainbow: an arc centred below the bottom of the grid, its top about a third of the way
    // down, each band a little over 1% of the height wide.
    this.arc = new Uint8Array(world.size);
    const band = Math.max(1, Math.round(world.height * 0.012));
    const cx = world.width / 2;
    const cy = world.height * 1.1;
    const outer = world.height * 0.78;
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        const k = Math.floor((outer - Math.hypot(x - cx, y - cy)) / band);
        if (k >= 0 && k < RAINBOW.length) this.arc[y * world.width + x] = k + 1;
      }
    }
    const shaded = MATERIALS.filter((d) => d.cloudShading);
    this.cloudBase = new Int32Array(MATERIALS.length).fill(-1);
    this.cloudLut = new Uint32Array(Math.max(1, shaded.length) * CLOUD_LEVELS * SHADES);
    shaded.forEach((d, k) => {
      const offset = k * CLOUD_LEVELS * SHADES;
      this.cloudBase[d.id] = offset;
      for (let level = 0; level < CLOUD_LEVELS; level++) {
        const t = level / (CLOUD_LEVELS - 1);
        for (let s = 0; s < SHADES; s++) {
          const j = d.id * SHADES + s;
          // Slightly bluer as it darkens: slate rather than plain grey.
          this.cloudLut[offset + level * SHADES + s] = pack(this.lutR[j] * (1 - 0.55 * t), this.lutG[j] * (1 - 0.53 * t), this.lutB[j] * (1 - 0.45 * t));
        }
      }
    });
    this.cloudRow = new Int32Array(world.width);
    this.cloudDepth = new Uint16Array(world.width);
    this.cloudDist = new Uint8Array(world.size);
    this.isAnomaly = Uint8Array.from(MATERIALS, (d) => (d.category === 'anomaly' ? 1 : 0));
    this.nightR = Int16Array.from(MATERIALS, (d) => (d.nightGlow ? d.nightGlow[0] : -1));
    this.nightG = Uint8Array.from(MATERIALS, (d) => (d.nightGlow ? d.nightGlow[1] : 0));
    this.nightB = Uint8Array.from(MATERIALS, (d) => (d.nightGlow ? d.nightGlow[2] : 0));
    this.shaft = new Float32Array(world.width);
    this.stormRow = new Int32Array(world.width);
    this.stormLevel = new Uint8Array(world.width);
    // Each pouch a half-ellipse, with a column's gap between neighbours.
    this.pouch = Uint8Array.from({ length: world.width }, (_, x) => {
      const u = ((x % MAMMATUS_WIDTH) + 0.5) / MAMMATUS_WIDTH - 0.5;
      return Math.round(MAMMATUS_DROP * Math.sqrt(Math.max(0, 1 - (u * 2.3) ** 2)));
    });
  }

  render(world: World, options: RenderOptions = { heatView: false, cursor: null }): void {
    this.frame++;
    if (options.heatView) this.renderHeat(world);
    else this.renderMaterials(world);
    if (world.figures.length > 0) this.drawFigures(world);
    if (options.flash) this.drawFlash(options.flash);
    if (options.highContrast) this.contrast();
    if (options.preview) this.drawPreview(options.preview);
    else if (options.cursor) this.drawCursor(world, options.cursor);
    this.ctx.putImageData(this.image, 0, 0);
  }

  /** A big blast's flash: every pixel pushed towards white, fading over its frames. */
  private drawFlash(flash: number): void {
    const { pixels } = this;
    const k = Math.min(1, flash / 24) * 0.75;
    const shift = LITTLE_ENDIAN ? 0 : 8;
    const alpha = LITTLE_ENDIAN ? 0xff000000 : 0xff;
    for (let i = 0; i < pixels.length; i++) {
      const p = pixels[i];
      const r = (p >>> shift) & 0xff;
      const g = (p >>> (shift + 8)) & 0xff;
      const b = (p >>> (shift + 16)) & 0xff;
      const r2 = (r + (255 - r) * k) | 0;
      const g2 = (g + (250 - g) * k) | 0;
      const b2 = (b + (235 - b) * k) | 0;
      pixels[i] = ((((b2 << 16) | (g2 << 8) | r2) << shift) | alpha) >>> 0;
    }
  }

  /** Figures over the grid: a few dozen pixels each (see FIGURE_GROWN). */
  private drawFigures(world: World): void {
    const { pixels } = this;
    const { width, height } = world;
    for (const f of world.figures) {
      const wet = f.y >= 2 && IS_LIQUID[world.mat[(f.y - 2) * width + f.x]] === 1;
      // Arms up in water, and in alarm while running from danger.
      const sprite = f.age < GROWN_AT ? FIGURE_CHILD : wet || (f.flee > 0 && f.steps % 2 === 0) ? FIGURE_SWIM : f.steps % 2 === 1 ? FIGURE_STRIDE : FIGURE_GROWN;
      const hurt = f.hurt > 0;
      const skin = hurt ? FIGURE_HURT : FIGURE_SKIN[f.serial % FIGURE_SKIN.length];
      const clothes = hurt ? FIGURE_HURT : FIGURE_CLOTHES[(f.serial >> 2) % FIGURE_CLOTHES.length];
      const hair = FIGURE_HAIR[(f.serial * 7 + 3) % FIGURE_HAIR.length];
      const top = f.y - sprite.length + 1;
      for (let r = 0; r < sprite.length; r++) {
        const y = top + r;
        if (y < 0 || y >= height) continue;
        const row = sprite[r];
        const left = f.x - (row.length >> 1);
        for (let c = 0; c < row.length; c++) {
          const ch = row[c];
          if (ch === '.') continue;
          const x = left + c;
          if (x < 0 || x >= width) continue;
          const col = ch === 'H' || ch === 'A' ? skin : ch === 'R' ? hair : ch === 'L' ? FIGURE_LEGS : clothes;
          pixels[y * width + x] = pack(col[0], col[1], col[2]);
        }
      }
    }
  }

  /** High contrast: every pixel more saturated and through a steeper curve. Only runs when it's on. */
  private contrast(): void {
    const { pixels } = this;
    const shift = LITTLE_ENDIAN ? 0 : 8;
    const alpha = LITTLE_ENDIAN ? 0xff000000 : 0xff;
    for (let i = 0; i < pixels.length; i++) {
      const p = pixels[i];
      const r = (p >>> shift) & 0xff;
      const g = (p >>> (shift + 8)) & 0xff;
      const b = (p >>> (shift + 16)) & 0xff;
      const grey = (r + g + b) / 3;
      const r2 = HC_CURVE[clamp255(grey + (r - grey) * HC_SATURATION)];
      const g2 = HC_CURVE[clamp255(grey + (g - grey) * HC_SATURATION)];
      const b2 = HC_CURVE[clamp255(grey + (b - grey) * HC_SATURATION)];
      pixels[i] = ((((b2 << 16) | (g2 << 8) | r2) << shift) | alpha) >>> 0;
    }
  }

  private renderMaterials(world: World): void {
    const { mat, shade, life, burn, charge, size, width } = world;
    const { pixels, lut, lutR, lutG, lutB, fadeFrames, flickers, isGlow, cloudLut, cloudBase, cloudRow, cloudDepth, cloudDist, chargeHead, chargeTail, litLut } = this;
    // Thick clouds are lit from above: they darken the deeper a cell is below the cloud's top.
    cloudRow.fill(-100);
    const glowShift = this.frame >> 3;
    const [bgR, bgG, bgB] = this.skyColour(world);
    const bg = pack(bgR, bgG, bgB);
    const { isAir, stars, arc, arcColours } = this;
    // Stars show on clear nights, fading in as it gets dark, and twinkle a little.
    const starlight = world.sun < -0.3 ? Math.min(1, (-world.sun - 0.3) / 0.5) : 0;
    // A rainbow, faint, while the sun shines on falling rain (counted below, for the next frame).
    const bow = this.rainbow * RAINBOW_ALPHA;
    if (bow > 0.01) {
      for (let k = 0; k < RAINBOW.length; k++) {
        const [r, g, b] = RAINBOW[k];
        arcColours[k + 1] = pack(bgR + (r - bgR) * bow, bgG + (g - bgG) * bow, bgB + (b - bgB) * bow);
      }
    }
    const vel = world.vel;
    const water: number = M.Water;
    const storm: number = M.StormCloud;
    const steam: number = M.Steam;
    let rain = 0;
    const { shaft, shaftLut, stormRow, stormLevel, pouch } = this;
    shaft.fill(0);
    stormRow.fill(-100);
    for (let k = 0; k < SHAFT_LEVELS; k++) {
      const a = (SHAFT_ALPHA * (k + 1)) / SHAFT_LEVELS;
      shaftLut[k] = pack(bgR + (SHAFT_GREY[0] - bgR) * a, bgG + (SHAFT_GREY[1] - bgG) * a, bgB + (SHAFT_GREY[2] - bgB) * a);
    }
    const stormLut = cloudBase[storm];
    const { halos, isAnomaly, nightR, nightG, nightB } = this;
    let haloCount = 0;
    const darks = this.darks;
    let darkCount = 0;
    const ooze: number = M.UmbralOoze;
    const mimic: number = M.MimicDust;
    // The column and row of cell i, kept as the loop goes (cheaper than a division per cell).
    let cx = -1;
    let cy = 0;
    const fireBase = M.Fire * SHADES;
    let seed = this.seed;

    for (let i = 0; i < size; i++) {
      if (++cx === width) {
        cx = 0;
        cy++;
      }
      const m = mat[i];
      if (isAir[m]) {
        // Just under a thinning storm's base: a mammatus pouch.
        const below = cy - stormRow[cx];
        if (below <= pouch[cx] && stormLut >= 0) {
          pixels[i] = cloudLut[stormLut + stormLevel[cx] * SHADES + shade[i]];
          continue;
        }
        const sh = shaft[cx];
        if (sh > 0.02) {
          shaft[cx] = sh * SHAFT_FADE;
          if (!(bow > 0.01 && arc[i] !== 0)) {
            pixels[i] = shaftLut[Math.min(SHAFT_LEVELS - 1, (sh * SHAFT_LEVELS) | 0)];
            continue;
          }
        }
        if (starlight > 0 && stars[i] !== 0) {
          const twinkle = ((i * 7 + glowShift) & 7) === 0 ? 0.6 : 1;
          const v = stars[i] * starlight * twinkle;
          pixels[i] = pack(bgR + ((v - bgR) * 0.9) | 0, bgG + ((v - bgG) * 0.9) | 0, bgB + ((v * 1.05 - bgB) * 0.9) | 0);
        } else if (bow > 0.01 && arc[i] !== 0) pixels[i] = arcColours[arc[i]];
        else pixels[i] = bg;
        continue;
      }
      // (Above CHARGE_ACTIVE: a conducting liquid resting after a pulse, which doesn't glow.)
      if (charge[i] !== 0 && charge[i] <= CHARGE_ACTIVE) {
        pixels[i] = charge[i] === CHARGE_ACTIVE ? chargeHead[m] : chargeTail[m];
        continue;
      }
      // Cheap xorshift for flicker; no Math.random in the hot loop.
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;

      if (isAnomaly[m] && haloCount < MAX_HALOS) halos[haloCount++] = i;
      else if (m === ooze && darkCount < MAX_DARK) darks[darkCount++] = i;
      if (litLut[m] !== 0 && life[i] > 0) {
        pixels[i] = litLut[m];
      } else if (burn[i] > 0 && (seed & 3) !== 0) {
        pixels[i] = lut[fireBase + ((seed >>> 4) & (SHADES - 1))];
      } else if (m === M.Fire) {
        pixels[i] = lut[fireBase + ((seed >>> 4) & (SHADES - 1))];
      } else if (isGlow[m]) {
        pixels[i] = lut[m * SHADES + ((shade[i] + glowShift) & (SHADES - 1))];
      } else if (fadeFrames[m] && (life[i] < fadeFrames[m] || flickers[m] || m === steam)) {
        let a = Math.min(1, life[i] / fadeFrames[m]);
        if (flickers[m]) a *= 0.55 + ((seed >>> 8) & 255) / 567;
        if (m === steam) a *= this.steamAlpha(mat, i, cx, cy, width, world.height);
        const j = m * SHADES + shade[i];
        pixels[i] = pack(
          (bgR + (lutR[j] - bgR) * a) | 0,
          (bgG + (lutG[j] - bgG) * a) | 0,
          (bgB + (lutB[j] - bgB) * a) | 0,
        );
      } else if (cloudBase[m] >= 0) {
        const x = i % width;
        const y = (i - x) / width;
        // Lit from above: a cell's depth is one more than a blend of the depths above it and
        // diagonally above it, so light spreads softly down from every bump on top and the cloud
        // reads as rounded lobes rather than flat bands or vertical stripes. A small gap above (a
        // raindrop, a hole) doesn't count as open sky, or every hole would draw a bright streak.
        let up = 0;
        let upLeft = 0;
        let upRight = 0;
        if (y > 0) {
          const u = i - width;
          up = cloudBase[mat[u]] >= 0 ? cloudDist[u] : y - cloudRow[x] <= CLOUD_GAP ? cloudDepth[x] : 0;
          upLeft = x === 0 ? up : cloudBase[mat[u - 1]] >= 0 ? cloudDist[u - 1] : y - cloudRow[x - 1] <= CLOUD_GAP ? cloudDepth[x - 1] : 0;
          upRight = x === width - 1 ? up : cloudBase[mat[u + 1]] >= 0 ? cloudDist[u + 1] : y - cloudRow[x + 1] <= CLOUD_GAP ? cloudDepth[x + 1] : 0;
        }
        let depth = 1 + ((upLeft + 2 * up + upRight) >> 2);
        if (depth > 255) depth = 255;
        cloudDist[i] = depth;
        cloudDepth[x] = depth;
        cloudRow[x] = y;
        const level = depth <= CLOUD_LIT ? 0 : Math.min(CLOUD_LEVELS - 1, (((depth - CLOUD_LIT) * (CLOUD_LEVELS - 1)) / CLOUD_DEEP) | 0);
        pixels[i] = cloudLut[cloudBase[m] + level * SHADES + shade[i]];
        if (m === storm) {
          if (shaft[x] < SHAFT_START) shaft[x] = SHAFT_START;
          // Only a storm thinning out (raining itself out) hangs pouches.
          stormRow[x] = depth <= MAMMATUS_DEPTH ? y : -100;
          stormLevel[x] = level;
        }
      } else {
        if (starlight > 0 && nightR[m] >= 0) {
          // Glowing in the dark (bioluminescent algae, foxfire), more as the night deepens, shimmering.
          const j = m * SHADES + shade[i];
          const a = starlight * (0.55 + ((shade[i] + glowShift) & 7) * 0.05);
          pixels[i] = pack(lutR[j] + (nightR[m] - lutR[j]) * a, lutG[j] + (nightG[m] - lutG[j]) * a, lutB[j] + (nightB[m] - lutB[j]) * a);
        } else if (m === mimic) {
          // Mimic dust borrows the colour of whatever it touches: below, beside or above.
          let n = cy < world.height - 1 ? mat[i + width] : 0;
          if (isAir[n] || n === mimic) n = cx > 0 ? mat[i - 1] : 0;
          if (isAir[n] || n === mimic) n = cx < width - 1 ? mat[i + 1] : 0;
          if (isAir[n] || n === mimic) n = cy > 0 ? mat[i - width] : 0;
          pixels[i] = lut[(isAir[n] || n === mimic ? m : n) * SHADES + shade[i]];
        } else pixels[i] = lut[m * SHADES + shade[i]];
        if (m === water && vel[i] > 2) {
          rain++;
          // A drop falling under a storm keeps its shaft going.
          if (shaft[cx] > 0) shaft[cx] = Math.min(1, shaft[cx] + SHAFT_DROP);
        } else if (!flickers[m] && fadeFrames[m] === 0) {
          // Ground, a pool, anything solid: the shaft stops here.
          shaft[cx] = 0;
        }
      }
    }
    this.seed = seed;
    // Umbral ooze eats the light around it: everything nearby is dimmed, more where there's more of it.
    for (let k = 0; k < darkCount; k++) {
      const c = darks[k];
      const ox = c % width;
      const oy = (c - ox) / width;
      for (let dy = -DARK_REACH; dy <= DARK_REACH; dy++) {
        const y = oy + dy;
        if (y < 0 || y >= world.height) continue;
        for (let dx = -DARK_REACH; dx <= DARK_REACH; dx++) {
          const x = ox + dx;
          if (x < 0 || x >= width || dx * dx + dy * dy > DARK_REACH * DARK_REACH) continue;
          const n = y * width + x;
          if (mat[n] === ooze) continue;
          pixels[n] = dim(pixels[n], DARK_FACTOR);
        }
      }
    }
    // Each anomaly's halo: the air around it, faintly tinted its colour (fading with distance).
    for (let k = 0; k < haloCount; k++) {
      const c = halos[k];
      const hx = c % width;
      const hy = (c - hx) / width;
      const j0 = mat[c] * SHADES + shade[c];
      for (let dy = -HALO_REACH; dy <= HALO_REACH; dy++) {
        const y = hy + dy;
        if (y < 0 || y >= world.height) continue;
        for (let dx = -HALO_REACH; dx <= HALO_REACH; dx++) {
          const x = hx + dx;
          const d2 = dx * dx + dy * dy;
          if (x < 0 || x >= width || d2 === 0 || d2 > HALO_REACH * HALO_REACH) continue;
          const n = y * width + x;
          if (!isAir[mat[n]]) continue;
          const a = HALO_ALPHA * (1 - Math.sqrt(d2) / (HALO_REACH + 1));
          pixels[n] = pack(bgR + (lutR[j0] - bgR) * a, bgG + (lutG[j0] - bgG) * a, bgB + (lutB[j0] - bgB) * a);
        }
      }
    }
    const target = world.sun > 0.2 ? Math.min(1, rain / RAINBOW_RAIN) * Math.min(1, world.sun * 1.5) : 0;
    this.rainbow += (target - this.rainbow) * (target > this.rainbow ? 0.03 : 0.01);
  }

  /**
   * How strongly a steam cell shows, by how much steam is round it: faint on its own, and full white
   * only in a dense plume. (Drawn alike, stray cells high up looked like stars.)
   */
  private steamAlpha(mat: ArrayLike<number>, i: number, x: number, y: number, width: number, height: number): number {
    const steam: number = M.Steam;
    let n = 0;
    if (x > 0 && mat[i - 1] === steam) n++;
    if (x < width - 1 && mat[i + 1] === steam) n++;
    if (y > 0 && mat[i - width] === steam) n++;
    if (y < height - 1 && mat[i + width] === steam) n++;
    return STEAM_ALPHA[n];
  }

  /**
   * The colour of the sky (and of air everywhere): bluer in sunshine, near-black on a clear night,
   * with Day and night on, warm around sunrise and sunset, and dull under a veil of volcanic ash
   * (which also turns sunrise and sunset a deeper red).
   */
  private skyColour(world: World): [number, number, number] {
    const sun = world.sun;
    const base = this.background;
    const to = sun >= 0 ? DAY_SKY : NIGHT_SKY;
    const a = Math.min(1, Math.abs(sun));
    let r = base[0] + (to[0] - base[0]) * a;
    let g = base[1] + (to[1] - base[1]) * a;
    let b = base[2] + (to[2] - base[2]) * a;
    const haze = world.haze;
    if (world.dayLength > 0 && a < 0.4) {
      const d = (1 - a / 0.4) * 0.7;
      // Under a veil of ash, sunrise and sunset glow a deeper red (as after real eruptions).
      const dr = DUSK_SKY[0] + (ASH_DUSK[0] - DUSK_SKY[0]) * haze;
      const dg = DUSK_SKY[1] + (ASH_DUSK[1] - DUSK_SKY[1]) * haze;
      const db = DUSK_SKY[2] + (ASH_DUSK[2] - DUSK_SKY[2]) * haze;
      r += (dr - r) * d;
      g += (dg - g) * d;
      b += (db - b) * d;
    }
    // A veil of volcanic ash high up turns the day sky dull.
    if (haze > 0 && sun > 0) {
      const d = haze * 0.7 * a;
      r += (ASH_SKY[0] - r) * d;
      g += (ASH_SKY[1] - g) * d;
      b += (ASH_SKY[2] - b) * d;
    }
    return [r | 0, g | 0, b | 0];
  }

  private renderHeat(world: World): void {
    const { mat, shade, temp, size } = world;
    const { pixels, dimLut, heatLut } = this;
    // Whatever is near the air's own temperature (which follows the seasons) shows as itself.
    const air = world.ambient;
    for (let i = 0; i < size; i++) {
      const t = temp[i];
      const d = t - air;
      if (d > -ROOM_BAND && d < ROOM_BAND) {
        pixels[i] = dimLut[mat[i] * SHADES + shade[i]];
      } else {
        pixels[i] = heatLut[heatLevel(t)];
      }
    }
  }

  /** Lighten the cells a shape will cover, so you can see it before letting go. */
  private drawPreview(p: { cells: Int32Array; count: number }): void {
    const data = this.image.data;
    for (let k = 0; k < p.count; k++) {
      const o = p.cells[k] * 4;
      data[o] = data[o] * 0.45 + 140;
      data[o + 1] = data[o + 1] * 0.45 + 140;
      data[o + 2] = data[o + 2] * 0.45 + 140;
    }
  }

  /** Lighten the cells on the brush's edge, so you can see where you're about to draw. */
  private drawCursor(world: World, c: { x: number; y: number; radius: number }): void {
    const data = this.image.data;
    const r = Math.max(0, Math.floor(c.radius));
    const inner = r * r - r;
    const outer = r * r + r;
    for (let dy = -r; dy <= r; dy++) {
      const y = c.y + dy;
      if (y < 0 || y >= world.height) continue;
      for (let dx = -r; dx <= r; dx++) {
        const x = c.x + dx;
        const d2 = dx * dx + dy * dy;
        if (x < 0 || x >= world.width || d2 > outer || (r > 0 && d2 <= inner)) continue;
        const p = (y * world.width + x) * 4;
        data[p] = data[p] * 0.45 + 140;
        data[p + 1] = data[p + 1] * 0.45 + 140;
        data[p + 2] = data[p + 2] * 0.45 + 140;
      }
    }
  }
}

/** CSS colour for a material's swatch in the palette. */
export function swatchColour(id: number): string {
  const def = MATERIALS[id];
  const [r, g, b] = def.colourEnd
    ? def.colour.map((c, k) => Math.round((c + def.colourEnd![k]) / 2))
    : def.colour;
  return `rgb(${r}, ${g}, ${b})`;
}

/** Heat view: the colour level (0..255) for a temperature, 63 being room temperature. */
export function heatLevel(t: number): number {
  const d = t - AMBIENT_TEMP;
  return d < 0 ? Math.max(0, Math.round(63 + d * (63 / 50))) : Math.min(255, 64 + Math.round(Math.sqrt(d / 1200) * 191));
}

/** Heat view: the colour of a level, from bright blue (cold) through dark (room) to red, yellow and white (hot). */
function heatLevelRgb(k: number): [number, number, number] {
  if (k < 64) {
    // cold: bright blue at k = 0 fading to dark at k = 63 (ambient)
    const a = 1 - k / 63;
    return [20 + 60 * a, 40 + 120 * a, 60 + 195 * a];
  }
  // hot: dark red -> red -> orange -> yellow -> white
  const a = (k - 64) / 191;
  return [60 + 195 * Math.min(1, a * 2), 20 + 235 * Math.max(0, Math.min(1, a * 2 - 0.5)), 20 + 235 * Math.max(0, a * 2 - 1.2)];
}

/** CSS colour the heat view gives a temperature (for its legend). */
export function heatColour(t: number): string {
  // Room temperature shows the materials themselves, dimmed: a neutral dark grey stands for that.
  if (Math.abs(t - AMBIENT_TEMP) < 1) return 'rgb(34, 34, 40)';
  const [r, g, b] = heatLevelRgb(heatLevel(t)).map((c) => Math.round(c));
  return `rgb(${r}, ${g}, ${b})`;
}
