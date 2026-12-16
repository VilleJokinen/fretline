import { tidy, type MenuItem } from './menu.ts';

export type MenuRequest = {
  x: number;
  y: number;
  /** Accessible name, e.g. the song title. */
  label: string;
  items: MenuItem[];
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

  close(restoreFocus = true): void {
    const c = this.current;
    this.current = null;
    if (restoreFocus && c?.opener && c.opener.isConnected) c.opener.focus();
  }
}
