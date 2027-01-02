/**
 * The material palette. Built from the material table, so new materials appear automatically.
 * Tabs filter it by category (the eraser is always shown). In Discovery mode, materials not yet
 * discovered show as locked "?" slots that give a hint, after the materials found and the eraser
 * (those within reach first: everything they're made from is unlocked, and their "?" is lit). The
 * A-Z button sorts it by name (locked slots stay in their usual order, so the sorting gives nothing
 * away).
 *
 * For the keyboard, the materials are one Tab stop (the selected one), and the arrow keys move
 * between them, Home and End to the first and last; Enter picks one. The tabs work the same way.
 * Otherwise, in Discovery mode, the hundred and more locked slots would each be a Tab stop.
 *
 * The find box (`/` to reach it) narrows the palette to the materials whose names match what's typed,
 * across every tab; Enter picks the first match and Escape clears it. It only finds what you have:
 * locked slots are hidden while it's in use, so it gives no names away.
 */
import { CATEGORIES, M, MATERIALS, PALETTE, type Category, type Discovery, type MaterialId } from '../sim';
import { swatchColour } from '../render/renderer';
import type { GameState } from './state';
import { loadSortAZ, saveSortAZ } from './progress';
import { findMaterials } from './words';

export const ERASER_KEY = 'e';
const ERASER_SWATCH = 'repeating-conic-gradient(#444 0 25%, #222 0 50%) 0 0 / 8px 8px';

export class Palette {
  private readonly buttons = new Map<MaterialId, HTMLButtonElement>();
  private readonly tabs = new Map<Category | 'all', HTMLButtonElement>();
  private readonly tabRow: HTMLElement;
  private readonly tools: HTMLElement;
  private readonly sortBtn: HTMLButtonElement;
  private sortAZ = loadSortAZ();
  /** The tab showing, and what the find box holds (lower case, trimmed; '' when not in use). */
  private tab: Category | 'all' = 'all';
  private filter = '';
  /** The find box. */
  readonly find: HTMLInputElement;
  /** Says so when the find box finds nothing (the palette would just be blank). */
  private readonly none: HTMLParagraphElement;
  /** "+170 to discover": stands for the tab's locked slots that aren't within reach yet. */
  private readonly rest: HTMLButtonElement;
  /** Called when that's pressed (the controls open the journal, which has a hint for each). */
  onRest: (() => void) | null = null;

  constructor(
    el: HTMLElement,
    private readonly state: GameState,
    private readonly discovery: Discovery,
    private readonly toast: (message: string) => void,
  ) {
    const tabRow = document.createElement('div');
    tabRow.className = 'palette-tabs';
    tabRow.setAttribute('role', 'tablist');
    this.tools = document.createElement('div');
    this.tools.className = 'palette-tools';
    // The tab row shares its line with the drawing tools (brush, line, box...), filled in by the controls.
    const head = document.createElement('div');
    head.className = 'palette-head';
    const drawTools = document.createElement('div');
    drawTools.id = 'draw-tools';
    drawTools.className = 'draw-tools';
    drawTools.setAttribute('role', 'toolbar');
    drawTools.setAttribute('aria-label', 'Drawing tools');
    this.sortBtn = document.createElement('button');
    this.sortBtn.type = 'button';
    this.sortBtn.className = 'sort-toggle';
    this.sortBtn.textContent = 'A–Z';
    this.sortBtn.title = 'Sort materials by name (press again for the usual order)';
    this.sortBtn.setAttribute('aria-label', 'Sort materials A to Z');
    this.sortBtn.addEventListener('click', () => {
      this.sortAZ = !this.sortAZ;
      saveSortAZ(this.sortAZ);
      this.arrange();
    });
    this.find = document.createElement('input');
    this.find.type = 'search';
    this.find.className = 'palette-find';
    this.find.placeholder = 'Find…';
    this.find.setAttribute('aria-label', 'Find a material (/)');
    this.find.title = 'Find a material by name, or by what it is: bird, metal, soil (/). Enter picks the first match, Escape clears it';
    this.find.autocomplete = 'off';
    this.find.spellcheck = false;
    this.find.addEventListener('input', () => {
      this.filter = this.find.value.trim().toLowerCase();
      this.applyVisibility();
      this.tools.scrollTop = 0;
      this.tools.scrollLeft = 0;
    });
    this.find.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const first = this.shown()[0];
        if (first) first.click();
        this.clearFind();
        this.find.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.clearFind();
        this.find.blur();
      } else if (e.key === 'ArrowDown') {
        // Down into the matches, to pick one with the arrow keys.
        e.preventDefault();
        this.shown()[0]?.focus();
      }
    });
    head.append(tabRow, this.find, this.sortBtn, drawTools);
    el.append(head, this.tools);
    this.none = document.createElement('p');
    this.none.className = 'palette-none';
    this.none.setAttribute('role', 'status');
    this.tools.append(this.none);
    this.rest = document.createElement('button');
    this.rest.type = 'button';
    this.rest.className = 'tool more-locked';
    this.rest.title = 'Not within reach yet: the journal has a hint for each';
    this.rest.addEventListener('click', () => this.onRest?.());
    this.tools.addEventListener('keydown', (e) => this.rove(e, [...this.buttons.values(), this.rest], true));
    tabRow.addEventListener('keydown', (e) => this.rove(e, [...this.tabs.values()], false));
    for (const [id, label] of [['all', 'All'], ...CATEGORIES] as const) {
      const t = document.createElement('button');
      t.type = 'button';
      t.className = 'tab';
      t.setAttribute('role', 'tab');
      t.textContent = label;
      t.addEventListener('click', () => this.showTab(id));
      tabRow.append(t);
      this.tabs.set(id, t);
    }
    // Fade the tab row at an edge with more tabs past it, so it's plain that it scrolls.
    this.tabRow = tabRow;
    tabRow.addEventListener('scroll', () => this.syncTabFade(), { passive: true });
    window.addEventListener('resize', () => this.syncTabFade());
    for (const def of PALETTE) this.add(def.id);
    this.add(M.Empty);
    this.showTab('all');
    requestAnimationFrame(() => this.syncTabFade());
    this.refresh();
    // The material kept from last time may be out of sight.
    this.select(state.tool);
  }

  /** Show one category (or all). The eraser is always visible. Choosing a tab clears the find box. */
  showTab(tab: Category | 'all'): void {
    this.tab = tab;
    for (const [id, t] of this.tabs) {
      t.setAttribute('aria-selected', String(id === tab));
      t.tabIndex = id === tab ? 0 : -1;
      // A tab chosen by its key (or the arrows) scrolls into sight.
      if (id === tab && this.tabRow.scrollWidth > this.tabRow.clientWidth) {
        const l = t.offsetLeft - this.tabRow.offsetLeft;
        if (l < this.tabRow.scrollLeft || l + t.offsetWidth > this.tabRow.scrollLeft + this.tabRow.clientWidth) {
          this.tabRow.scrollLeft = l - (this.tabRow.clientWidth - t.offsetWidth) / 2;
        }
      }
    }
    if (this.filter) this.clearFind();
    else this.applyVisibility();
  }

  private syncTabFade(): void {
    const row = this.tabRow;
    row.classList.toggle('more-left', row.scrollLeft > 1);
    row.classList.toggle('more-right', row.scrollLeft + row.clientWidth < row.scrollWidth - 1);
  }

  /** Empty the find box, showing the tab again. */
  clearFind(): void {
    this.find.value = '';
    this.filter = '';
    this.applyVisibility();
  }

  /**
   * Which buttons show: those on the current tab (and the eraser), or, while the find box is in use,
   * the materials you have that answer what's typed (see findMaterials), from every tab. Locked slots show only
   * once they're within reach; one button counts the others, or a new player's few materials would
   * be lost among a hundred and more "???".
   */
  private applyVisibility(): void {
    let far = 0;
    const found = this.filter ? findMaterials(this.filter, [...this.buttons.keys()].filter((id) => this.isAvailable(id))) : null;
    this.none.textContent = found?.size === 0 ? `Nothing ${this.state.mode === 'discovery' ? "you've found" : 'here'} by that name` : '';
    this.none.hidden = this.none.textContent === '';
    for (const [id, b] of this.buttons) {
      if (found) {
        b.hidden = !found.has(id);
      } else {
        const here = this.tab === 'all' || id === M.Empty || MATERIALS[id].category === this.tab;
        const isFar = here && !this.isAvailable(id) && !this.discovery.withinReach(id);
        if (isFar) far++;
        b.hidden = !here || isFar;
      }
    }
    this.rest.hidden = far === 0;
    this.rest.textContent = `+${far} to discover`;
    this.syncTabStop();
  }

  /** The buttons showing, in the order they're shown. */
  private shown(): HTMLButtonElement[] {
    return [...this.tools.children].filter((b): b is HTMLButtonElement => b instanceof HTMLButtonElement && !b.hidden);
  }

  /** The materials' one Tab stop: the selected material, or the first shown if it's on another tab. */
  private syncTabStop(): void {
    const selected = this.buttons.get(this.state.tool);
    const stop = selected && !selected.hidden ? selected : [...this.tools.children].find((b) => !(b as HTMLElement).hidden);
    for (const b of [...this.buttons.values(), this.rest]) b.tabIndex = b === stop ? 0 : -1;
  }

  /**
   * Arrow keys within a group of buttons: Left and Right step through them in order, and in a grid
   * (`grid`), Up and Down go to the nearest button in the row above or below. Home and End jump to
   * either end. The focused button becomes the group's Tab stop.
   */
  private rove(e: KeyboardEvent, group: HTMLButtonElement[], grid: boolean): void {
    if (e.altKey || e.ctrlKey || e.metaKey || !(e.target instanceof HTMLButtonElement)) return;
    // In the order they're shown (sorting moves the buttons around).
    const shown = group.filter((b) => !b.hidden).sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    const at = shown.indexOf(e.target);
    if (at < 0) return;
    let to: number;
    if (e.key === 'ArrowRight' || (!grid && e.key === 'ArrowDown')) to = Math.min(shown.length - 1, at + 1);
    else if (e.key === 'ArrowLeft' || (!grid && e.key === 'ArrowUp')) to = Math.max(0, at - 1);
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = shown.length - 1;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') to = this.nearestInRow(shown, at, e.key === 'ArrowDown');
    else return;
    e.preventDefault();
    e.stopPropagation();
    for (const b of group) b.tabIndex = -1;
    shown[to].tabIndex = 0;
    shown[to].focus();
    shown[to].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /** The button in the next row down (or up) whose centre is nearest this one's, or this one if there's no such row. */
  private nearestInRow(shown: HTMLButtonElement[], at: number, down: boolean): number {
    const here = shown[at].getBoundingClientRect();
    const cx = here.left + here.width / 2;
    let rowTop = NaN;
    let best = at;
    let bestDx = Infinity;
    for (let k = 0; k < shown.length; k++) {
      const r = shown[k].getBoundingClientRect();
      const beyond = down ? r.top > here.top + here.height / 2 : r.top < here.top - here.height / 2;
      if (!beyond) continue;
      // Only the nearest row beyond this one.
      if (Number.isNaN(rowTop) || (down ? r.top < rowTop - 2 : r.top > rowTop + 2)) {
        rowTop = r.top;
        bestDx = Infinity;
      } else if (Math.abs(r.top - rowTop) > 2) continue;
      const dx = Math.abs(r.left + r.width / 2 - cx);
      if (dx < bestDx) {
        bestDx = dx;
        best = k;
      }
    }
    return best;
  }

  isAvailable(id: MaterialId): boolean {
    return id === M.Empty || this.state.mode === 'sandbox' || this.discovery.isUnlocked(id);
  }

  /** Called after a material is picked (the controls put "What's this?" down, to draw with it). */
  onPicked: (() => void) | null = null;

  /** Select a material. If it's locked, show its hint instead and return false. */
  select(id: MaterialId): boolean {
    if (!this.isAvailable(id)) {
      this.toast(this.lockedText(id));
      return false;
    }
    this.state.tool = id;
    // Picked by keyboard from another tab: show its tab (unless it's showing among matches found).
    if (this.buttons.get(id)?.hidden && !this.filter) this.showTab(MATERIALS[id].category);
    this.mark(id);
    this.buttons.get(id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.onPicked?.();
    return true;
  }

  /** Show a material's button as the one selected. */
  private mark(id: MaterialId): void {
    for (const [tid, b] of this.buttons) b.setAttribute('aria-pressed', String(tid === id));
    this.syncTabStop();
  }

  /** A locked slot's hint, saying so when what it's made from is all unlocked already. */
  private lockedText(id: MaterialId): string {
    const near = this.discovery.withinReach(id) ? ' (within reach: you have what it takes)' : '';
    return `Not discovered yet${near}. Hint: ${this.discovery.describe(id)}`;
  }

  /** Redraw locked/unlocked states (after a discovery or a mode change). */
  refresh(): void {
    for (const [id, b] of this.buttons) {
      const available = this.isAvailable(id);
      const def = PALETTE.find((d) => d.id === id);
      const name = id === M.Empty ? 'Eraser' : (def?.name ?? '');
      const key = id === M.Empty ? ERASER_KEY : (def?.key ?? '');
      const swatch = b.querySelector('.swatch') as HTMLElement;
      b.classList.toggle('locked', !available);
      b.classList.toggle('near', !available && this.discovery.withinReach(id));
      (b.querySelector('.name') as HTMLElement).textContent = available ? name : '???';
      swatch.style.background = available ? (id === M.Empty ? ERASER_SWATCH : swatchColour(id)) : '';
      swatch.textContent = available ? '' : '?';
      (b.querySelector('kbd') as HTMLElement).textContent = available ? key.toUpperCase() : '';
      b.title = available
        ? `${id === M.Empty ? 'Clears cells.' : (def?.description ?? '')}${key ? ` (${key.toUpperCase()})` : ''}`
        : this.lockedText(id);
    }
    this.keepPlace(() => {
      this.arrange();
      this.applyVisibility();
    });
    if (!this.isAvailable(this.state.tool)) this.select(M.Sand);
    else this.mark(this.state.tool);
  }

  /**
   * Rearrange the buttons without the palette seeming to move: the selected material stays where it
   * is on screen (or, if it's out of sight, the first button showing does), so a discovery never
   * slides what you're using away.
   */
  private keepPlace(rearrange: () => void): void {
    const { tools } = this;
    const view = tools.getBoundingClientRect();
    const showing = (b: HTMLElement | undefined): b is HTMLElement => {
      if (!b || b.hidden) return false;
      const r = b.getBoundingClientRect();
      return r.width > 0 && r.left >= view.left - 1 && r.right <= view.right + 1 && r.top >= view.top - 1 && r.bottom <= view.bottom + 1;
    };
    const selected = this.buttons.get(this.state.tool);
    const anchor = showing(selected) ? selected : this.shown().find(showing);
    const before = anchor?.getBoundingClientRect();
    rearrange();
    if (!anchor || !before || anchor.hidden) return;
    const after = anchor.getBoundingClientRect();
    tools.scrollLeft += after.left - before.left;
    tools.scrollTop += after.top - before.top;
  }

  /**
   * Put the buttons in order: the usual order (grouped by kind), or A-Z by name. Either way, what
   * you have comes first, then the eraser, then any locked slots in their usual order, those within
   * reach first (so the few materials found early on aren't scattered among a hundred and more "?"
   * slots, and the first hints a new player reads are ones they can act on).
   */
  private arrange(): void {
    this.sortBtn.setAttribute('aria-pressed', String(this.sortAZ));
    const ids = PALETTE.map((d) => d.id);
    const open = ids.filter((id) => this.isAvailable(id));
    if (this.sortAZ) open.sort((a, b) => MATERIALS[a].name.localeCompare(MATERIALS[b].name));
    const locked = ids.filter((id) => !this.isAvailable(id));
    const near = locked.filter((id) => this.discovery.withinReach(id));
    for (const id of [...open, M.Empty, ...near, ...locked.filter((id) => !near.includes(id))]) {
      const b = this.buttons.get(id);
      if (b) this.tools.append(b);
    }
    this.tools.append(this.rest);
  }

  /** Briefly highlight a newly discovered material, where it is (the message names it, in or out of sight). */
  flash(id: MaterialId): void {
    const b = this.buttons.get(id);
    if (!b) return;
    b.classList.remove('new');
    void b.offsetWidth; // restart the animation
    b.classList.add('new');
  }

  private add(id: MaterialId): void {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tool';
    b.innerHTML = `<span class="swatch"></span><span class="name"></span><kbd></kbd>`;
    b.addEventListener('click', () => this.select(id));
    this.tools.append(b);
    this.buttons.set(id, b);
  }
}
