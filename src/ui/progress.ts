/** Saves the game mode and Discovery progress in localStorage (silently skipped if unavailable). */
import { Discovery, Goals, M, PALETTE, STARTERS, type MaterialId } from '../sim';
import { MAX_BRUSH, MIN_BRUSH, SPEEDS, type DrawTool } from './state';

export type Mode = 'discovery' | 'sandbox';

const MODE_KEY = 'falling-sand.mode';
const SORT_KEY = 'falling-sand.sort';
const PROGRESS_KEY = 'falling-sand.discovered';
const GOALS_KEY = 'falling-sand.goals';
const CONTRAST_KEY = 'falling-sand.contrast';
const WELCOMED_KEY = 'falling-sand.welcomed';
const TOOLS_KEY = 'falling-sand.tools';
const RUN_KEY = 'falling-sand.run';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked (private browsing, etc.): progress just won't persist.
  }
}

/**
 * Whether this is someone's first visit (no welcome shown yet, and no progress or mode saved from
 * before the welcome existed). Marks the welcome as shown.
 */
export function firstVisit(): boolean {
  const first = read(WELCOMED_KEY) === null && read(PROGRESS_KEY) === null && read(MODE_KEY) === null;
  write(WELCOMED_KEY, '1');
  return first;
}

/** Discovery is the default for new players. */
export function loadMode(): Mode {
  return read(MODE_KEY) === 'sandbox' ? 'sandbox' : 'discovery';
}

export function saveMode(mode: Mode): void {
  write(MODE_KEY, mode);
}

/** A saved list: the numbers or strings in some stored JSON (none, if it's damaged or missing). */
function listOf<T extends 'number' | 'string'>(text: string | null, type: T): (T extends 'number' ? number : string)[] {
  try {
    const saved: unknown = JSON.parse(text ?? '[]');
    return Array.isArray(saved) ? saved.filter((v) => typeof v === type) : [];
  } catch {
    return [];
  }
}

export function loadDiscovery(): Discovery {
  return new Discovery(listOf(read(PROGRESS_KEY), 'number'));
}

/** Save the discoveries, adding any another tab has saved since (or the last tab to write would lose them). */
export function saveDiscovery(discovery: Discovery): void {
  discovery.merge(listOf(read(PROGRESS_KEY), 'number'));
  write(PROGRESS_KEY, JSON.stringify(discovery.toJSON()));
}

/** Forget every discovery and goal, here and in storage (other tabs hear of it: see takeProgress). */
export function resetProgress(discovery: Discovery, goals: Goals): void {
  discovery.reset();
  goals.reset();
  write(PROGRESS_KEY, JSON.stringify(discovery.toJSON()));
  write(GOALS_KEY, JSON.stringify(goals.toJSON()));
}

/**
 * Another tab has saved something (a `storage` event): take in the discoveries or goals it saved, or,
 * if it reset them, forget them here too. Returns what happened, or null if it wasn't progress.
 */
export function takeProgress(discovery: Discovery, goals: Goals, key: string | null, value: string | null): 'merged' | 'reset' | null {
  if (value === null) return null;
  if (key === PROGRESS_KEY) {
    const ids = listOf(value, 'number');
    // Saving only ever adds, so a list with nothing but the starters is a reset.
    const reset = ids.every((id) => STARTERS.includes(id as MaterialId));
    if (reset) discovery.reset();
    else discovery.merge(ids);
    return reset ? 'reset' : 'merged';
  }
  if (key === GOALS_KEY) {
    const ids = listOf(value, 'string');
    if (ids.length === 0) goals.reset();
    else goals.merge(ids);
    return ids.length === 0 ? 'reset' : 'merged';
  }
  return null;
}

/** Whether the palette is sorted A-Z (otherwise it's in its usual order, grouped by kind). */
export function loadSortAZ(): boolean {
  return read(SORT_KEY) === 'az';
}

export function saveSortAZ(az: boolean): void {
  write(SORT_KEY, az ? 'az' : 'default');
}

/** Goals met on earlier visits. */
export function loadGoals(): Goals {
  return new Goals(listOf(read(GOALS_KEY), 'string'));
}

/** Save the goals met, adding any another tab has saved since. */
export function saveGoals(goals: Goals): void {
  goals.merge(listOf(read(GOALS_KEY), 'string'));
  write(GOALS_KEY, JSON.stringify(goals.toJSON()));
}

/** High contrast, if it was turned on on an earlier visit. */
export function loadHighContrast(): boolean {
  return read(CONTRAST_KEY) === 'high';
}

export function saveHighContrast(on: boolean): void {
  write(CONTRAST_KEY, on ? 'high' : 'normal');
}

/** The drawing choices kept between visits: the material, how it's drawn, filled shapes, brush size. */
export interface ToolChoice {
  tool: MaterialId;
  drawTool: DrawTool;
  fill: boolean;
  brush: number;
}

const DRAW_TOOLS: readonly DrawTool[] = ['brush', 'line', 'box', 'circle', 'replace'];

/** The drawing choices from last time, each checked (anything odd is left out, so it takes its default). */
export function loadTools(): Partial<ToolChoice> {
  const out: Partial<ToolChoice> = {};
  try {
    const saved = JSON.parse(read(TOOLS_KEY) ?? '{}') as Record<string, unknown>;
    if (typeof saved.tool === 'number' && (saved.tool === M.Empty || PALETTE.some((d) => d.id === saved.tool))) out.tool = saved.tool as MaterialId;
    if (typeof saved.drawTool === 'string' && DRAW_TOOLS.includes(saved.drawTool as DrawTool)) out.drawTool = saved.drawTool as DrawTool;
    if (typeof saved.fill === 'boolean') out.fill = saved.fill;
    if (typeof saved.brush === 'number' && Number.isInteger(saved.brush) && saved.brush >= MIN_BRUSH && saved.brush <= MAX_BRUSH) out.brush = saved.brush;
  } catch {
    // Not JSON: start with the defaults.
  }
  return out;
}

export function saveTools(choice: ToolChoice): void {
  write(TOOLS_KEY, JSON.stringify({ tool: choice.tool, drawTool: choice.drawTool, fill: choice.fill, brush: choice.brush }));
}

/** Whether the scene was paused, and its speed: kept with the autosave, so it comes back as it was left. */
export interface RunState {
  paused: boolean;
  speed: number;
}

export function loadRun(): RunState {
  const out: RunState = { paused: false, speed: 1 };
  try {
    const saved = JSON.parse(read(RUN_KEY) ?? '{}') as Record<string, unknown>;
    out.paused = saved.paused === true;
    if (SPEEDS.some((s) => s === saved.speed)) out.speed = saved.speed as number;
  } catch {
    // Not JSON: running, at normal speed.
  }
  return out;
}

export function saveRun(run: RunState): void {
  write(RUN_KEY, JSON.stringify({ paused: run.paused, speed: run.speed }));
}
