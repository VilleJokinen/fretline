import { afterEach, describe, expect, test } from 'bun:test';
import { PRODUCT_NAME } from '../../../product-name.ts';
import {
  buildReport,
  describeOs,
  describeUserAgent,
  errorText,
  logLine,
  mailtoLink,
  recentLines,
  setDiagnosticsBackend,
  type LogLevel,
  type ReportInput,
} from '../src/support/diagnostics.ts';

const base: ReportInput = {
  description: 'The input meter stays at zero.',
  version: '0.14.0',
  build: 'desktop',
  os: 'Windows 11 (15.0.0), x86_64',
  browser: 'Edge/WebView2 131.0.2903.86',
  now: new Date(Date.UTC(2026, 11, 21, 14, 2)),
  audio: ['input: Focusrite USB (WASAPI), 48000 Hz, 2 ch, f32'],
  settings: ['latency offset: 35 ms, input channel: mix'],
  crashes: [],
  errors: [],
  log: [],
};

describe('buildReport', () => {
  test('has the app, audio and settings', () => {
    const r = buildReport(base);
    expect(r).toContain('App: 0.14.0 desktop (Windows 11 (15.0.0), x86_64, Edge/WebView2 131.0.2903.86)');
    expect(r).toContain('Time: 2026-12-21 14:02 UTC');
    expect(r).toContain('  input: Focusrite USB (WASAPI), 48000 Hz, 2 ch, f32');
    expect(r).toContain('Recent errors (newest first):\n(none)');
  });

  test('scrubs everything, the description included', () => {
    const r = buildReport({
      ...base,
      description: 'mail me at me@mail.test, file C:\\Users\\Ville Jokinen\\x.gp5',
      errors: ['ERROR fetch failed ?token=abc&x=1'],
      log: ['INFO joined room 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'],
      crashes: [{ atMs: 0, version: '0.13.0', text: 'panicked at C:\\Users\\ville\\.cargo\\x.rs:1:1: Bearer abcdef123' }],
    });
    for (const leaked of ['me@mail.test', 'Ville Jokinen', 'abc&', '0123456789abcdef0123', 'ville\\', 'abcdef123'])
      expect(r).not.toContain(leaked);
    expect(r).toContain('<email>');
    expect(r).toContain('C:\\Users\\<user>\\x.gp5');
    expect(r).toContain('Last crash: 1970-01-01 00:00 UTC, version 0.13.0');
  });

  test('keeps the newest 10 errors and the last 40 log lines', () => {
    const r = buildReport({
      ...base,
      errors: Array.from({ length: 15 }, (_, i) => `err ${i}`),
      log: Array.from({ length: 60 }, (_, i) => `line ${i}`),
    });
    expect(r).toContain('err 9');
    expect(r).not.toContain('err 10');
    expect(r).toContain('line 59');
    expect(r).toContain('line 20');
    expect(r).not.toContain('line 19\n');
  });
});

describe('user agent and OS', () => {
  test('browsers', () => {
    expect(
      describeUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.86',
      ),
    ).toBe('Edge/WebView2 131.0.2903.86');
    expect(describeUserAgent('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0')).toBe('Firefox 133.0');
    expect(
      describeUserAgent(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
      ),
    ).toBe('Safari 18.2');
  });
  test('Windows 10 and 11', () => {
    expect(describeOs('Windows', '15.0.0')).toBe('Windows 11 (15.0.0)');
    expect(describeOs('Windows', '10.0.0')).toBe('Windows 10 (10.0.0)');
    expect(describeOs('Win32')).toBe('Windows');
    expect(describeOs('Linux x86_64')).toBe('Linux');
  });
});

describe('mailtoLink', () => {
  test('short reports go in the body', () => {
    const l = mailtoLink('support@example.invalid', 'report text', 'desc', '0.14.0');
    expect(l).toStartWith(`mailto:support@example.invalid?subject=${encodeURIComponent(`Problem report: ${PRODUCT_NAME} 0.14.0`)}&body=`);
    expect(decodeURIComponent(l.split('body=')[1]!)).toBe('report text');
  });
  test('long reports ask for a paste', () => {
    const body = decodeURIComponent(mailtoLink('a@b.invalid', 'x'.repeat(5000), 'It crashed, write to me@mail.test').split('body=')[1]!);
    expect(body).toContain('paste it here');
    expect(body).toContain('It crashed, write to <email>');
    expect(body).not.toContain('xxxx');
  });
});

describe('capture', () => {
  afterEach(() => setDiagnosticsBackend(null));

  test('errorText trims stacks and never dumps objects', () => {
    const e = new Error('boom');
    expect(errorText(e).split('\n')[0]).toBe('Error: boom');
    expect(errorText({ title: 'My secret song' })).toBe('[Object]');
    expect(errorText('plain')).toBe('plain');
  });

  test('lines are scrubbed, kept in memory and sent to the desktop log, at most 60 a minute', () => {
    const sent: [LogLevel, string][] = [];
    setDiagnosticsBackend({
      log: (l, m) => sent.push([l, m]),
      read: () => Promise.reject(new Error('x')),
      revealLogs: async () => {},
      openMail: async () => {},
    });
    const t = Date.UTC(2026, 0, 1, 10, 0);
    logLine('error', 'failed for me@mail.test', t);
    expect(recentLines().at(-1)).toBe('2026-01-01T10:00:00.000Z ERROR failed for <email>');
    expect(sent[0]).toEqual(['error', 'failed for <email>']);
    for (let i = 0; i < 100; i++) logLine('warn', `w${i}`, t + 1000);
    expect(sent.length).toBe(60);
    logLine('warn', 'next minute', t + 60_000);
    expect(sent.at(-1)).toEqual(['warn', 'next minute']);
    expect(recentLines().length).toBe(102);
  });
});

describe('browser build', () => {
  test('errors kept across reloads match the in-memory lines, so the report lists each once', () => {
    const store = new Map<string, string>();
    const g = globalThis as { localStorage?: unknown };
    const had = g.localStorage;
    g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
    try {
      setDiagnosticsBackend(null);
      logLine('error', 'only once', Date.UTC(2026, 0, 2));
      const kept = JSON.parse(store.get('fretline.diag')!) as string[];
      expect(kept.at(-1)).toBe(recentLines().at(-1)!);
    } finally {
      g.localStorage = had;
    }
  });
});
