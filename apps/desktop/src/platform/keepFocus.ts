import { CONTROLS, nowhere, works } from './focus.ts';

/** What Enter and Space press. A held Enter in a field sends its form again and again too. */
const PRESSED = {
  Enter: 'button, a[href], summary, input, [role="button"], [role="tab"], [role="menuitem"], [role="option"]',
  ' ': 'button, summary, input:is([type="checkbox"], [type="radio"], [type="file"]), [role="button"], [role="tab"], [role="menuitem"], [role="option"]',
};
const guarded = (el: Element | null) => !!el?.closest('dialog, .settings');
/** Where the Enter or Space that is down now was pressed, and whether that was in a window or Settings. */
let began: { at: Element; in_: boolean } | null = null;

/**
 * One press is one press in a window and in Settings: the focus often moves on after it, and a key that is still held would
 * press what it comes to. That goes for the button a closed window gives the focus back to as well, and when the window is gone
 * such a key does nothing at all until it comes up: the score and the player have it as a shortcut. Only − and + of a number
 * (`data-held`) go on while they are held. Other keys, and typing, repeat as they always do.
 */
function once(e: KeyboardEvent) {
  const at = e.target as Element | null;
  if ((e.key !== 'Enter' && e.key !== ' ') || !at?.closest) return;
  if (e.type === 'keydown' && !e.repeat) return void (began = { at, in_: guarded(at) });
  const was = began;
  if (e.type === 'keyup') began = null;
  // Space presses when it comes up: only what it went down on.
  if (e.type === 'keyup' && (e.key === 'Enter' || !was || was.at === at)) return;
  const here = guarded(at);
  if (!(was?.in_ && !here) && !(at.closest(PRESSED[e.key]) && (here || was?.in_))) return;
  if (was?.at === at && at.closest('[data-held]')) return;
  e.preventDefault();
  if (e.type === 'keydown') e.stopImmediatePropagation();
}
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', once, true);
  window.addEventListener('keyup', once, true);
}

/**
 * Where Enter or Space does nothing to be sorry for: a field, unless Enter sends its form, and what only moves about in the
 * window (`data-moves`: Done, Cancel, Back, Close, Settings' sections). Everything else counts as acting.
 */
const FIELD = 'input:not([type="checkbox"], [type="radio"], [type="file"], [type="submit"], [type="button"], form *), select, textarea';
const harmless = (el: Element) => el.matches(`[data-moves], ${FIELD}`) && works(el as HTMLElement);

/**
 * For a window, and Settings on its page: when the control that has the focus goes away, the focus goes to the nearest harmless
 * one, or else to the heading, so that the keyboard goes on from there and the next Enter does no damage. A control that is
 * only off while something is done gets the focus back when it is on again, unless the person has moved on. What a window does
 * itself about it comes first. Returns what ends it.
 */
export function keepFocus(root: HTMLElement): () => void {
  let at: HTMLElement | null = null;
  /** What it lies in, from the inside out, and where in it. */
  let path: { box: Element; i: number }[] = [];
  /** The one that is off for longer, while the focus waits elsewhere. */
  let off: HTMLElement | null = null;
  let moving = false;
  /** Until when the one that is off may come back on, before the focus goes elsewhere. */
  let until = 0;
  let soon: ReturnType<typeof setTimeout> | undefined;

  function onFocus(e: FocusEvent) {
    // The person, or the window itself, chose another place.
    if (!moving) off = null;
    const el = e.target as HTMLElement;
    if (el !== root) note(el);
  }
  function note(el: HTMLElement) {
    at = el;
    until = 0;
    path = [];
    for (let child: Element = el; child !== root && child.parentElement; child = child.parentElement)
      path.push({ box: child.parentElement, i: [...child.parentElement.children].indexOf(child) });
  }
  function nearest(): HTMLElement | undefined {
    for (const { box, i } of path) {
      if (!root.contains(box)) continue;
      const children = [...box.children];
      // The ones after it, then the ones before it, and in each its first: a track's name comes before its tuning.
      for (const child of [...children.slice(i), ...children.slice(0, i).reverse()]) {
        const next = [child, ...child.querySelectorAll(CONTROLS)].find(harmless);
        if (next) return next as HTMLElement;
      }
    }
  }
  /** Nothing harmless: the heading, or the window itself. Neither can be reached with Tab. */
  function heading(): HTMLElement {
    const el = [...root.querySelectorAll<HTMLElement>('h1, h2, [role="heading"]')].find(works) ?? root;
    if (!el.hasAttribute('tabindex')) {
      el.tabIndex = -1;
      el.addEventListener('blur', () => el.removeAttribute('tabindex'), { once: true });
    }
    return el;
  }
  function move(to: HTMLElement) {
    moving = true;
    to.focus();
    moving = false;
  }
  function look() {
    clearTimeout(soon);
    if (!at || (!nowhere() && document.activeElement !== at)) return;
    if (off && works(off)) {
      const to = off;
      off = null;
      return move(to);
    }
    if (works(at)) {
      until = 0;
      return at.focus();
    }
    if (root.contains(at)) {
      until ||= performance.now() + 800;
      const left = until - performance.now();
      if (left > 0) return void (soon = setTimeout(look, left));
      off ??= at;
    }
    move(nearest() ?? heading());
  }
  // A press beside the controls takes the focus from them on purpose.
  const onDown = (e: PointerEvent) => {
    off = null;
    if (!at?.contains(e.target as Node)) at = null;
  };
  const onInput = () => (off = null);
  const seen = new MutationObserver(() => {
    clearTimeout(soon);
    soon = setTimeout(look);
  });
  root.addEventListener('focusin', onFocus);
  root.addEventListener('input', onInput);
  window.addEventListener('pointerdown', onDown, true);
  seen.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled', 'hidden'] });
  if (document.activeElement instanceof HTMLElement && document.activeElement !== root && root.contains(document.activeElement))
    note(document.activeElement);
  return () => {
    clearTimeout(soon);
    seen.disconnect();
    root.removeEventListener('focusin', onFocus);
    root.removeEventListener('input', onInput);
    window.removeEventListener('pointerdown', onDown, true);
  };
}
