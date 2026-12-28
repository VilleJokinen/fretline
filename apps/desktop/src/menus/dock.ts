/** More, in the dock of Tracks: what the dock of Play has as buttons, and the panel of the takes. */
import type { App } from '../app.svelte.ts';
import { keyLabel } from '../shortcuts/shortcuts.ts';
import type { MenuItem } from './menu.ts';

export function dockMoreItems(app: App, opener: () => HTMLElement | null): MenuItem[] {
  return [
    {
      kind: 'check',
      icon: 'trainer',
      label: 'Trainer',
      checked: !!app.trainer,
      shortcut: keyLabel(app, 'trainer'),
      run: () => {
        const el = opener();
        if (el) app.dockPop = { kind: 'trainer', opener: el };
      },
    },
    {
      kind: 'check',
      as: 'switch',
      icon: 'mute',
      label: 'Mute me',
      shortcut: keyLabel(app, 'myPart'),
      checked: app.myPartMuted,
      run: () => app.toggleMyPart(),
    },
    { kind: 'separator' },
    {
      kind: 'check',
      icon: 'mixer',
      label: 'Mix',
      shortcut: keyLabel(app, 'toggleMixer'),
      checked: app.panel === 'mix',
      run: () => app.togglePanel('mix'),
    },
    {
      kind: 'check',
      icon: 'progress',
      label: 'Progress',
      shortcut: keyLabel(app, 'stats'),
      checked: app.panel === 'progress',
      run: () => app.togglePanel('progress'),
    },
    { kind: 'check', icon: 'waveform', label: 'Take and input', checked: app.panel === 'take', run: () => app.togglePanel('take') },
  ];
}
