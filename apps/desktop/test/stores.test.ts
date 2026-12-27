import { describe, expect, test } from 'bun:test';
import { PlaybackClock } from '../src/player/clock.ts';
import { BrowserStats, MemoryStats, StatsWriter, toLines } from '../src/practice/stats.ts';
import { LocalTokens } from '../src/account/account.svelte.ts';
import { LocalStore, mergeViewState, playedTimes } from '../src/settings/settings.ts';
import { applyThemeCss, PART_COLORS, PART_LINES, THEMES } from '../src/theme/theme.ts';

test('when the demos were played: a damaged value is left out', () => {
  const at = Date.UTC(2026, 11, 20);
  expect(playedTimes({ a: at, b: 'yesterday', c: null, d: -5, e: 1e300, f: {} })).toEqual({ a: at });
  for (const broken of [undefined, null, 'x', 7]) expect(playedTimes(broken)).toEqual({});
});

/** Just enough of the Web Storage API. */
class FakeStorage implements Storage {
  private m = new Map<string, string>();
  /** Characters it holds. */
  limit = Infinity;
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    const used = [...this.m].reduce((n, [key, value]) => n + (key === k ? 0 : key.length + value.length), 0);
    if (used + k.length + v.length > this.limit) throw new DOMException('full', 'QuotaExceededError');
    this.m.set(k, String(v));
  }
}

describe('LocalStore', () => {
  test('round-trips JSON under a prefix', () => {
    const storage = new FakeStorage();
    const s = new LocalStore('p.', storage);
    expect(s.get('missing')).toBeUndefined();
    s.set('a', { x: [1, 2] });
    expect(storage.getItem('p.a')).toBe('{"x":[1,2]}');
    expect(s.get('a')).toEqual({ x: [1, 2] });
  });

  test('corrupt values read as undefined', () => {
    const storage = new FakeStorage();
    storage.setItem('fretline.k', '{');
    expect(new LocalStore('fretline.', storage).get('k')).toBeUndefined();
  });

  test('full storage never throws; offline copies of shared songs give way to everything else', () => {
    const storage = new FakeStorage();
    const s = new LocalStore('p.', storage);
    s.set('shared.cache.one', 'x'.repeat(300));
    s.set('shared.cache.two', 'x'.repeat(300));
    storage.limit = 700;
    s.set('shared.cache.one', 'y'.repeat(600));
    expect(s.get('shared.cache.one')).toBe('x'.repeat(300));
    s.set('shared.rooms', 'k'.repeat(200));
    expect(s.get('shared.rooms')).toBe('k'.repeat(200));
    expect(s.get('shared.cache.two')).toBeDefined();
    s.set('settings', 'z'.repeat(5000));
    expect(s.get('settings')).toBeUndefined();
    expect(s.get('shared.rooms')).toBe('k'.repeat(200));
  });
});

describe('song summaries give way first when storage is full', () => {
  const KEY = 'fretline.songSummaries';
  function full() {
    const storage = new FakeStorage();
    const s = new LocalStore('fretline.', storage);
    s.set('shared.cache.one', 'x'.repeat(300));
    s.set('songSummaries', 'x'.repeat(300));
    storage.limit = 700;
    return { storage, s };
  }

  test('to settings, before the offline copies of shared songs do', () => {
    const { storage, s } = full();
    s.set('settings', 'z'.repeat(200));
    expect(s.get('settings')).toBe('z'.repeat(200));
    expect(storage.getItem(KEY)).toBeNull();
    expect(s.get('shared.cache.one')).toBeDefined();
  });

  test('to an offline copy too', () => {
    const { storage, s } = full();
    s.set('shared.cache.one', 'y'.repeat(500));
    expect(s.get('shared.cache.one')).toBe('y'.repeat(500));
    expect(storage.getItem(KEY)).toBeNull();
  });

  test('to practice logs', async () => {
    const { storage } = full();
    const stats = new BrowserStats(storage);
    await stats.append('song', 'l'.repeat(200) + '\n');
    expect((await stats.read('song')).length).toBe(201);
    expect(storage.getItem(KEY)).toBeNull();
    // With nothing left to give way it fails, as before.
    expect(stats.append('song', 'l'.repeat(900))).rejects.toThrow('full');
  });

  test('to the sign-in token', async () => {
    const { storage } = full();
    const tokens = new LocalTokens(storage);
    await tokens.set('session', 't'.repeat(200));
    expect(await tokens.get('session')).toBe('t'.repeat(200));
    expect(storage.getItem(KEY)).toBeNull();
  });

  test('and never push anything out themselves', () => {
    const { storage, s } = full();
    s.set('songSummaries', 'x'.repeat(5000));
    expect(s.get('shared.cache.one')).toBeDefined();
    expect(storage.getItem(KEY)).toBe(JSON.stringify('x'.repeat(300)));
  });
});

describe('mergeViewState loop', () => {
  test('a reversed loop is reordered', () => {
    expect(mergeViewState({ loop: { firstBar: 7, lastBar: 3, enabled: true } }).loop).toEqual({ firstBar: 3, lastBar: 7, enabled: true });
  });
  test('negative bars drop the loop', () => {
    expect(mergeViewState({ loop: { firstBar: -1, lastBar: 3 } }).loop).toBeUndefined();
  });
  test('enabled must be literally true', () => {
    expect(mergeViewState({ loop: { firstBar: 0, lastBar: 0, enabled: 'yes' } }).loop?.enabled).toBe(false);
  });
  test('volume is clamped and non-numbers dropped', () => {
    expect(mergeViewState({ volume: { 0: 3, 1: -1, 2: 'x', 3: 0.5 } }).volume).toEqual({ 0: 1.5, 1: 0, 3: 0.5 });
  });
});

describe('practice stats backends', () => {
  const ev = (t: string) => ({ t, e: 'session_start', rev: 1 }) as const;

  test('toLines writes one JSON object per line', () => {
    expect(toLines([ev('a'), ev('b')])).toBe('{"t":"a","e":"session_start","rev":1}\n{"t":"b","e":"session_start","rev":1}\n');
    expect(toLines([])).toBe('');
  });

  test('BrowserStats appends per song in storage', async () => {
    const storage = new FakeStorage();
    const s = new BrowserStats(storage, 'x.');
    expect(await s.read('song')).toBe('');
    await s.append('song', 'a\n');
    await s.append('song', 'b\n');
    await s.append('other', 'c\n');
    expect(await s.read('song')).toBe('a\nb\n');
    expect(storage.getItem('x.other')).toBe('c\n');
  });

  test('StatsWriter keeps order across slow appends and survives a failed one', async () => {
    const order: string[] = [];
    let fail = true;
    class Slow extends MemoryStats {
      override async append(id: string, text: string) {
        await new Promise((r) => setTimeout(r, text.includes('"a"') ? 20 : 0));
        if (fail) {
          fail = false;
          throw new Error('disk full');
        }
        order.push(text);
        return super.append(id, text);
      }
    }
    const slow = new Slow();
    const errors: unknown[] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => errors.push(a);
    try {
      const w = new StatsWriter(slow);
      w.write('s', [ev('lost')]);
      w.write('s', [ev('a')]);
      w.write('s', [ev('b')]);
      expect((await w.read('s')).log).toBe(toLines([ev('a'), ev('b')]));
    } finally {
      console.error = orig;
    }
    expect(errors).toHaveLength(1);
    expect(order).toHaveLength(2);
  });
});

describe('applyThemeCss', () => {
  test('sets data-theme, color-scheme and one kebab-case variable per token', () => {
    const props = new Map<string, string>();
    const root = {
      dataset: {} as Record<string, string>,
      style: { setProperty: (k: string, v: string) => props.set(k, v), colorScheme: '' },
    };
    applyThemeCss('light', root as unknown as HTMLElement);
    expect(root.dataset.theme).toBe('light');
    expect(root.style.colorScheme).toBe('light');
    // Every token, and the parts' colours as fills and as lines.
    expect(props.size).toBe(Object.keys(THEMES.light).length + 2 * Object.keys(PART_COLORS.light).length);
    expect(props.get('--wash-loop')).toBe(THEMES.light.washLoop);
    expect(props.get('--part-blue')).toBe(PART_COLORS.light.blue);
    expect(props.get('--part-line-blue')).toBe(PART_LINES.light.blue);
    expect(props.get('--page')).toBe(THEMES.light.page);
  });
});

describe('PlaybackClock getters', () => {
  test('report play state and speed', () => {
    let t = 0;
    const c = new PlaybackClock(() => t);
    expect(c.isPlaying).toBe(false);
    expect(c.playbackSpeed).toBe(1);
    c.setSpeed(0.5);
    c.setPlaying(true);
    expect(c.isPlaying).toBe(true);
    expect(c.playbackSpeed).toBe(0.5);
    t = 1000;
    expect(c.now()).toBeCloseTo(500);
  });
});

describe('mergeViewState mix', () => {
  test('keeps pans, reverb sends and the song reverb in range', () => {
    const v = mergeViewState({ pan: { 0: -0.5, 1: 3, x: 1 }, reverbSend: { 2: 0.25, 3: -1 }, reverb: 1.4 });
    expect(v.pan).toEqual({ 0: -0.5, 1: 1 });
    expect(v.reverbSend).toEqual({ 2: 0.25, 3: 0 });
    expect(v.reverb).toBe(1);
    expect(mergeViewState({ pan: 'left', reverb: 'x' })).toEqual({});
  });
});
