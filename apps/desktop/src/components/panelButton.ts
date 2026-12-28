/** For the button of a side panel: a press opens or closes it, Esc closes it, and closing the panel gives it the focus back. */
import type { App, SidePanel } from '../app.svelte.ts';

export const panelButton = (app: App, panel: SidePanel) => ({
  'data-panel': panel,
  'aria-expanded': app.panel === panel,
  onclick: () => app.togglePanel(panel),
  onkeydown: (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || app.panel !== panel) return;
    e.preventDefault();
    e.stopPropagation();
    app.closePanel();
  },
});
