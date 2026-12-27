// The band's recent activity in a shared song (BandButton): edits, takes and notes, newest first.
import { describe, expect, test } from 'bun:test';
import { ago, agoInWords, activityOf, distinctColors } from '../src/shared/activity.ts';
import type { NoteInfo, TakeInfo } from '@fretline/song-core';

const who = (id: string) => ({ name: id === 'me' ? 'You' : id === 'mikko' ? 'Mikko' : 'Someone who left', color: '#123456' });
const take = (id: string, at: number): TakeInfo =>
  ({ id, track: 'gtr', by: 'mikko', name: `Take ${id}`, startMs: 0, offsetMs: 0, durationMs: 1000, bytes: 10, at }) as TakeInfo;

describe('activityOf', () => {
  test('edits, takes and notes merged, newest first, with Claude named for its person', () => {
    const notes: NoteInfo[] = [
      { id: 'n1', bar: 'gone', text: 'Palm-mute', by: 'me', at: 30, resolved: { by: 'mikko', at: 50 } },
      { id: 'n2', bar: 'gone', text: 'x'.repeat(200), by: 'mikko', agent: 'claude', at: 5 },
    ];
    const items = activityOf({
      song: null,
      sessions: [{ user: 'mikko', from: 1, to: 9, start: 0, end: 40, batches: 3 }],
      takes: [take('a', 20)],
      notes,
      who,
    });
    expect(items.map((i) => `${i.who.name} ${i.what}`)).toEqual([
      'Mikko resolved a note on a deleted bar',
      'Mikko edited the song · 3 changes',
      'You left a note on a deleted bar',
      'Mikko recorded “Take a” on a removed track',
      'Claude (for Mikko) left a note on a deleted bar',
    ]);
    expect(items.at(-1)!.quote!.length).toBe(89);
  });

  test('keeps the newest `limit`', () => {
    const items = activityOf({ song: null, sessions: [], takes: [1, 2, 3, 4].map((n) => take(String(n), n)), notes: [], who }, 2);
    expect(items.map((i) => i.at)).toEqual([4, 3]);
  });
});

test('ago', () => {
  const now = 10 * 86_400_000;
  expect(ago(now - 5_000, now)).toBe('just now');
  expect(ago(now - 5 * 60_000, now)).toBe('5 min ago');
  expect(ago(now - 3 * 3_600_000, now)).toBe('3 h ago');
  expect(ago(now - 30 * 3_600_000, now)).toBe('yesterday');
});

test('agoInWords goes into a sentence', () => {
  const now = new Date(2026, 11, 23, 18, 0).getTime();
  const at = (hours: number) => agoInWords(now - hours * 3_600_000, now);
  expect([0, 1 / 60, 0.5, 1, 2.9, 17].map(at)).toEqual([
    'just now',
    '1 minute ago',
    '30 minutes ago',
    '1 hour ago',
    '2 hours ago',
    '17 hours ago',
  ]);
  expect(agoInWords(now - 2 * 3_600_000 - 17 * 3_600_000, now - 17 * 3_600_000)).toBe('2 hours ago');
  // Yesterday by the calendar, not by 24 hours.
  expect([19, 40, 60, 8 * 24, 15 * 24, 60 * 24, 400 * 24].map(at)).toEqual([
    'yesterday',
    'yesterday',
    'on Monday',
    'last week',
    '2 weeks ago',
    'in October',
    'in November 2025',
  ]);
});

describe('distinctColors', () => {
  test('a bandmate whose colour is taken gets one nobody uses; the first keeps theirs', () => {
    const out = distinctColors([
      { id: 'a', color: '#e8a33d' },
      { id: 'b', color: '#E8A33D' },
      { id: 'c', color: '#4c9be8' },
    ]);
    expect(out[0]!.color).toBe('#e8a33d');
    expect(out[2]!.color).toBe('#4c9be8');
    expect(['#e8a33d', '#4c9be8']).not.toContain(out[1]!.color);
    expect(new Set(out.map((m) => m.color.toLowerCase())).size).toBe(3);
  });
  test('nothing changes when the colours already differ', () => {
    const list = [
      { id: 'a', color: '#e8a33d' },
      { id: 'b', color: '#4c9be8' },
    ];
    expect(distinctColors(list)).toEqual(list);
  });
});
