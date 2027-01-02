/**
 * Toolbar, scene menu, Discovery mode (journal, mode switch, unlock messages), help panel and
 * keyboard shortcuts. The palette itself is in palette.ts.
 */
import { EXAMPLES, M, NEEDS, PALETTE, type Discovery, type MaterialId, type World } from '../sim';
import { hideDialog, showDialog, trapTab } from './dialog';
import { Journal, syncJournalButton } from './journal';
import { ERASER_KEY, type Palette } from './palette';
import { loadGoals, loadHighContrast, resetProgress, saveDiscovery, saveGoals, saveHighContrast, saveMode, takeProgress, type Mode } from './progress';
import { downloadScene, loadFromBrowser, loadFromFile, saveToBrowser, shareLink } from './scenes';
import { heatColour } from '../render/renderer';
import { DAY_LENGTH, MAX_BRUSH, MIN_BRUSH, SPEEDS, SUNS, WINDS, YEAR_LENGTH, type GameState } from './state';
import type { Sound } from './sound';
import type { History } from './history';
import type { View } from './view';
import type { PointerInput } from './input';
import type { DrawTool } from './state';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

/** A message stays up at least this long (ms) before the next one can replace it. */
const TOAST_MIN = 3000;
/** At most this many messages wait their turn; past that the oldest waiting is dropped. */
const TOAST_QUEUE = 4;
const toastQueue: [string, number][] = [];
let toastTimer = 0;
let toastShownAt = 0;
let toastUntil = 0;
/** The message showing, and whether the player asked for it. */
let toastText = '';
let toastAsked = false;
/** The message showing is the welcome, which a message the player asks for replaces for good. */
let toastWelcome = false;

/**
 * Show a short message at the bottom of the canvas (for `ms` milliseconds). A message arriving on
 * its own (a discovery, a goal met) while another has been up for less than TOAST_MIN waits its
 * turn, so an example's caption or the welcome isn't wiped out by the first discovery. A message the
 * player asked for (`asked`: a hint for a locked material, what a button just did) shows at once;
 * one it cuts short goes back to the front of the queue.
 */
export function toast(message: string, ms = 2600, asked = false): void {
  const now = performance.now();
  const showing = now < toastUntil;
  if (asked) {
    if (showing && !toastAsked && !toastWelcome && now - toastShownAt < TOAST_MIN) {
      toastQueue.unshift([toastText, Math.max(TOAST_MIN, toastUntil - now)]);
      if (toastQueue.length > TOAST_QUEUE) toastQueue.pop();
    }
    showToast(message, ms, true);
    return;
  }
  // Wait while the one showing is new, and always behind any already waiting, so they keep their order.
  if (showing && (now - toastShownAt < TOAST_MIN || toastQueue.length > 0)) {
    toastQueue.push([message, ms]);
    if (toastQueue.length > TOAST_QUEUE) toastQueue.shift();
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(nextToast, Math.max(0, toastShownAt + TOAST_MIN - now));
    return;
  }
  showToast(message, ms, false);
}

const REWARD_WORDS = ' Reward unlocked!';

/** The waiting "Discovered ..." message and the names in it, so later discoveries join it. */
let waitingDiscovery: { entry: [string, number]; names: string[] } | null = null;

/** "Steam", "Steam and Ice", "Steam, Ice and Fish". */
function listNames(names: readonly string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Announce discoveries. If an earlier discovery message is still waiting its turn, these join it
 * (with the count brought up to date) rather than queueing another, so a burst of discoveries, as
 * when a busy scene opens, isn't cut down to the last four messages.
 */
function toastDiscoveries(names: readonly string[], tail: string): void {
  if (waitingDiscovery && toastQueue.includes(waitingDiscovery.entry)) {
    waitingDiscovery.names.push(...names);
    // Keep the reward's word if an earlier discovery in it was the reward.
    const reward = waitingDiscovery.entry[0].includes(REWARD_WORDS) && !tail.includes(REWARD_WORDS) ? REWARD_WORDS : '';
    waitingDiscovery.entry[0] = `Discovered ${listNames(waitingDiscovery.names)}! ${tail}${reward}`;
    return;
  }
  toast(`Discovered ${listNames(names)}! ${tail}`);
  const last = toastQueue[toastQueue.length - 1];
  waitingDiscovery = last && last[0].startsWith('Discovered ') ? { entry: last, names: [...names] } : null;
}

/**
 * The first-time welcome: shown like any message, but one the player asks for (an example's caption,
 * a mode switched) replaces it for good, as it's then out of date.
 */
export function welcome(message: string, ms: number): void {
  toast(message, ms);
  toastWelcome = toastText === message;
}

/** An example's caption: at the top of the scene, clear of what it describes. */
function caption(message: string, ms: number): void {
  toast(message, ms, true);
  byId<HTMLElement>('toast').classList.add('caption');
}

function showToast(message: string, ms: number, asked: boolean): void {
  const el = byId<HTMLElement>('toast');
  toastWelcome = false;
  el.classList.remove('caption');
  el.textContent = message;
  el.hidden = false;
  toastText = message;
  toastAsked = asked;
  toastShownAt = performance.now();
  toastUntil = toastShownAt + ms;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(nextToast, toastQueue.length > 0 ? Math.min(ms, TOAST_MIN) : ms);
}

/** The next waiting message, or, with none, hide this one once its time is up. */
function nextToast(): void {
  const next = toastQueue.shift();
  if (next) return showToast(next[0], next[1], false);
  const left = toastUntil - performance.now();
  if (left > 0) toastTimer = window.setTimeout(nextToast, left);
  else byId<HTMLElement>('toast').hidden = true;
}

export interface Controls {
  /** Call after World.step() in Discovery mode: unlocks and announces anything newly made. */
  checkDiscoveries(): void;
  /** Call now and then (about once a second): announces goals newly met, in either mode. */
  checkGoals(): void;
  /** Call when a scene has been opened (a link, a file, a save): see `opened` below. Returns what to say. */
  opened(what: string, cut: boolean): string;
  /** Show the world's settings in the toolbar (after restoring the autosave, which brings its own). */
  syncSettings(): void;
  /** Show the state's paused and speed in their controls. */
  syncRun(): void;
}

export function setupControls(
  state: GameState,
  world: World,
  discovery: Discovery,
  sound: Sound,
  history: History,
  view: View,
  palette: Palette,
  input: PointerInput,
): Controls {
  const toolbar = byId<HTMLElement>('toolbar');
  const playBtn = byId<HTMLButtonElement>('play');
  const stepBtn = byId<HTMLButtonElement>('step');
  const clearBtn = byId<HTMLButtonElement>('clear');
  const speedSel = byId<HTMLSelectElement>('speed');
  const windSel = byId<HTMLSelectElement>('wind');
  const sunSel = byId<HTMLSelectElement>('sun');
  const soundBtn = byId<HTMLButtonElement>('sound');
  const heatBtn = byId<HTMLButtonElement>('heat');
  const edgesBtn = byId<HTMLButtonElement>('edges');
  const collapseBtn = byId<HTMLButtonElement>('collapse');
  const brush = byId<HTMLInputElement>('brush');
  const brushValue = byId<HTMLElement>('brush-value');
  const moreBtn = byId<HTMLButtonElement>('more');
  const lessBtn = byId<HTMLButtonElement>('less');
  const sceneBtn = byId<HTMLButtonElement>('scene-button');
  const sceneMenu = byId<HTMLElement>('scene-menu');
  const sceneFile = byId<HTMLInputElement>('scene-file');
  const helpBtn = byId<HTMLButtonElement>('help-button');
  const help = byId<HTMLElement>('help');
  const helpClose = byId<HTMLButtonElement>('help-close');

  const selectTool = (id: MaterialId): void => void palette.select(id);

  // --- zoom: a small readout in the corner while zoomed in (click the number to see the whole grid)
  const zoomBox = byId<HTMLDivElement>('zoom');
  const zoomReset = byId<HTMLButtonElement>('zoom-reset');
  byId<HTMLButtonElement>('zoom-in').addEventListener('click', () => view.zoomIn());
  byId<HTMLButtonElement>('zoom-out').addEventListener('click', () => view.zoomOut());
  zoomReset.addEventListener('click', () => view.reset());
  view.onChange(() => {
    zoomBox.hidden = view.zoom === 1;
    zoomReset.textContent = `${view.zoom < 10 ? view.zoom.toFixed(1).replace(/\.0$/, '') : Math.round(view.zoom)}×`;
  });

  // --- drawing tools, beside the material tabs
  const svg = (body: string): string =>
    `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const drawTools: readonly (readonly [DrawTool, string, string, string])[] = [
    ['brush', 'B', 'Brush: draw freehand', svg('<path d="M4 18c3-1 3-6 6-6s2 5 5 4 3-7 5-9" />')],
    ['line', 'L', 'Line: drag a straight line', svg('<path d="M5 19 19 5" />')],
    ['box', 'R', 'Box: drag out a rectangle', svg('<rect x="4.5" y="6" width="15" height="12" rx="1" />')],
    ['circle', 'O', 'Circle: drag out from the centre', svg('<circle cx="12" cy="12" r="7.5" />')],
    ['replace', 'X', 'Replace: swap the material you start on for the selected one', svg('<path d="M5 8h12l-3-3M19 16H7l3 3" />')],
    // Draws nothing: names what's under the finger, for phones, which have no resting pointer.
    ['look', 'I', "What's this? Touch or point at something to name it", svg('<circle cx="10.5" cy="10.5" r="6" /><path d="M15 15l5 5" /><path d="M8.8 8.9a1.8 1.8 0 1 1 2.4 1.7c-.5.2-.7.6-.7 1.1" stroke-width="1.8" /><path d="M10.5 13.4h.01" stroke-width="2.4" />')],
  ];
  const toolRow = byId<HTMLDivElement>('draw-tools');
  const toolButtons = new Map<DrawTool, HTMLButtonElement>();
  for (const [id, key, label, icon] of drawTools) {
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = icon;
    b.title = `${label} (Shift+${key})`;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => setDrawTool(id));
    toolRow.append(b);
    toolButtons.set(id, b);
  }
  const gap = document.createElement('span');
  gap.className = 'tool-gap';
  const fillBtn = document.createElement('button');
  fillBtn.type = 'button';
  fillBtn.innerHTML = svg('<rect x="5" y="5" width="14" height="14" rx="1" fill="currentColor" stroke="none" opacity="0.85" />');
  fillBtn.title = 'Filled boxes and circles, or just outlines (Shift+F)';
  fillBtn.setAttribute('aria-label', 'Filled shapes');
  fillBtn.addEventListener('click', () => setFill(!state.fill));
  // Fixed: powders drawn while it's on stay where they're put, for building shapes out of sand.
  const fixBtn = document.createElement('button');
  fixBtn.type = 'button';
  fixBtn.innerHTML = svg('<path d="M9 3h6l-1 6 3 3H7l3-3z" /><path d="M12 12v9" />');
  fixBtn.title = 'Fixed: powders you draw (sand, earth...) stay where you put them (Shift+P)';
  fixBtn.setAttribute('aria-label', 'Fixed powders');
  const setFixed = (fixed: boolean): void => {
    world.drawFixed = fixed;
    fixBtn.setAttribute('aria-pressed', String(fixed));
  };
  fixBtn.addEventListener('click', () => setFixed(!world.drawFixed));
  toolRow.append(gap, fillBtn, fixBtn);
  // On a touch screen the help shows the tools' own icons, in place of their keys.
  for (const el of document.querySelectorAll<HTMLElement>('#help [data-tools]')) {
    for (const name of (el.dataset.tools ?? '').split(' ')) {
      const from = name === 'fill' ? fillBtn : name === 'fix' ? fixBtn : toolButtons.get(name as DrawTool);
      const icon = from?.querySelector('svg')?.cloneNode(true);
      if (icon) el.append(icon);
    }
  }
  const setDrawTool = (tool: DrawTool): void => {
    state.drawTool = tool;
    for (const [id, b] of toolButtons) b.setAttribute('aria-pressed', String(id === tool));
  };
  const setFill = (fill: boolean): void => {
    state.fill = fill;
    fillBtn.setAttribute('aria-pressed', String(fill));
  };
  setDrawTool(state.drawTool);
  // Picking a material means drawing with it: "What's this?" gives way to the brush.
  palette.onPicked = () => {
    if (state.drawTool === 'look') setDrawTool('brush');
  };
  setFill(state.fill);
  setFixed(world.drawFixed);

  // --- discovery
  const modeSel = byId<HTMLSelectElement>('mode');
  const journalBtn = byId<HTMLButtonElement>('journal-button');
  const goals = loadGoals();
  const journal = new Journal(byId('journal'), byId('journal-list'), byId('journal-progress'), discovery, goals, byId('goal-list'), byId('goal-progress'), () => state.mode !== 'discovery', world);
  // The example scenes (listed in the Scene menu below): in Discovery mode they're hidden, as running
  // one would hand over dozens of discoveries for nothing.
  const exampleButtons: HTMLButtonElement[] = [];
  const examplesHeading = byId<HTMLElement>('examples-heading');
  const syncDiscovery = (): void => {
    syncJournalButton(journalBtn, state.mode !== 'discovery', discovery, goals);
    for (const b of exampleButtons) b.hidden = state.mode === 'discovery';
    examplesHeading.textContent = state.mode === 'discovery' ? 'Examples: in Sandbox mode' : 'Examples';
    modeSel.value = state.mode;
    palette.refresh();
    if (journal.open) journal.refresh();
  };
  const setMode = (mode: Mode): void => {
    state.mode = mode;
    saveMode(mode);
    // Only what happens from now on counts towards discoveries, not earlier sandbox play.
    if (mode === 'discovery') world.created.fill(0);
    syncDiscovery();
  };
  modeSel.addEventListener('change', () => {
    const mode = modeSel.value === 'sandbox' ? 'sandbox' : 'discovery';
    setMode(mode);
    toast(
      mode === 'sandbox'
        ? 'Sandbox: every material, and the example scenes in the Scene menu. Your discoveries are kept for Discovery mode'
        : 'Discovery: unlock materials by making them (what happens from now on counts)',
      6000,
      true,
    );
  });
  /**
   * A scene just opened (a shared link, a file, a save). In Discovery mode, one holding materials not
   * yet discovered would hand them out (whatever it makes would count, as the examples' would), so it
   * opens in Sandbox mode instead, discoveries kept, and says so. `what` is the message to start with;
   * `cut`: some of it didn't fit this grid.
   */
  const opened = (what: string, cut: boolean): string => {
    if (cut) what += '. It was made on a bigger screen, so the parts that don\'t fit are cut off';
    state.example = false;
    syncSettings();
    if (state.mode !== 'discovery') return what;
    const unknown = new Set<number>();
    for (let i = 0; i < world.size; i++) {
      const m = world.mat[i] as MaterialId;
      if (m !== M.Empty && !unknown.has(m) && !palette.isAvailable(m) && PALETTE.some((d) => d.id === m)) unknown.add(m);
    }
    if (unknown.size === 0) return what;
    setMode('sandbox');
    const n = unknown.size === 1 ? 'a material' : `${unknown.size} materials`;
    return `${what}. It uses ${n} you haven't discovered, so it's open in Sandbox mode (your discoveries are kept: the Mode menu switches back)`;
  };
  journalBtn.addEventListener('click', () => journal.setOpen(!journal.open));
  palette.onRest = () => {
    journal.setOpen(true);
    journal.showUndiscovered();
  };
  byId<HTMLButtonElement>('journal-close').addEventListener('click', () => journal.setOpen(false));
  byId<HTMLButtonElement>('journal-x').addEventListener('click', () => journal.setOpen(false));
  const journalEl = byId<HTMLElement>('journal');
  byId<HTMLElement>('journal').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) journal.setOpen(false);
  });
  byId<HTMLButtonElement>('journal-reset').addEventListener('click', () => {
    if (!confirm('Forget all your discoveries and goals and start again?')) return;
    resetProgress(discovery, goals);
    world.created.fill(0);
    syncDiscovery();
  });
  // Found, or forgotten, in another tab: keep up with it.
  window.addEventListener('storage', (e) => {
    const change = takeProgress(discovery, goals, e.key, e.newValue);
    if (!change) return;
    if (change === 'reset') world.created.fill(0);
    syncDiscovery();
  });
  syncDiscovery();

  const checkDiscoveries = (): void => {
    if (state.mode !== 'discovery') return;
    const fresh = discovery.update(world.created);
    if (fresh.length === 0) return;
    saveDiscovery(discovery);
    syncDiscovery();
    for (const id of fresh) palette.flash(id);
    const names = fresh.map((id) => PALETTE.find((d) => d.id === id)?.name ?? '?');
    const reward = fresh.includes(discovery.rewardMaterial) ? REWARD_WORDS : '';
    // What these bring within reach: anything now makeable that needed one of them.
    let lit = 0;
    for (const d of PALETTE) if (discovery.withinReach(d.id) && NEEDS[d.id]?.some((n) => fresh.includes(n))) lit++;
    const near = lit > 0 ? `, and ${lit} more within reach` : '';
    toastDiscoveries(names, `(${journal.summary()}${near})${reward}`);
    if (reward) sound.reward();
    else sound.discovery();
  };

  /** Goals were resting at the last check (see below). */
  let wasResting = state.example;
  const checkGoals = (): void => {
    journal.resting = state.example;
    // An example scene would meet goals for you (the volcano makes a thousand cells of salt), so they rest. When
    // they start again, what the example made doesn't count either: counts of things made start afresh.
    if (wasResting && !state.example) {
      world.created.fill(0);
      world.totals.blasts = 0;
      world.totals.strikes = 0;
    }
    wasResting = state.example;
    journal.tick();
    if (state.example) return;
    const fresh = goals.check(world);
    if (fresh.length === 0) return;
    saveGoals(goals);
    syncDiscovery();
    toast(`Goal met: ${fresh.map((g) => g.name).join(', ')}! (${journal.goalSummary()}: more in the journal)`);
    sound.discovery();
  };

  // --- toolbar
  const syncPlay = (): void => {
    // On a phone only the icon shows (the label is hidden there, to leave room for undo).
    playBtn.querySelector('.play-icon')!.textContent = state.paused ? '▶' : '❚❚';
    playBtn.querySelector('.play-label')!.textContent = state.paused ? ' Play' : ' Pause';
    playBtn.setAttribute('aria-label', state.paused ? 'Play' : 'Pause');
    playBtn.setAttribute('aria-pressed', String(state.paused));
    stepBtn.disabled = !state.paused;
  };
  const togglePause = (): void => {
    state.paused = !state.paused;
    syncPlay();
  };
  /** Undo or redo, which can turn the edges or Collapse back too. Returns false if there's nothing to. */
  const goBack = (way: 'undo' | 'redo'): boolean => {
    if (!history[way]()) return false;
    syncEdges();
    syncCollapse();
    return true;
  };
  // Phones: undo on the top row (Ctrl+Z is out of reach, and the Scene menu is three taps away).
  byId<HTMLButtonElement>('undo').addEventListener('click', () => {
    if (!goBack('undo')) toast('Nothing to undo', undefined, true);
  });
  const step = (): void => {
    if (state.paused) state.pendingSteps++;
  };
  const setBrush = (r: number): void => {
    state.brush = Math.max(MIN_BRUSH, Math.min(MAX_BRUSH, r));
    brush.value = String(state.brush);
    brushValue.textContent = String(state.brush);
  };
  // Heat view's legend: the colours it gives temperatures from deep cold to white heat, evenly
  // spaced (the scale itself isn't linear, so each label sits under its own colour).
  const legend = byId<HTMLDivElement>('heat-legend');
  const legendTemps = [-30, 0, 20, 100, 300, 600, 1200, 2000];
  legend.querySelector<HTMLDivElement>('.heat-bar')!.style.background = `linear-gradient(to right, ${legendTemps
    .map((t, k) => `${heatColour(t)} ${((k / (legendTemps.length - 1)) * 100).toFixed(1)}%`)
    .join(', ')})`;
  legend.querySelector<HTMLDivElement>('.heat-labels')!.append(
    ...legendTemps.map((t) => {
      const span = document.createElement('span');
      span.textContent = `${t < 0 ? '−' : ''}${Math.abs(t)}°`;
      return span;
    }),
  );
  const toggleHeat = (): void => {
    state.heatView = !state.heatView;
    heatBtn.setAttribute('aria-pressed', String(state.heatView));
    legend.hidden = !state.heatView;
  };

  playBtn.addEventListener('click', togglePause);
  stepBtn.addEventListener('click', step);
  clearBtn.addEventListener('click', () => {
    history.push();
    world.clear();
    state.example = false;
  });
  heatBtn.addEventListener('click', toggleHeat);
  // Phones: the downward chevron opens the extra controls, the upward one folds them away again.
  const setExpanded = (open: boolean): void => {
    toolbar.classList.toggle('expanded', open);
    moreBtn.setAttribute('aria-expanded', String(open));
    (open ? lessBtn : moreBtn).focus();
  };
  moreBtn.addEventListener('click', () => setExpanded(true));
  lessBtn.addEventListener('click', () => setExpanded(false));
  // Opened to pick a scene, or forgotten about, they fold away again once a scene is chosen or
  // drawing starts: open, they take a third of a phone's screen.
  const fold = (): void => {
    if (!toolbar.classList.contains('expanded')) return;
    toolbar.classList.remove('expanded');
    moreBtn.setAttribute('aria-expanded', 'false');
  };
  // On a phone the open controls are a sheet over the canvas: a tap on the canvas only folds them
  // away (a capturing listener, so it comes before the drawing's), rather than drawing under them.
  byId<HTMLCanvasElement>('canvas').addEventListener(
    'pointerdown',
    (e) => {
      if (!toolbar.classList.contains('expanded')) return;
      fold();
      if (getComputedStyle(moreBtn).display !== 'none') {
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    },
    { capture: true },
  );

  /** The slow speeds as fractions, as the help gives them (and shorter on a phone). */
  const SPEED_WORDS: Record<number, string> = { 0.25: '¼', 0.5: '½' };
  for (const s of SPEEDS) {
    const opt = document.createElement('option');
    opt.value = String(s);
    opt.textContent = `${SPEED_WORDS[s] ?? s}×`;
    opt.selected = s === state.speed;
    speedSel.append(opt);
  }
  speedSel.addEventListener('change', () => (state.speed = Number(speedSel.value)));

  for (const [label, value] of WINDS) {
    const opt = document.createElement('option');
    opt.value = String(value);
    opt.textContent = label;
    opt.selected = Number.isNaN(value) ? world.gusty : !world.gusty && value === world.wind;
    windSel.append(opt);
  }
  windSel.addEventListener('change', () => {
    const value = Number(windSel.value);
    world.gusty = Number.isNaN(value);
    world.wind = world.gusty ? 0 : value;
  });

  for (const [label, value] of SUNS) {
    const opt = document.createElement('option');
    opt.value = String(value);
    opt.textContent = label;
    opt.selected =
      value === Infinity ? world.yearLength > 0 : Number.isNaN(value) ? world.dayLength > 0 && world.yearLength === 0 : world.dayLength === 0 && value === world.sun;
    sunSel.append(opt);
  }
  sunSel.addEventListener('change', () => {
    const value = Number(sunSel.value);
    if (Number.isNaN(value) || value === Infinity) {
      // Start at sunrise (and, for seasons, in mid-spring, mild).
      world.dayLength = DAY_LENGTH;
      world.dayClock = 0;
      world.sun = 0;
      world.yearLength = value === Infinity ? YEAR_LENGTH : 0;
      world.yearClock = Math.round(YEAR_LENGTH / 8);
    } else {
      world.dayLength = 0;
      world.yearLength = 0;
      world.sun = value;
    }
    world.resetAmbient();
  });

  // Edges: walls (the default) or open, so things fall and flow out of the grid.
  const syncEdges = (): void => {
    edgesBtn.setAttribute('aria-pressed', String(world.openEdges));
    edgesBtn.title = world.openEdges
      ? 'Edges: open (things fall off the bottom and flow out of the sides). Click to make them walls again'
      : 'Edges: walls. Click to open them, so things fall off the bottom and flow out of the sides';
  };
  // Their icons only hint at what they mean, and a phone shows no tooltips: so say what changed.
  // (Opening them can drain a scene in seconds, and Collapse bring one down, so either can be undone.)
  edgesBtn.addEventListener('click', () => {
    if (!world.openEdges) history.push(true);
    world.openEdges = !world.openEdges;
    syncEdges();
    toast(world.openEdges ? 'Edges open: things fall off the bottom and flow out of the sides' : 'Edges are walls again', undefined, true);
  });
  syncEdges();

  // Structural collapse: off (the default) or on, so unsupported structure gives way.
  const syncCollapse = (): void => {
    collapseBtn.setAttribute('aria-pressed', String(world.collapse));
    collapseBtn.title = world.collapse
      ? 'Collapse: on (unsupported stone, brick, glass and pinned powders give way). Click to turn it off'
      : 'Collapse: off. Click to turn it on, so unsupported stone, brick and glass give way';
  };
  collapseBtn.addEventListener('click', () => {
    if (!world.collapse) history.push(true);
    world.collapse = !world.collapse;
    syncCollapse();
    toast(world.collapse ? 'Collapse on: unsupported stone, brick, glass and pinned powders give way' : 'Collapse off: nothing gives way', undefined, true);
  });
  syncCollapse();

  /** Show the world's Wind, Sun, Edges and Collapse in their controls (after a scene brings its own). */
  const syncSettings = (): void => {
    const nearest = (list: readonly (readonly [string, number])[], v: number): number =>
      list.filter(([, x]) => Number.isFinite(x)).reduce((best, [, x]) => (Math.abs(x - v) < Math.abs(best - v) ? x : best), 0);
    windSel.value = world.gusty ? 'NaN' : String(nearest(WINDS, world.wind));
    sunSel.value = world.yearLength > 0 ? 'Infinity' : world.dayLength > 0 ? 'NaN' : String(nearest(SUNS, world.sun));
    syncEdges();
    syncCollapse();
  };

  const volume = byId<HTMLInputElement>('volume');
  volume.value = String(Math.round(sound.volume * 100));
  volume.addEventListener('input', () => sound.setVolume(Number(volume.value) / 100));
  const syncSound = (): void => {
    soundBtn.setAttribute('aria-pressed', String(sound.enabled));
    volume.disabled = !sound.enabled;
  };
  soundBtn.addEventListener('click', () => {
    sound.setEnabled(!sound.enabled);
    syncSound();
  });
  syncSound();

  brush.min = String(MIN_BRUSH);
  brush.max = String(MAX_BRUSH);
  brush.addEventListener('input', () => setBrush(Number(brush.value)));
  setBrush(state.brush);
  syncPlay();

  // Don't leave buttons focused, or Space would "click" them as well as toggling pause.
  document.addEventListener('click', (e) => {
    const b = e.target instanceof HTMLElement ? e.target.closest('button') : null;
    if (b) b.blur();
  });

  // --- scene menu
  const setMenu = (open: boolean): void => {
    sceneMenu.hidden = !open;
    sceneBtn.setAttribute('aria-expanded', String(open));
    if (open) placeMenu();
  };
  // Keep the open menu on screen: start lined up with the button's left edge, then shift it left
  // if it would run off the right (the button sits anywhere along the toolbar, which wraps on
  // narrower windows and in Discovery mode), and cap its height to the room below. On phones the
  // styles make it as wide as the sheet, so there's nothing to shift.
  const placeMenu = (): void => {
    const margin = 8;
    sceneMenu.style.left = '';
    sceneMenu.style.maxHeight = '';
    const rect = sceneMenu.getBoundingClientRect();
    const overflow = rect.right - (window.innerWidth - margin);
    const shift = overflow > 0 ? Math.min(overflow, rect.left - margin) : 0;
    if (shift > 0) sceneMenu.style.left = `${-shift}px`;
    sceneMenu.style.maxHeight = `${Math.max(120, window.innerHeight - rect.top - margin)}px`;
    syncMenuFade();
  };
  // Too short to show it all (a phone on its side): fade the bottom while there's more below.
  const syncMenuFade = (): void => {
    sceneMenu.classList.toggle('more-below', sceneMenu.scrollTop + sceneMenu.clientHeight < sceneMenu.scrollHeight - 1);
  };
  sceneMenu.addEventListener('scroll', syncMenuFade, { passive: true });
  window.addEventListener('resize', () => {
    if (!sceneMenu.hidden) placeMenu();
  });
  sceneBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setMenu(sceneMenu.hidden !== false);
  });
  document.addEventListener('click', (e) => {
    if (!sceneMenu.hidden && !(e.target instanceof Node && sceneMenu.contains(e.target))) setMenu(false);
  });
  const run = async (action: () => Promise<string | void>): Promise<void> => {
    setMenu(false);
    fold();
    try {
      const message = await action();
      // Long messages (a scene opened in Sandbox mode, say why) stay long enough to read.
      if (message) toast(message, message.length > 60 ? 8000 : undefined, true);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Something went wrong', undefined, true);
    }
  };
  const actions: Record<string, () => Promise<string | void>> = {
    save: async () =>
      (await saveToBrowser(world)) ? 'Scene saved in this browser (replacing your earlier save)' : 'Scene saved in this browser',
    undo: async () => (goBack('undo') ? undefined : 'Nothing to undo'),
    redo: async () => (goBack('redo') ? undefined : 'Nothing to redo'),
    load: async () => {
      history.push();
      const scene = await loadFromBrowser(world);
      return scene ? opened('Scene loaded', scene.cut) : 'No saved scene yet';
    },
    download: async () => downloadScene(world),
    open: async () => sceneFile.click(),
    share: async () => {
      const url = await shareLink(world);
      try {
        await navigator.clipboard.writeText(url);
        return 'Link copied';
      } catch {
        return 'Link is in the address bar';
      }
    },
  };
  // Example scenes, listed under their heading at the bottom of the menu. Loading one can be undone.
  for (const example of [...EXAMPLES].reverse()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = example.name;
    b.hidden = state.mode === 'discovery';
    exampleButtons.push(b);
    b.addEventListener('click', () => {
      setMenu(false);
      fold();
      history.push();
      world.clear();
      example.build(world);
      state.example = true;
      caption(example.hint, 8000);
    });
    examplesHeading.after(b);
  }
  for (const item of sceneMenu.querySelectorAll<HTMLButtonElement>('button[data-action]')) {
    const action = actions[item.dataset.action ?? ''];
    if (action) item.addEventListener('click', () => void run(action));
  }
  sceneFile.addEventListener('change', () => {
    const file = sceneFile.files?.[0];
    sceneFile.value = '';
    if (file) void run(async () => {
      history.push();
      return opened('Scene loaded', (await loadFromFile(world, file)).cut);
    });
  });

  // --- help
  const helpOpen = (): boolean => !help.hidden;
  const setHelp = (open: boolean): void => {
    if (open) showDialog(help);
    else hideDialog(help);
    helpBtn.setAttribute('aria-expanded', String(open));
  };
  helpBtn.addEventListener('click', () => setHelp(!helpOpen()));
  helpClose.addEventListener('click', () => setHelp(false));
  byId<HTMLButtonElement>('help-x').addEventListener('click', () => setHelp(false));
  help.addEventListener('click', (e) => {
    if (e.target === help) setHelp(false);
  });

  // --- accessibility: high contrast, and a brush moved and used from the keyboard
  const contrastBtn = byId<HTMLButtonElement>('contrast');
  const setHighContrast = (on: boolean): void => {
    state.highContrast = on;
    saveHighContrast(on);
    document.body.classList.toggle('high-contrast', on);
    contrastBtn.setAttribute('aria-pressed', String(on));
    contrastBtn.textContent = on ? 'High contrast: on' : 'High contrast: off';
  };
  contrastBtn.addEventListener('click', () => setHighContrast(!state.highContrast));
  setHighContrast(loadHighContrast());

  const setKeyBrush = (on: boolean): void => {
    state.keyCursor = on ? (state.keyCursor ?? { x: world.width >> 1, y: world.height >> 1 }) : null;
    toast(on ? 'Keyboard brush: arrows move it (Shift: five cells), Enter draws, Delete erases, Shift+K to stop' : 'Keyboard brush off', undefined, true);
  };
  /** Draw (or erase) with the brush at the keyboard brush's cell; a new change unless the key is held. */
  const keyPaint = (erase: boolean, repeat: boolean): void => {
    const c = state.keyCursor;
    if (!c) return;
    if (!repeat) history.push();
    world.paint(c.x, c.y, state.brush, erase ? M.Empty : state.tool);
  };

  // --- keyboard
  const keyToTool = new Map<string, MaterialId>(PALETTE.filter((d) => d.key).map((d) => [d.key, d.id]));
  keyToTool.set(ERASER_KEY, M.Empty);

  const shiftKeys: Record<string, DrawTool> = { b: 'brush', l: 'line', r: 'box', o: 'circle', x: 'replace', i: 'look' };
  /** What a drawing tool picked by its key says (its button shows it too, but not to a screen reader). */
  const toolWords: Record<DrawTool, string> = {
    brush: 'Brush: draw freehand',
    line: 'Line: drag it out and let go',
    box: 'Box: drag it out and let go',
    circle: 'Circle: drag it out and let go',
    replace: 'Replace: swaps the material you start on for the selected one',
    look: "What's this? Touch or point at something to name it",
  };
  /**
   * A toggle changed from the keyboard says what it did: its button shows it, but small icons are
   * easy to miss, and the message line is read out by screen readers.
   */
  const say = (message: string): void => toast(message, 1600, true);

  window.addEventListener('keydown', (e) => {
    // Undo and redo: Ctrl+Z, and Ctrl+Y or Ctrl+Shift+Z (Cmd on a Mac).
    const typing = e.target instanceof HTMLInputElement && (e.target.type === 'text' || e.target.type === 'search');
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !typing) {
      const k = e.key.toLowerCase();
      if (k === 'z' || k === 'y') {
        e.preventDefault();
        goBack(k === 'y' || e.shiftKey ? 'redo' : 'undo');
      }
      return;
    }
    if (e.altKey) return;
    // With help or the journal open, keys work the panel: Tab stays inside it, Escape (or the key
    // that opened it) closes it, and the shortcuts for drawing wait until it's closed.
    const dialog = helpOpen() ? help : journal.open ? journalEl : null;
    if (dialog) {
      const k = e.key.toLowerCase();
      if (k === 'tab') trapTab(dialog, e);
      else if (k === 'escape' || (dialog === help && (k === '?' || k === 'h')) || (dialog === journalEl && k === 'j')) {
        e.preventDefault();
        if (dialog === help) setHelp(false);
        else journal.setOpen(false);
      }
      return;
    }
    // Typing in the find box: every key is for the box (it handles Enter and Escape itself).
    if (typing) return;
    if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) {
      if (e.key !== ' ' && e.key !== 'Escape') return;
    }
    const key = e.key.toLowerCase();
    const tool = keyToTool.get(key);
    const kc = state.keyCursor;
    if (key === 'escape' && input.cancelShape()) {
      say('Shape dropped');
    } else if (kc && key.startsWith('arrow')) {
      // The keyboard brush: arrows move it (Shift: five cells at a time).
      const d = e.shiftKey ? 5 : 1;
      kc.x = Math.max(0, Math.min(world.width - 1, kc.x + (key === 'arrowleft' ? -d : key === 'arrowright' ? d : 0)));
      kc.y = Math.max(0, Math.min(world.height - 1, kc.y + (key === 'arrowup' ? -d : key === 'arrowdown' ? d : 0)));
    } else if (kc && key === 'enter') {
      keyPaint(false, e.repeat);
    } else if (kc && (key === 'delete' || key === 'backspace')) {
      keyPaint(true, e.repeat);
    } else if (e.shiftKey && key === 'k') {
      setKeyBrush(state.keyCursor === null);
    } else if (e.shiftKey && key === 'c') {
      setHighContrast(!state.highContrast);
      say(state.highContrast ? 'High contrast on' : 'High contrast off');
    } else if (key === '=' || key === '+') {
      view.zoomIn();
    } else if (key === '_') {
      view.zoomOut();
    } else if (view.zoom > 1 && key.startsWith('arrow')) {
      const d = 40;
      view.panBy(key === 'arrowleft' ? d : key === 'arrowright' ? -d : 0, key === 'arrowup' ? d : key === 'arrowdown' ? -d : 0);
    } else if (e.shiftKey && shiftKeys[key]) {
      setDrawTool(shiftKeys[key]);
      say(toolWords[shiftKeys[key]]);
    } else if (e.shiftKey && key === 'f') {
      setFill(!state.fill);
      say(state.fill ? 'Filled boxes and circles' : 'Outlined boxes and circles');
    } else if (e.shiftKey && key === 'p') {
      setFixed(!world.drawFixed);
      say(world.drawFixed ? 'Fixed on: powders you draw stay where you put them' : 'Fixed off: powders you draw fall');
    } else if (tool !== undefined) {
      selectTool(tool);
    } else if (key === ' ') {
      togglePause();
      say(state.paused ? 'Paused (. steps one frame)' : 'Playing');
    } else if (key === '.') {
      step();
    } else if (key === '[') {
      setBrush(state.brush - 1);
    } else if (key === ']') {
      setBrush(state.brush + 1);
    } else if (key === 't') {
      toggleHeat();
      say(state.heatView ? 'Heat view on: colours show temperature' : 'Heat view off');
    } else if (key === 'j') {
      journal.setOpen(!journal.open);
    } else if (key === '/') {
      // The palette's find box.
      palette.find.focus();
      palette.find.select();
    } else if (key === '?' || key === 'h') {
      setHelp(!helpOpen());
    } else if (key === 'escape') {
      setHelp(false);
      setMenu(false);
      journal.setOpen(false);
    } else {
      return;
    }
    e.preventDefault();
  });

  /** Show the state's paused and speed in their controls (after a scene comes back as it was left). */
  const syncRun = (): void => {
    syncPlay();
    speedSel.value = String(state.speed);
  };

  return { checkDiscoveries, checkGoals, opened, syncSettings, syncRun };
}
