/**
 * A small label by the mouse pointer naming the material under it, like a tooltip: it appears once
 * the pointer has rested for a moment, and in heat view it gives the temperature too. Mouse and pen
 * only (a finger is always drawing), never while a button is held, and never over empty space.
 * With the "What's this?" tool (`looking`), it shows at once and follows the pointer or finger as
 * it drags (above a finger, which would hide it), and stays where a finger lifted, to be read.
 * It follows the grid as it changes: water boiling away under a still pointer relabels itself.
 * Over a figure, it says how the figure is doing. In Discovery mode it doesn't name a material still
 * to be discovered (a shared link can put one on the grid): `known` says which may be named.
 */
import { FEELS_COLD, figureAt, GROWN_AT, HUNGRY, M, MATERIALS, STARVING, type Figure, type MaterialId, type World } from '../sim';

/** How long the pointer rests before the label appears, in ms. */
const REST_MS = 350;
/** Offset of the label from the pointer, in CSS pixels. */
const OFFSET_X = 14;
const OFFSET_Y = 18;
/** How far above a finger the label sits, clear of the fingertip. */
const FINGER_Y = 56;

export class HoverLabel {
  private x = 0;
  private y = 0;
  private movedAt = 0;
  private over = false;
  private held = false;
  private text = '';
  /** Placed for a finger, with the "What's this?" tool. */
  private touch = false;
  /** Where the label was last placed for (client pixels). */
  private placedX = NaN;
  private placedY = NaN;

  constructor(
    private readonly stage: HTMLElement,
    private readonly canvas: HTMLCanvasElement,
    private readonly el: HTMLElement,
    private readonly world: World,
    private readonly known: (m: MaterialId) => boolean = () => true,
    /** The "What's this?" tool is in use. */
    private readonly looking: () => boolean = () => false,
  ) {
    // With "What's this?", any pointer or finger, down or not, names what it's over straight away.
    const look = (e: PointerEvent): boolean => {
      if (!this.looking()) return false;
      if (e.pointerType === 'touch' && e.buttons === 0 && e.type === 'pointermove') return true;
      this.x = e.clientX;
      this.y = e.clientY;
      this.over = true;
      this.held = false;
      this.touch = e.pointerType === 'touch';
      this.movedAt = 0;
      return true;
    };
    canvas.addEventListener('pointermove', (e) => {
      if (look(e)) return;
      if (e.pointerType === 'touch') return;
      // Barely moving (a hand resting on the mouse) doesn't count.
      if (this.over && Math.abs(e.clientX - this.x) + Math.abs(e.clientY - this.y) < 3 && e.buttons === 0) return;
      this.x = e.clientX;
      this.y = e.clientY;
      this.over = true;
      this.held = e.buttons !== 0;
      this.movedAt = performance.now();
      this.hide();
    });
    canvas.addEventListener('pointerdown', (e) => {
      if (look(e)) return;
      this.held = true;
      this.hide();
    });
    canvas.addEventListener('pointerup', (e) => {
      if (this.looking()) return;
      this.held = false;
      this.x = e.clientX;
      this.y = e.clientY;
      this.movedAt = performance.now();
    });
    canvas.addEventListener('pointerleave', (e) => {
      // A lifted finger "leaves" too: with "What's this?", its label stays to be read.
      if (this.looking() && e.pointerType === 'touch') return;
      this.over = false;
      this.hide();
    });
    canvas.addEventListener('wheel', () => {
      this.movedAt = performance.now();
      this.hide();
    });
  }

  /** Call once a frame. */
  update(now: number, heatView: boolean): void {
    // A finger's label goes once "What's this?" is put down.
    if (this.touch && !this.looking()) {
      this.touch = false;
      this.over = false;
      this.hide();
    }
    if (!this.over || this.held || now - this.movedAt < REST_MS) return;
    const { world, canvas } = this;
    const rect = canvas.getBoundingClientRect();
    const gx = Math.floor(((this.x - rect.left) / rect.width) * world.width);
    const gy = Math.floor(((this.y - rect.top) / rect.height) * world.height);
    const m = world.inBounds(gx, gy) ? world.mat[world.idx(gx, gy)] : M.Empty;
    const figure = figureAt(world, gx, gy);
    let text = '';
    if (figure) {
      text = describe(figure, world.temp[Math.max(0, figure.y - 3) * world.width + figure.x] < FEELS_COLD);
    } else if (m !== M.Empty) {
      text = this.known(m as MaterialId) ? MATERIALS[m].name : 'Something undiscovered';
      if (heatView) text += ` · ${Math.round(world.temp[world.idx(gx, gy)])}°`;
    }
    if (text === this.text && this.x === this.placedX && this.y === this.placedY) return;
    this.placedX = this.x;
    this.placedY = this.y;
    const { el } = this;
    if (text !== this.text) {
      this.text = text;
      if (!text) {
        el.hidden = true;
        return;
      }
      el.textContent = text;
      el.hidden = false;
    }
    if (!text) return;
    // Beside the pointer, flipped to its other side near the right or bottom edge of the stage.
    const box = this.stage.getBoundingClientRect();
    let left = this.x - box.left + OFFSET_X;
    let top = this.y - box.top + OFFSET_Y;
    if (this.touch) {
      // Above the finger, centred on it (below, if there's no room above).
      left = this.x - box.left - el.offsetWidth / 2;
      top = this.y - box.top - FINGER_Y - el.offsetHeight;
      if (top < 4) top = this.y - box.top + FINGER_Y;
      left = Math.min(left, box.width - 4 - el.offsetWidth);
    }
    if (left + el.offsetWidth > box.width - 4) left = this.x - box.left - OFFSET_X - el.offsetWidth;
    if (top + el.offsetHeight > box.height - 4) top = this.y - box.top - OFFSET_Y - el.offsetHeight;
    el.style.left = `${Math.max(4, left)}px`;
    el.style.top = `${Math.max(4, top)}px`;
  }

  private hide(): void {
    this.placedX = NaN;
    if (this.text === '') return;
    this.text = '';
    this.el.hidden = true;
  }
}

/** A figure's label: what it is, and how it's doing. */
function describe(f: Figure, cold: boolean): string {
  const what = f.age < GROWN_AT ? 'Figure (young)' : 'Figure';
  const state = f.health < 40 ? 'hurt' : f.flee > 0 ? 'running' : f.hunger > STARVING ? 'starving' : f.hunger > HUNGRY ? 'hungry' : f.airborne ? 'falling' : cold ? 'cold' : 'well';
  return `${what} · ${state}`;
}
