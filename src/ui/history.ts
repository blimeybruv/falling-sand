/**
 * Undo and redo: snapshots of the grid, taken just before each change you make (a stroke, a shape,
 * Clear, loading a scene). Undo puts the grid back as it was before your last change, fires still
 * burning and warm things still warm (see snapshot.ts). About 8 bytes a cell: some 640 KB a
 * snapshot at the largest grid, so the undo list is kept to MAX_UNDO.
 */
import { applySnapshot, captureSnapshot, type Snapshot, type World } from '../sim';

/** How many changes back you can undo. */
const MAX_UNDO = 20;

export class History {
  private readonly undoStack: Snapshot[] = [];
  private readonly redoStack: Snapshot[] = [];

  constructor(private readonly world: World) {}

  /** Remember the grid as it is now, before a change. Clears what could be redone. */
  push(): void {
    this.undoStack.push(captureSnapshot(this.world));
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
    const snapshot = this.undoStack.pop();
    if (!snapshot) return false;
    this.redoStack.push(captureSnapshot(this.world));
    this.restore(snapshot);
    return true;
  }

  /** Put back the last change undone. Returns false if there's nothing to redo. */
  redo(): boolean {
    const snapshot = this.redoStack.pop();
    if (!snapshot) return false;
    this.undoStack.push(captureSnapshot(this.world));
    this.restore(snapshot);
    return true;
  }

  /**
   * Take back the change just begun, as if it never happened: drop the snapshot taken before it,
   * and, with `restore`, put the grid back as it was then. Nothing goes on the redo list. Used when
   * a finger that began drawing turns out to be the start of a pinch.
   */
  discard(restore: boolean): void {
    const snapshot = this.undoStack.pop();
    if (snapshot && restore) this.restore(snapshot);
  }

  private restore(snapshot: Snapshot): void {
    applySnapshot(this.world, snapshot);
  }
}
