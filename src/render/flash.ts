/** Frames before a new flash may follow the last: a third of a second, so never more than three a second. */
const FLASH_GAP_MS = 334;

/**
 * How bright a big blast's whole-screen flash is drawn. The sim starts one (World.flash) at every big
 * blast, so a string of charges could flicker the whole screen: here a new flash waits until
 * FLASH_GAP_MS after the last began, and blasts that come sooner only let it fade on.
 */
export class FlashLimiter {
  private shown = 0;
  private last = 0;
  private startedAt = -Infinity;

  /** World.flash as it is this frame (`now` in ms); returns the strength to draw. */
  next(flash: number, now: number): number {
    if (flash > this.last) {
      if (now - this.startedAt >= FLASH_GAP_MS) {
        this.shown = flash;
        this.startedAt = now;
      } else {
        this.shown = Math.max(0, this.shown - 1);
      }
    } else {
      // Fading (or paused, when it holds still).
      this.shown = Math.max(0, this.shown - (this.last - flash));
    }
    this.last = flash;
    return this.shown;
  }
}
