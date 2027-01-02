/**
 * Undo and redo: snapshots of the grid, taken just before each change you make (a stroke, a shape,
 * Clear, loading a scene). Undo puts the grid back as it was before your last change, fires still
 * burning and warm things still warm (see snapshot.ts). About 8 bytes a cell: some 640 KB a
 * snapshot at the largest grid, so the undo list is kept to MAX_UNDO.
 */
import { applySnapshot, captureSnapshot, type Snapshot, type World } from '../sim';

/** How many changes back you can undo. */
const MAX_UNDO = 20;

/**
 * Something outside the grid that goes back and forth with it (whether the grid holds an example
 * scene): read with each snapshot and put back with it.
 */
export interface Tag {
  get(): boolean;
  set(value: boolean): void;
}

/** The two switches that can bring a scene down in seconds. */
interface Switches {
  openEdges: boolean;
  collapse: boolean;
}

interface Entry {
  snapshot: Snapshot;
  tag: boolean;
  /** Set when the change was turning one of the switches on, so undoing it turns it off again. */
  switches?: Switches;
}

export class History {
  private readonly undoStack: Entry[] = [];
  private readonly redoStack: Entry[] = [];

  constructor(
    private readonly world: World,
    private readonly tag?: Tag,
  ) {}

  private capture(switches = false): Entry {
    const entry: Entry = { snapshot: captureSnapshot(this.world), tag: this.tag?.get() ?? false };
    if (switches) entry.switches = { openEdges: this.world.openEdges, collapse: this.world.collapse };
    return entry;
  }

  /**
   * Remember the grid as it is now, before a change. Clears what could be redone. `switches`: the
   * change is opening the edges or turning Collapse on, to be undone along with what it did.
   */
  push(switches = false): void {
    this.undoStack.push(this.capture(switches));
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Go back to before the last change. Returns false if there's nothing to undo. */
  undo(): boolean {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    this.redoStack.push(this.capture(entry.switches !== undefined));
    this.restore(entry);
    return true;
  }

  /** Put back the last change undone. Returns false if there's nothing to redo. */
  redo(): boolean {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    this.undoStack.push(this.capture(entry.switches !== undefined));
    this.restore(entry);
    return true;
  }

  /**
   * Take back the change just begun, as if it never happened: drop the snapshot taken before it,
   * and, with `restore`, put the grid back as it was then. Nothing goes on the redo list. Used when
   * a finger that began drawing turns out to be the start of a pinch.
   */
  discard(restore: boolean): void {
    const entry = this.undoStack.pop();
    if (entry && restore) this.restore(entry);
  }

  private restore(entry: Entry): void {
    applySnapshot(this.world, entry.snapshot);
    this.tag?.set(entry.tag);
    if (entry.switches) {
      this.world.openEdges = entry.switches.openEdges;
      this.world.collapse = entry.switches.collapse;
    }
  }
}
