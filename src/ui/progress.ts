/** Saves the game mode and Discovery progress in localStorage (silently skipped if unavailable). */
import { Discovery, Goals, M, PALETTE, type MaterialId } from '../sim';
import { MAX_BRUSH, MIN_BRUSH, type DrawTool } from './state';

export type Mode = 'discovery' | 'sandbox';

const MODE_KEY = 'falling-sand.mode';
const SORT_KEY = 'falling-sand.sort';
const PROGRESS_KEY = 'falling-sand.discovered';
const GOALS_KEY = 'falling-sand.goals';
const CONTRAST_KEY = 'falling-sand.contrast';
const WELCOMED_KEY = 'falling-sand.welcomed';
const TOOLS_KEY = 'falling-sand.tools';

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

export function loadDiscovery(): Discovery {
  try {
    const saved: unknown = JSON.parse(read(PROGRESS_KEY) ?? '[]');
    return new Discovery(Array.isArray(saved) ? saved.filter((v): v is number => typeof v === 'number') : []);
  } catch {
    return new Discovery();
  }
}

export function saveDiscovery(discovery: Discovery): void {
  write(PROGRESS_KEY, JSON.stringify(discovery.toJSON()));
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
  try {
    const saved: unknown = JSON.parse(read(GOALS_KEY) ?? '[]');
    return new Goals(Array.isArray(saved) ? saved.filter((v): v is string => typeof v === 'string') : []);
  } catch {
    return new Goals();
  }
}

export function saveGoals(goals: Goals): void {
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
