/** Entry point: wires the simulation, renderer and UI together and runs the frame loop. */
import { PALETTE, World, seasonName } from './sim';
import { Renderer } from './render/renderer';
import { FlashLimiter } from './render/flash';
import { PointerInput } from './ui/input';
import { setupControls, toast, welcome } from './ui/controls';
import { autosave, loadFromHash, restoreAutosave } from './ui/scenes';
import { createState } from './ui/state';
import { firstVisit, loadDiscovery, loadGoals, loadMode, loadRun, loadTools, saveRun, saveTools } from './ui/progress';
import { syncJournalButton } from './ui/journal';
import { Sound } from './ui/sound';
import { History } from './ui/history';
import { View } from './ui/view';
import { HoverLabel } from './ui/hover';
import { Palette } from './ui/palette';

/** The grid is sized to the window at load, up to roughly this many cells (the performance budget). */
const TARGET_CELLS = 80_000;
/** Smallest on-screen size of a cell, in CSS pixels. */
const MIN_CELL_PX = 3;
/** Simulation ticks per second at 1× speed. */
const TICK_HZ = 60;
/** Never run more than this many sim steps in one animation frame (avoids a spiral on slow devices). */
const MAX_STEPS_PER_FRAME = 4;
/**
 * Nor start another once a frame has spent this long (ms) on them. A slow machine that tried to catch
 * up made the next frame later still, and fell to 7 fps; this way the game runs a little slow instead,
 * and drawing stays responsive.
 */
const STEP_BUDGET_MS = 12;
/** The readout calls high ash a volcanic winter once it has taken this many degrees off the air; less goes unnoticed. */
const WINTER_CHILL = 3;

const stage = document.getElementById('stage') as HTMLElement;
const canvas = document.getElementById('canvas') as HTMLCanvasElement;
const fps = document.getElementById('fps') as HTMLElement;
// The readout in the corner: the frame rate and grid size, then any news (the season, a volcanic
// winter). Phones show only the news, and nothing when there's none (see #fps in style.css).
const fpsRate = document.createElement('span');
fpsRate.className = 'fps-rate';
const fpsNews = document.createElement('span');
fpsNews.className = 'fps-news';
fps.append(fpsRate, fpsNews);

function gridSize(): [number, number] {
  const w = Math.max(200, stage.clientWidth);
  const h = Math.max(200, stage.clientHeight);
  const cell = Math.max(MIN_CELL_PX, Math.sqrt((w * h) / TARGET_CELLS));
  return [Math.max(60, Math.floor(w / cell)), Math.max(60, Math.floor(h / cell))];
}

const state = createState(loadMode(), loadTools());
const discovery = loadDiscovery();
// The palette is built before the grid is measured: its rows take room from the stage, and a grid
// measured without them comes out too tall for the stage, leaving bars down the sides.
// A hint answers a tap on a locked slot, so it shows at once (see toast).
const palette = new Palette(document.getElementById('palette') as HTMLElement, state, discovery, (message) => toast(message, 4000, true));
// Likewise the journal button, whose plain "Journal" placeholder would wrap a phone's toolbar onto
// a second row.
syncJournalButton(document.getElementById('journal-button') as HTMLElement, state.mode !== 'discovery', discovery, loadGoals());
const [cols, rows] = gridSize();
const world = new World(cols, rows, (Math.random() * 2 ** 32) >>> 0);
const renderer = new Renderer(canvas, world);
const history = new History(world, { get: () => state.example, set: (v) => (state.example = v) });
const view = new View(stage, canvas, cols, rows);
const input = new PointerInput(canvas, world, state, () => history.push(), view, (restore) => history.discard(restore));
const sound = new Sound();
// The hover label won't name a palette material the player hasn't discovered yet (others, like
// leaves and sparks, have no slot to give away).
const inPalette = new Set<number>(PALETTE.map((d) => d.id));
const hover = new HoverLabel(
  stage,
  canvas,
  document.getElementById('hover-label') as HTMLElement,
  world,
  (m) => !inPalette.has(m) || palette.isAvailable(m),
  () => state.drawTool === 'look',
);
const controls = setupControls(state, world, discovery, sound, history, view, palette, input);
const sharedLink = location.hash.includes('scene=');
// A first-time player gets a word on where to start (unless they came by a shared scene's link).
if (firstVisit() && !sharedLink) {
  welcome('Welcome! Draw with the mouse or a finger. Each "?" is a material you can already make: tap it for a hint. The counter at the top (or J) opens the journal, with goals to try.', 12000);
}
// Pick up where you left off: the scene as it was when the page was last hidden or closed (unless
// the page was opened with a scene's link, which wins).
const restored = sharedLink ? null : restoreAutosave(world);
if (restored) {
  state.example = restored.example;
  controls.syncSettings();
  // A scene left paused stays paused, or a fuse set up with care would go off by itself.
  Object.assign(state, loadRun());
  controls.syncRun();
  const cut = restored.cut ? ', though this window is smaller, so the parts that don\'t fit are cut off' : '';
  toast(state.paused ? `Back where you left off${cut}, still paused: press Play to set it going` : `Back where you left off${cut} (Clear empties the scene)`);
}
const keep = (): void => {
  autosave(world, state.example);
  saveTools(state);
  saveRun(state);
};
// Phones may close a hidden page without warning, so keep it as soon as the page is hidden.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') keep();
});
window.addEventListener('pagehide', keep);
loadFromHash(world).then(
  (loaded) => loaded && toast(controls.opened('Loaded shared scene', loaded.cut), 8000),
  (err: unknown) => toast(`Couldn't load the shared scene: ${err instanceof Error ? err.message : err}`),
);

/** Scale the canvas to fit the stage, keeping cells square. */
function fit(): void {
  const scale = Math.min(stage.clientWidth / cols, stage.clientHeight / rows);
  canvas.style.width = `${Math.floor(cols * scale)}px`;
  canvas.style.height = `${Math.floor(rows * scale)}px`;
  view.apply();
}
// The stage changes size with the window and when the mobile toolbar folds open.
new ResizeObserver(fit).observe(stage);
fit();

// Big blasts flash the whole screen: never in quick succession, and not at all for anyone who has asked
// their system for less motion.
const flashes = new FlashLimiter();
const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

let last = performance.now();
let acc = 0;
let frames = 0;
let goalTick = 0;
let fpsTime = last;

function frame(now: number): void {
  const dt = Math.min(100, now - last);
  last = now;

  input.apply();

  if (!state.paused) {
    acc += (dt / 1000) * TICK_HZ * state.speed;
    let steps = 0;
    const start = performance.now();
    let late = false;
    while (acc >= 1 && !late) {
      world.step();
      acc -= 1;
      steps++;
      late = steps === MAX_STEPS_PER_FRAME || performance.now() - start > STEP_BUDGET_MS;
    }
    // Let go of the steps there was no time for, rather than owe them to the next frame.
    if (late) acc %= 1;
  } else {
    acc = 0;
    for (; state.pendingSteps > 0; state.pendingSteps--) world.step();
  }

  const c = input.cursor();
  // Watching stone stops changing while the pointer is over it.
  world.watchX = c ? c.x : -1;
  world.watchY = c ? c.y : -1;
  controls.checkDiscoveries();
  // Goals are worth checking about once a second, not every frame (some scan the whole grid).
  if (++goalTick >= 60) {
    goalTick = 0;
    controls.checkGoals();
  }
  sound.update(world, !state.paused);

  const flash = calm.matches ? 0 : flashes.next(world.flash, now);
  renderer.render(world, { flash, heatView: state.heatView, cursor: c && { x: c.x, y: c.y, radius: state.drawTool === 'look' ? 0 : state.brush }, preview: input.preview(), highContrast: state.highContrast });

  hover.update(now, state.heatView);

  frames++;
  if (now - fpsTime >= 500) {
    const news: string[] = [];
    if (world.yearLength > 0) news.push(`${seasonName((world.yearClock % world.yearLength) / world.yearLength)}, ${world.ambient}°`);
    if (world.chill >= WINTER_CHILL) news.push(`volcanic winter (−${world.chill}°)`);
    fpsRate.textContent = `${Math.round((frames * 1000) / (now - fpsTime))} fps · ${cols}×${rows}`;
    fpsNews.textContent = news.join(' · ');
    fps.classList.toggle('quiet', news.length === 0);
    frames = 0;
    fpsTime = now;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
