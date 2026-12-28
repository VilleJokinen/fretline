// Where the keyboard goes when the control that had it is gone. Browsers drop focus to <body> then, and
// Enter or Space does nothing (or something else) until Tab finds a control again.
import { tick } from 'svelte';

const nowhere = () => !document.activeElement || document.activeElement === document.body;

/** After a step in a dialog replaced its own button: the next step's main button, or the first one that works. */
export async function focusNextStep(dialog: HTMLElement | null | undefined): Promise<void> {
  await tick();
  if (!dialog || !nowhere()) return;
  (
    dialog.querySelector<HTMLElement>('button.primary:not(:disabled)') ?? dialog.querySelector<HTMLElement>('button:not(:disabled)')
  )?.focus();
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
let tabbed = false;
let mouse = false;

if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointerdown',
    (e) => {
      tabbed = false;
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
      if (e.key === 'Tab') tabbed = true;
    },
    true,
  );
  window.addEventListener(
    'focusin',
    (e) => {
      // Tabbing back to a button that was clicked earlier makes it the keyboard's again.
      if (tabbed) clicked.delete(e.target as Element);
      // Focus the app moved after a click (× gives it to the panel's button) is the mouse's too.
      else if (mouse) clicked.add(e.target as Element);
      tabbed = false;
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

/**
 * Whether the keyboard moved to a switch, a checkbox or a slider, or to anything in the side panel. A letter or a digit pressed
 * there isn't meant for the tab; after a click on one it is.
 */
export function onSetting(target: EventTarget | null): boolean {
  const el = target as Element | null;
  return (
    !!el?.matches?.('input[type="checkbox"], input[type="radio"], input[type="range"], [role="switch"], .side > .panel *') &&
    !clicked.has(el)
  );
}

/** A field of the details that is being typed in is left, which writes what is in it: what it belongs to is about to go. */
export function endField(): void {
  if (typeof document === 'undefined') return;
  const el = document.activeElement;
  if (el instanceof HTMLInputElement && 'writesOnLeave' in el.dataset) el.blur();
}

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
