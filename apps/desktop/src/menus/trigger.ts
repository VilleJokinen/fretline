import type { ContextMenuState } from './contextMenu.svelte.ts';
import { isMenuKey, keepsNativeMenu, type MenuItem } from './menu.ts';

export type TriggerOptions = {
  state: ContextMenuState;
  /** A function is read after `items`, for menus whose title depends on what was hit. */
  label: string | (() => string);
  /** Built when the menu opens, so it reflects the state at that moment. `at` is the client point. An empty list opens nothing and leaves the native menu alone. */
  items: (at: { x: number; y: number }) => MenuItem[];
};

const LONG_PRESS_MS = 500;
const MOVE_TOLERANCE = 10;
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
  let longPressed = false;

  const open = (x: number, y: number, opener?: HTMLElement | null): boolean => {
    const items = opts.items({ x, y });
    if (!items.length) return false;
    const label = typeof opts.label === 'function' ? opts.label() : opts.label;
    opts.state.open({ x, y, label, items, opener });
    return true;
  };

  function onContext(e: MouseEvent) {
    if (e.defaultPrevented || e.shiftKey || keepsNativeMenu(e.target)) return;
    // A synthesised contextmenu from the keyboard has no position.
    const opened = e.clientX === 0 && e.clientY === 0 && e.detail === 0 ? anchorAtFocus() : open(e.clientX, e.clientY);
    if (opened) e.preventDefault();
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
    clearTimeout(timer);
    timer = undefined;
  }
  function onDown(e: PointerEvent) {
    if (e.pointerType !== 'touch' || !e.isPrimary || claimed.has(e) || keepsNativeMenu(e.target)) return;
    claimed.add(e);
    longPressed = false;
    start = { x: e.clientX, y: e.clientY };
    cancel();
    timer = setTimeout(() => {
      longPressed = open(start.x, start.y);
    }, LONG_PRESS_MS);
  }
  function onMove(e: PointerEvent) {
    if (timer && Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE_TOLERANCE) cancel();
  }
  // The tap that ends a long press must not also activate the row.
  function onClick(e: MouseEvent) {
    if (longPressed) {
      longPressed = false;
      e.preventDefault();
      e.stopPropagation();
    }
  }

  node.addEventListener('contextmenu', onContext);
  node.addEventListener('keydown', onKey);
  node.addEventListener('pointerdown', onDown);
  node.addEventListener('pointermove', onMove);
  node.addEventListener('pointerup', cancel);
  node.addEventListener('pointercancel', cancel);
  node.addEventListener('scroll', cancel, true);
  node.addEventListener('click', onClick, true);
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
      node.removeEventListener('click', onClick, true);
    },
  };
}
