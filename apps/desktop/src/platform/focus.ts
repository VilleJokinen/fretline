// Where the keyboard goes when the control that had it is gone. Browsers drop focus to <body> then, and
// Enter or Space does nothing (or something else) until Tab finds a control again.
import { tick } from 'svelte';

export const nowhere = () => !document.activeElement || document.activeElement === document.body;
/** On no control: nowhere, on the window or the page itself, where a press beside the controls puts it, or on a heading. */
export const onNoControl = () => nowhere() || document.activeElement!.matches('dialog, #page, h1, h2, [role="heading"]');

/** After a step in a dialog replaced its own button: the next step's main button, or the first one that works. */
export async function focusNextStep(dialog: HTMLElement | null | undefined): Promise<void> {
  await tick();
  if (!dialog || !onNoControl()) return;
  (
    dialog.querySelector<HTMLElement>('button.primary:not(:disabled)') ?? dialog.querySelector<HTMLElement>('button:not(:disabled)')
  )?.focus();
}

/** A window's new content, or a window that opened: the field to type in, else its main button, else the first one that works. */
export function focusLead(dialog: HTMLElement | null | undefined): void {
  const lead = [
    'input:is([type="text"], [type="email"]):not([readonly])',
    'button.primary:not(:disabled)',
    'button:not(:disabled, [hidden])',
  ];
  void tick().then(() =>
    lead
      .map((s) => dialog?.querySelector<HTMLElement>(s))
      .find((el) => el)
      ?.focus(),
  );
}

/** Whether a key was the last thing used, not the mouse or a finger. */
let keyboard = false;

/** Keys the focused field uses itself; every other key is the player's. Whatever can be typed in uses them all. */
export function keyIsFields(target: HTMLElement | null, key: string): boolean {
  if (!target) return false;
  if (target.isContentEditable || /^(TEXTAREA|SELECT)$/.test(target.tagName)) return true;
  if (target.tagName !== 'INPUT') return false;
  const { type } = target as HTMLInputElement;
  if (type === 'range') return /^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/.test(key);
  if (type === 'checkbox') return key === ' ';
  if (type === 'radio') return key === ' ' || key.startsWith('Arrow');
  return true;
}

/** After what had the focus went away: `to`, or the score. Nothing happens when the focus is somewhere. */
export function focusIfLost(to?: () => HTMLElement | null | undefined): void {
  void tick().then(() => {
    if (nowhere()) to?.()?.focus({ preventScroll: true });
    if (nowhere()) focusScore();
  });
}

/** The side panel that is open: its keys work from there. */
export const sidePanel = () => document.querySelector<HTMLElement>('.side > .panel');

/** The page on screen, or else the score, where Skip to score goes too: playing and editing keys work from there. */
export function focusScore(): void {
  const score = document.getElementById('page') ?? document.getElementById('score');
  // The browser would draw a ring around it even if no key was ever pressed.
  score?.toggleAttribute('data-quiet', !keyboard);
  score?.focus({ preventScroll: true });
}

/** After a dialog closed and what opened it is gone: the page or the score. */
export function focusAfterDialog(): void {
  setTimeout(() => {
    if (nowhere() && !document.querySelector('dialog[open]')) focusScore();
  });
}

// Space and Enter are the player's keys, but on a button the keyboard moved to they press that button.
// A button clicked with the mouse keeps the focus without the user meaning to stay on it, so Space
// still plays after a click. The section chips are places in the song more than buttons: Enter picks
// one, and Space still plays it (data-space-plays).
const PRESSABLE = 'button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"], [role="option"]';
const clicked = new WeakSet<Element>();
let mouse = false;
/** Tab, or a key that moves between tabs, choices and the cells of a grid, is down: the focus that comes now comes by it. */
let moving = false;
/** The control the keyboard brought the focus to, until the mouse is used. Only what is sure to be so: a key goes to the tab otherwise. */
let held: Element | null = null;
/** The last key was pressed on such a control, so what the app focuses because of it is the keyboard's too. */
let led = false;
/** What had the focus last. It gets the focus again when the window does, and nobody moved it then. */
let last: Element | null = null;

if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointerdown',
    (e) => {
      moving = led = false;
      held = null;
      mouse = true;
      keyboard = false;
      const control = (e.target as Element | null)?.closest?.(PRESSABLE);
      if (control) clicked.add(control);
      // A switch or a slider, also when its words were pressed.
      const field = (e.target as Element | null)?.closest?.('input, label');
      const input = field instanceof HTMLLabelElement ? field.control : field;
      if (input) clicked.add(input);
    },
    true,
  );
  window.addEventListener(
    'keydown',
    (e) => {
      mouse = false;
      keyboard = true;
      moving = /^(Tab|Arrow.*|Home|End)$/.test(e.key);
      led = !!held;
    },
    true,
  );
  window.addEventListener('keyup', () => (moving = false), true);
  // Alt+Tab: its keys come up elsewhere.
  window.addEventListener('blur', () => (moving = false));
  window.addEventListener(
    'focusin',
    (e) => {
      const el = e.target as Element;
      if (el === last && !moving) return;
      last = el;
      // Tabbing back to a button that was clicked earlier makes it the keyboard's again.
      if (moving) clicked.delete(el);
      // Focus the app moved after a click (× gives it to the panel's button) is the mouse's too.
      else if (mouse) clicked.add(el);
      held = moving || (led && !clicked.has(el)) ? el : null;
      if (el instanceof HTMLElement) keepNear(el);
    },
    true,
  );
}

/** Whether this key press belongs to the focused button rather than to the app's shortcuts. */
export function pressesControl(e: KeyboardEvent): boolean {
  if (e.key !== ' ' && e.key !== 'Enter') return false;
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  const control = (e.target as Element | null)?.closest?.(PRESSABLE);
  if (!control || clicked.has(control)) return false;
  return !(e.key === ' ' && control.hasAttribute('data-space-plays'));
}

/** The tab and the page: their keys are the player's and the editor's, however the focus came. */
const NO_CONTROL = 'body, #score, #page, #score .scroller';

/**
 * Whether the keyboard brought the focus to a control, and the mouse wasn't used since. A key that writes isn't meant for the
 * tab there. In an open menu no key is. When in doubt it is no: after the mouse the keys must never be dead.
 */
export function heldByKeys(target: EventTarget | null): boolean {
  const el = target as Element | null;
  if (!el?.matches || el === document.documentElement || el.matches(NO_CONTROL)) return false;
  return !!el.closest('[role="menu"]') || el === held;
}

export const CONTROLS = 'button, a[href], input, select, textarea, [tabindex="0"]';
export const works = (el: HTMLElement) => el.isConnected && !el.matches(':disabled') && el.getClientRects().length > 0;
let watch: MutationObserver | undefined;

/**
 * While the keyboard is on a control in Edit: when it goes away or can't be pressed any more (Undo with nothing left to undo, a
 * part that is the first one now), the focus goes to the nearest one beside it, so that the next key isn't the tab's by surprise.
 */
function keepNear(el: HTMLElement): void {
  watch?.disconnect();
  watch = undefined;
  // The class is App.svelte's, for this alone.
  const app = el.closest('.app.editing');
  if (!app || !heldByKeys(el) || el.closest('[data-own-keys], [role="menu"]')) return;
  const region = el.closest('.edit-toolbar, .topbar, .transport, .side > .panel');
  const around: Element[] = [];
  for (let up = region ? el.parentElement : null; up; up = up === region ? null : up.parentElement) around.push(up);
  const all = region ? [...region.querySelectorAll<HTMLElement>(CONTROLS)] : [];
  const at = all.indexOf(el);
  const nearest = [...all.slice(at + 1), ...all.slice(0, Math.max(0, at)).reverse()];
  watch = new MutationObserver(() => {
    if (works(el)) return;
    watch?.disconnect();
    watch = undefined;
    if (document.activeElement !== el && !nowhere()) return;
    // The mouse was used since: the keys are the tab's.
    if (held !== el) return focusScore();
    for (const box of around) {
      const next = nearest.find((c) => box.contains(c) && works(c));
      if (next) return next.focus();
    }
    focusScore();
  });
  watch.observe(app, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] });
}

/** A field of the details that is being typed in is left, which writes what is in it: what it belongs to is about to go. */
export function endField(): void {
  if (typeof document === 'undefined') return;
  const el = document.activeElement;
  if (el instanceof HTMLInputElement && 'writesOnLeave' in el.dataset) el.blur();
}

/** Whether something is typed in a field of the details that isn't written yet. */
export const halfTyped = (): boolean => !!document.querySelector('.side [data-typing]');

/**
 * A field where a name is written in the name's own place: the old name is selected, and a press anywhere else ends it.
 * (A press on the tab moves no focus by itself, so the field would stay.)
 */
export function nameField(node: HTMLInputElement) {
  node.focus();
  // Its value is written after this.
  void tick().then(() => node.select());
  const away = (e: PointerEvent) => {
    if (e.target !== node) node.blur();
  };
  window.addEventListener('pointerdown', away, true);
  return { destroy: () => window.removeEventListener('pointerdown', away, true) };
}

/**
 * For a pop-up that is not a dialog, on the element holding both it and its button: Escape closes it
 * (instead of stopping playback) and leaves the focus on the button.
 */
export function escapeCloses(node: HTMLElement, pop: { open: () => boolean; close: () => void }) {
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !pop.open()) return;
    e.preventDefault();
    e.stopPropagation();
    pop.close();
    node.querySelector<HTMLElement>(':scope > button, :scope > .box > button')?.focus();
  };
  node.addEventListener('keydown', onKey);
  return { destroy: () => node.removeEventListener('keydown', onKey) };
}
