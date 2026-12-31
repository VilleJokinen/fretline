import type { ContextMenuState } from './contextMenu.svelte.ts';
import { isMenuKey, keepsNativeMenu, type MenuBuild } from './menu.ts';

export type TriggerOptions = {
  state: ContextMenuState;
  /** A function is read after `items`, for menus whose title depends on what was hit. */
  label: string | (() => string);
  /** Asked when the menu opens, so it reflects the state at that moment. `at` is the client point. Null opens nothing and leaves the native menu alone. */
  items: (at: { x: number; y: number }) => MenuBuild | null;
};

const LONG_PRESS_MS = 500;
const MOVE_TOLERANCE = 10;

/**
 * The finger that opened a menu is still down: the click that comes when it lifts is for nothing, wherever it lands. It would
 * close the sheet that came up, or press a row of it. A browser that sends none after a long hold must not lose the next tap,
 * so this ends with the next press, a key, or a moment after the finger is up.
 */
function sparesLift(): void {
  const over = new AbortController();
  const end = () => over.abort();
  const on = (type: string, then: (e: Event) => void) => window.addEventListener(type, then, { capture: true, signal: over.signal });
  on('click', (e) => {
    // One the app makes itself is meant.
    if (!e.isTrusted) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    end();
  });
  on('pointerup', () => setTimeout(end, 400));
  // After these comes no click, or one that is meant.
  ['pointercancel', 'pointerdown', 'keydown'].forEach((next) => on(next, end));
}

/** Touches an inner element waits on already. */
const claimed = new WeakSet<Event>();

/**
 * Svelte action: opens a context menu on right-click, the Menu key / Shift+F10 (anchored at the
 * focused element), and a long press with touch. Shift+right-click and editable targets keep the
 * native menu. An inner element with its own trigger wins (the event is handled once).
 */
export function contextMenu(node: HTMLElement, options: TriggerOptions) {
  let opts = options;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let start = { x: 0, y: 0 };
  /** A finger is down that may still open the menu. */
  let down = false;

  const open = (x: number, y: number, opener?: HTMLElement | null): boolean => {
    const items = opts.items({ x, y });
    if (!items) return false;
    const label = typeof opts.label === 'function' ? opts.label() : opts.label;
    opts.state.open({ x, y, label, items, opener });
    return true;
  };

  function onContext(e: MouseEvent) {
    if (e.defaultPrevented || e.shiftKey || keepsNativeMenu(e.target)) return;
    // A synthesised contextmenu from the keyboard has no position.
    const opened = e.clientX === 0 && e.clientY === 0 && e.detail === 0 ? anchorAtFocus() : open(e.clientX, e.clientY);
    if (!opened) return;
    e.preventDefault();
    // The browser's own long press came first.
    if (down) lifted();
  }
  function lifted() {
    cancel();
    sparesLift();
  }
  function anchorAtFocus(): boolean {
    const el = (document.activeElement && node.contains(document.activeElement) ? document.activeElement : node) as HTMLElement;
    const r = el.getBoundingClientRect();
    return open(r.left + Math.min(24, r.width / 2), r.bottom - Math.min(8, r.height / 2), el);
  }
  function onKey(e: KeyboardEvent) {
    if (!isMenuKey(e) || e.defaultPrevented || keepsNativeMenu(e.target)) return;
    if (anchorAtFocus()) e.preventDefault();
  }
  function cancel() {
    down = false;
    clearTimeout(timer);
    timer = undefined;
  }
  function onDown(e: PointerEvent) {
    if (e.pointerType !== 'touch' || !e.isPrimary || claimed.has(e) || keepsNativeMenu(e.target)) return;
    claimed.add(e);
    start = { x: e.clientX, y: e.clientY };
    cancel();
    down = true;
    timer = setTimeout(() => {
      if (open(start.x, start.y)) lifted();
    }, LONG_PRESS_MS);
  }
  function onMove(e: PointerEvent) {
    if (timer && Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE_TOLERANCE) cancel();
  }

  node.addEventListener('contextmenu', onContext);
  node.addEventListener('keydown', onKey);
  node.addEventListener('pointerdown', onDown);
  node.addEventListener('pointermove', onMove);
  node.addEventListener('pointerup', cancel);
  node.addEventListener('pointercancel', cancel);
  node.addEventListener('scroll', cancel, true);
  return {
    update(next: TriggerOptions) {
      opts = next;
    },
    destroy() {
      cancel();
      node.removeEventListener('contextmenu', onContext);
      node.removeEventListener('keydown', onKey);
      node.removeEventListener('pointerdown', onDown);
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerup', cancel);
      node.removeEventListener('pointercancel', cancel);
      node.removeEventListener('scroll', cancel, true);
    },
  };
}
