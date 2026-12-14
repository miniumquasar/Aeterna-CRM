/** Keyboard focus helpers for dialogs, menus and the command palette. */

const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]'
].join(',')

function visible(el: HTMLElement): boolean {
  // checkVisibility() knows about display:none ancestors; where it is missing (tests), assume visible.
  return typeof el.checkVisibility === 'function' ? el.checkVisibility() : !el.closest('[hidden]')
}

/** The elements inside `root` that Tab reaches, in order. */
export function focusableWithin(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.closest('[inert]') && !el.closest('[aria-hidden="true"]') && visible(el)
  )
}

/**
 * The control a surface puts focus on first, marked `data-autofocus` (`data-autofocus={false}`
 * renders as "false" and marks nothing). React's own `autoFocus` is not used: jsx-a11y refuses it,
 * and in a dialog it loses to the dialog's first focus anyway (P4.12a).
 */
export const MARKED = '[data-autofocus]:not([data-autofocus="false"])'

/** Moves focus, without scrolling the page when the element is already in view. */
export function focusElement(el: HTMLElement | null | undefined): void {
  if (!el) return
  try {
    el.focus({ preventScroll: false })
  } catch {
    el.focus()
  }
}

/**
 * A ref for a card, step or form that opens for one task in place of what the person was using
 * (a sign-in card, a setup step, a form their own click revealed): when it mounts, focus goes to
 * its control marked `data-autofocus`, as a dialog's does when it opens (lib/design/dialog.ts).
 * Nothing marked, nothing moves.
 */
export function focusMarked(root: HTMLElement | null): void {
  if (root) focusElement(root.querySelector<HTMLElement>(MARKED))
}
