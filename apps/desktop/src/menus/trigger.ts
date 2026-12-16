import type { ContextMenuState } from './contextMenu.svelte.ts';
import { isMenuKey, keepsNativeMenu, type MenuItem } from './menu.ts';

export type TriggerOptions = {
  state: ContextMenuState;
  label: string;
  /** Built when the menu opens, so it reflects the state at that moment. */
  items: () => MenuItem[];
};

const LONG_PRESS_MS = 500;
const MOVE_TOLERANCE = 10;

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

  const open = (x: number, y: number, opener?: HTMLElement | null) =>
    opts.state.open({ x, y, label: opts.label, items: opts.items(), opener });

  function onContext(e: MouseEvent) {
    if (e.defaultPrevented || e.shiftKey || keepsNativeMenu(e.target)) return;
    e.preventDefault();
    // A synthesised contextmenu from the keyboard has no position.
    if (e.clientX === 0 && e.clientY === 0 && e.detail === 0) return anchorAtFocus();
    open(e.clientX, e.clientY);
  }
  function anchorAtFocus() {
    const el = (document.activeElement && node.contains(document.activeElement) ? document.activeElement : node) as HTMLElement;
    const r = el.getBoundingClientRect();
    open(r.left + Math.min(24, r.width / 2), r.bottom - Math.min(8, r.height / 2), el);
  }
  function onKey(e: KeyboardEvent) {
    if (!isMenuKey(e) || e.defaultPrevented || keepsNativeMenu(e.target)) return;
    e.preventDefault();
    anchorAtFocus();
  }
  function cancel() {
    clearTimeout(timer);
    timer = undefined;
  }
  function onDown(e: PointerEvent) {
    if (e.pointerType !== 'touch' || !e.isPrimary) return;
    longPressed = false;
    start = { x: e.clientX, y: e.clientY };
    cancel();
    timer = setTimeout(() => {
      longPressed = true;
      open(start.x, start.y);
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
