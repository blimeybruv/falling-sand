/**
 * The journal: the goals, met or still to aim for, then every material, how it was made, or a hint
 * if it's still locked (in Sandbox mode everything is known).
 */
import { hideDialog, showDialog } from './dialog';
import { GOALS, PALETTE, type Discovery, type Goals, type MaterialId, type World } from '../sim';
import { swatchColour } from '../render/renderer';

/**
 * The toolbar's journal button: in Discovery mode it counts the materials found. In Sandbox mode it
 * counts goals met, and shows only on a phone (the `goals` class; a laptop's toolbar has no room for
 * it, and J opens the journal there), as a phone has no J key to reach the goals with.
 */
export function syncJournalButton(btn: HTMLElement, sandbox: boolean, discovery: Discovery, goals: Goals): void {
  btn.hidden = false;
  btn.classList.toggle('goals', sandbox);
  btn.innerHTML = sandbox
    ? `<span class="label">Goals </span>${goals.met.size} / ${goals.total}`
    : `<span class="label">Journal </span>${discovery.unlocked.size} / ${discovery.total}`;
}

export class Journal {
  constructor(
    private readonly dialog: HTMLElement,
    private readonly list: HTMLElement,
    private readonly progress: HTMLElement,
    private readonly discovery: Discovery,
    private readonly goals: Goals,
    private readonly goalList: HTMLElement,
    private readonly goalProgress: HTMLElement,
    /** Whether every material is known (Sandbox mode). */
    private readonly allKnown: () => boolean,
    /** The world the goals are checked against, for how near each is. */
    private readonly world: World,
  ) {}

  /** Goals are resting, as the grid holds an example scene (see GameState.example). */
  resting = false;

  /** While it's open, bring the goals' progress up to date (called about once a second). */
  tick(): void {
    if (this.open) this.refreshGoals();
  }

  get open(): boolean {
    return !this.dialog.hidden;
  }

  setOpen(open: boolean): void {
    if (open) {
      this.refresh();
      showDialog(this.dialog);
    } else {
      hideDialog(this.dialog);
    }
  }

  /** Scroll to the first material still to discover, past the goals and what's been found. */
  showUndiscovered(): void {
    this.list.querySelector('.unknown')?.scrollIntoView({ block: 'center' });
  }

  /** "7 / 20" */
  summary(): string {
    return `${this.discovery.unlocked.size} / ${this.discovery.total}`;
  }

  /** "3 / 14" */
  goalSummary(): string {
    return `${this.goals.met.size} / ${this.goals.total}`;
  }

  refresh(): void {
    this.refreshGoals();
    this.refreshMaterials();
  }

  private refreshGoals(): void {
    this.goalProgress.textContent = this.resting
      ? `${this.goalSummary()} goals met. They rest while an example scene is on the grid (it would meet them for you): Clear starts your own`
      : `${this.goalSummary()} goals met`;
    this.goalList.replaceChildren();
    for (const g of GOALS) {
      const met = this.goals.met.has(g.id);
      const li = document.createElement('li');
      li.className = met ? 'known' : 'unknown';
      const mark = document.createElement('span');
      mark.className = 'swatch goal-mark';
      mark.textContent = met ? '✓' : '';
      const name = document.createElement('strong');
      name.textContent = g.name;
      const text = document.createElement('span');
      text.textContent = g.hint;
      // How near an unmet goal is, where it has a count ("37 / 100"). None while goals rest: the example's counts wouldn't carry over.
      const near = !met && !this.resting && g.progress ? g.progress(this.world) : '';
      if (near) {
        const p = document.createElement('span');
        p.className = 'goal-progress';
        // A count and the word after it stay on one line ("0 / 5 trees"); the rest may wrap.
        p.textContent = ` ${near.replace(/(\S+) \/ (\S+)( \S+)?/g, (_, a: string, b: string, unit = '') => `${a}\u00a0/\u00a0${b}${unit.replace(' ', '\u00a0')}`)}`;
        text.append(p);
      }
      li.append(mark, name, text);
      this.goalList.append(li);
    }
  }

  private refreshMaterials(): void {
    this.progress.textContent = this.allKnown() ? 'Every material, in Sandbox mode' : `${this.summary()} materials discovered`;
    this.list.replaceChildren();
    // Within reach (everything it's made from is unlocked) first among the undiscovered, lit.
    const near = (id: MaterialId): boolean => !this.allKnown() && this.discovery.withinReach(id);
    const rest = PALETTE.filter((d) => !near(d.id));
    const at = rest.findIndex((d) => !this.allKnown() && !this.discovery.isUnlocked(d.id));
    const order = at < 0 ? rest : [...rest.slice(0, at), ...PALETTE.filter((d) => near(d.id)), ...rest.slice(at)];
    for (const def of order) {
      const known = this.allKnown() || this.discovery.isUnlocked(def.id);
      const li = document.createElement('li');
      li.className = known ? 'known' : near(def.id) ? 'unknown near' : 'unknown';
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      if (known) swatch.style.background = swatchColour(def.id);
      else swatch.textContent = '?';
      const name = document.createElement('strong');
      name.textContent = known ? def.name : '???';
      const text = document.createElement('span');
      text.textContent = near(def.id) ? `Within reach. ${this.discovery.describe(def.id)}` : this.discovery.describe(def.id);
      li.append(swatch, name, text);
      this.list.append(li);
    }
  }
}
