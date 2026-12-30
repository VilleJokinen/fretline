import { expect, test } from 'bun:test';
import { clockText, trackInText } from '../src/components/dock/clock.ts';
import { rankPalette, type PaletteItem } from '../src/palette/palette.ts';
import { initialState, stepWords, type TrainerConfig } from '../src/practice/speedTrainer.ts';
import { ACTION_LABELS, OLD_LABELS } from '../src/shortcuts/names.ts';
import { ACTIONS, keyTip } from '../src/shortcuts/shortcuts.ts';

test('the trainer says its rule in a few words', () => {
  const words = (over: Partial<TrainerConfig>, speed?: number) => {
    const cfg: TrainerConfig = { start: 0.6, target: 1, step: 0.05, advance: 'everyN', n: 3, onBad: 'hold', onTarget: 'keep', ...over };
    return stepWords(initialState(cfg, speed), cfg);
  };
  expect(words({})).toBe('+5 % each 3 passes');
  expect(words({ n: 1 })).toBe('+5 % each pass');
  expect(words({ advance: 'everyPass' })).toBe('+5 % each pass');
  expect(words({ advance: 'afterNGood', n: 2, step: 0.1 })).toBe('+10 % after 2 good');
  expect(words({}, 1)).toBe('At the target');
  expect(words({}, 1.5)).toBe('Past the target');
  // It still goes one step on.
  expect(words({ onTarget: 'push' }, 1)).toBe('+5 % each 3 passes');
});

test('the time, and a track named inside a sentence', () => {
  expect([0, 7999, 60_000, 754_000, -5].map(clockText)).toEqual(['0:00', '0:07', '1:00', '12:34', '0:00']);
  expect(['Guitar', 'Lead Guitar 2', 'Drums', 'Joni', 'Guitar Solo (DI)'].map(trackInText)).toEqual([
    'guitar',
    'lead guitar 2',
    'drums',
    'Joni',
    'Guitar Solo (DI)',
  ]);
});

test('search finds the dock’s buttons by their new and their old names', () => {
  const items = ACTIONS.flatMap((a): PaletteItem[] => {
    const label = ACTION_LABELS[a];
    return label ? [{ kind: 'action', id: a, label, also: OLD_LABELS[a] }] : [];
  });
  const first = (q: string) => rankPalette(q, items)[0]?.id;
  for (const [names, action] of [
    [['click', 'metronome'], 'metronome'],
    [['mute me', 'play along', 'mute my part'], 'myPart'],
    [['progress', 'practice stats'], 'stats'],
  ] as const)
    for (const name of names) expect([name, first(name)]).toEqual([name, action]);
});

test('a tooltip has the key the action has now', () => {
  expect(keyTip({ settings: { shortcuts: {} } }, 'Click', 'metronome')).toBe('Click (M)');
  expect(keyTip({ settings: { shortcuts: { metronome: 'Ctrl+KeyJ' } } }, 'Click', 'metronome')).toBe('Click (Ctrl+J)');
});
