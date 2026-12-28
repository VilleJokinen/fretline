import { describe, expect, test } from 'bun:test';
import { isProblem } from '../src/recording/messages.ts';

describe('recording messages', () => {
  test('what worked is not shown as a problem', () => {
    for (const m of [
      'Take 1 saved (5.2 s).',
      'Take 3 saved: Take 2 with bars 2–3 replaced.',
      'Exported Take 2.',
      'Fetching Take 1…',
      'Offset set to +12 ms for new takes (spread 0.4 ms).',
      'Lined up Take 1 with the tab: offset 0 ms → −14 ms (22 of 24 notes).',
      'Reconnected to Focusrite.',
    ])
      expect([m, isProblem(m)]).toEqual([m, false]);
  });
  test('problems are', () => {
    for (const m of [
      'Take 1 saved (5.2 s). It is silent: check the input and channel.',
      'Take 1 saved (5.2 s). A dropout (12 ms) was filled with silence, so the rest stays in time.',
      'The take was not saved: disk full',
      "Couldn't open the input: The browser blocked microphone access.",
      'Export failed: no space',
      'Recording stopped: the song changed.',
      'This song has no track to record.',
    ])
      expect([m, isProblem(m)]).toEqual([m, true]);
  });
});
