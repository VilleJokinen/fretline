import type { App } from '../app.svelte.ts';
import { GUIDE } from '../support/pages.ts';
import type { MenuItem } from './menu.ts';

/** Opens a page of ours in the browser, as a link in the app does. */
function openPage(href: string): void {
  const a = Object.assign(document.createElement('a'), { href, target: '_blank', rel: 'noreferrer' });
  document.body.append(a);
  a.click();
  a.remove();
}

/** Help in the navigation: a menu, and on a phone lines of the sheet. */
export const helpMenu = (app: App): MenuItem[] => [
  { kind: 'action', icon: 'article', label: 'Guide', run: () => openPage(GUIDE) },
  { kind: 'action', icon: 'keyboard', label: 'Keyboard shortcuts', run: () => (app.helpOpen = true) },
  { kind: 'action', icon: 'info', label: 'Report a problem', run: () => app.openHelp() },
  { kind: 'action', icon: 'note', label: 'Send feedback', run: () => app.openHelp('feedback') },
];
