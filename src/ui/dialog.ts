/**
 * The help and journal panels, as modal dialogs for the keyboard: opening one moves the focus into
 * it (onto its × button), Tab and Shift+Tab stay inside while it's open, and closing it gives the
 * focus back to whatever had it before (the button that opened it, if it was opened from one).
 */

/** What had the focus when each dialog opened. */
const openers = new WeakMap<HTMLElement, Element | null>();

/** The buttons, fields and links in a dialog that can take the focus, in order. */
function focusable(dialog: HTMLElement): HTMLElement[] {
  return [...dialog.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]')].filter(
    (el) => !(el as HTMLButtonElement).disabled && el.tabIndex >= 0 && el.getClientRects().length > 0,
  );
}

export function showDialog(dialog: HTMLElement): void {
  if (!dialog.hidden) return;
  openers.set(dialog, document.activeElement);
  dialog.hidden = false;
  // From the top each time (it may have been scrolled to its foot last time).
  const card = dialog.firstElementChild;
  if (card) card.scrollTop = 0;
  focusable(dialog)[0]?.focus({ preventScroll: true });
}

export function hideDialog(dialog: HTMLElement): void {
  if (dialog.hidden) return;
  // Only hand the focus back if it's still in the dialog (or nowhere): not if it has moved on.
  const inside = dialog.contains(document.activeElement) || document.activeElement === document.body;
  dialog.hidden = true;
  const opener = openers.get(dialog);
  openers.delete(dialog);
  if (inside && opener instanceof HTMLElement && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true });
}

/** Tab and Shift+Tab within an open dialog: wrap round at either end, and pull the focus back in if it's outside. */
export function trapTab(dialog: HTMLElement, e: KeyboardEvent): void {
  const items = focusable(dialog);
  e.preventDefault();
  if (items.length === 0) return;
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = at < 0 ? (e.shiftKey ? items.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + items.length) % items.length;
  items[next].focus();
}
