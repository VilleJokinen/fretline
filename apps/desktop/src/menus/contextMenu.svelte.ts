import type { Attachment } from 'svelte/attachments';
import { tidy, type Box, type MenuItem } from './menu.ts';

export type MenuRequest = {
  x: number;
  y: number;
  /** Accessible name, e.g. the song title. */
  label: string;
  items: MenuItem[];
  /** The button it hangs from, instead of the point. */
  box?: Box;
  /** Makes the items again, after a switch in the menu was pressed: the menu stays open then. */
  rebuild?: () => MenuItem[];
  /** Element to give focus back to when the menu closes. */
  opener?: HTMLElement | null;
};

/** The one open context menu (there is never more than one). */
export class ContextMenuState {
  current = $state.raw<MenuRequest | null>(null);

  open(req: MenuRequest): void {
    const items = tidy(req.items);
    if (!items.length) return;
    this.current = { ...req, items, opener: req.opener ?? (document.activeElement as HTMLElement | null) };
  }

  /** A switch in it was pressed. */
  refresh(): void {
    const c = this.current;
    if (c?.rebuild) this.current = { ...c, items: tidy(c.rebuild()) };
  }

  close(restoreFocus = true): void {
    const c = this.current;
    this.current = null;
    if (restoreFocus && c?.opener && c.opener.isConnected) c.opener.focus();
  }
}

/** Opens a menu that hangs from `node`. */
export function openFrom(menu: ContextMenuState, node: HTMLElement, label: string, items: () => MenuItem[]): void {
  const box = node.getBoundingClientRect();
  menu.open({ x: box.left, y: box.bottom, box, label, items: items(), rebuild: items, opener: node });
}

/** For a button that opens a menu under it (or over it, at the bottom of the window). Pressed again, it closes it. */
export function menuButton(menu: ContextMenuState, label: string, items: () => MenuItem[]): Attachment<HTMLElement> {
  return (node) => {
    const isOpen = () => menu.current?.opener === node;
    // The press itself closes an open menu, before the click arrives.
    let wasOpen = false;
    const onDown = () => (wasOpen = isOpen());
    const onClick = () => {
      if (!wasOpen) openFrom(menu, node, label, items);
      wasOpen = false;
    };
    node.setAttribute('aria-haspopup', 'menu');
    $effect(() => node.setAttribute('aria-expanded', String(isOpen())));
    node.addEventListener('pointerdown', onDown);
    node.addEventListener('click', onClick);
    return () => {
      node.removeEventListener('pointerdown', onDown);
      node.removeEventListener('click', onClick);
    };
  };
}
