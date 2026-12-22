/**
 * Crash capture and the Report a problem text (docs/30). JS errors, unhandled rejections and
 * console.error/warn are scrubbed and kept: on desktop in `logs/app.log` through the Rust shell
 * (which also keeps Rust panics in `logs/crash.log`), in the browser in memory plus the last 50
 * errors in localStorage. Nothing here sends anything anywhere: the user copies or mails the report.
 */
import { anonymizeDeviceName } from './inputReport.ts';
import { version as APP_VERSION } from '../../package.json';
import type { OpenedInput } from '../recording/backend.ts';
import { scrub } from './scrub.ts';
import { PRODUCT_NAME } from '../product.ts';

export { APP_VERSION };

export type LogLevel = 'error' | 'warn' | 'info';

export interface Crash {
  atMs: number;
  version: string;
  text: string;
}

/** What the Rust shell knows (diag.rs `diag_read`). */
export interface DesktopSnapshot {
  lines: string[];
  crashes: Crash[];
  audioHost: string;
  os: string;
  arch: string;
}

/** The desktop app's side of diagnostics (platform/tauri.ts). Absent in the browser build. */
export interface DiagnosticsBackend {
  log(level: LogLevel, message: string): void;
  read(): Promise<DesktopSnapshot>;
  revealLogs(): Promise<void>;
  openMail(url: string): Promise<void>;
}

const RING = 200;
const STORE_KEY = 'fretline.diag';
const STORED = 50;
/** At most this many lines a minute go to disk or localStorage, so a loop of errors can't flood them. */
const PER_MINUTE = 60;

const ring: string[] = [];
let backend: DiagnosticsBackend | null = null;
let minute = 0;
let inMinute = 0;

export function setDiagnosticsBackend(b: DiagnosticsBackend | null): void {
  backend = b;
}

export function diagnosticsBackend(): DiagnosticsBackend | null {
  return backend;
}

/** The text of an error, stack trimmed to 20 frames. Objects that aren't errors are not dumped (they might hold song data). */
export function errorText(e: unknown): string {
  if (e instanceof Error) {
    const head = `${e.name}: ${e.message}`;
    const stack = (e.stack ?? '').split('\n');
    const frames = (stack[0]?.includes(e.message) ? stack.slice(1) : stack).filter((l) => l.trim()).slice(0, 20);
    return [head, ...frames].join('\n');
  }
  if (typeof e === 'string') return e;
  if (typeof e === 'number' || typeof e === 'boolean' || e == null) return String(e);
  return `[${Object.prototype.toString.call(e).slice(8, -1)}]`;
}

/** Keep one scrubbed line. */
export function logLine(level: LogLevel, message: string, now = Date.now()): void {
  const text = scrub(message);
  const line = `${new Date(now).toISOString()} ${level.toUpperCase()} ${text}`;
  ring.push(line);
  if (ring.length > RING) ring.splice(0, ring.length - RING);
  const m = Math.floor(now / 60_000);
  if (m !== minute) [minute, inMinute] = [m, 0];
  if (++inMinute > PER_MINUTE) return;
  if (backend) backend.log(level, text);
  // Same text as the ring's line, so the report can drop this run's duplicates.
  else if (level === 'error') storeError(line);
}

function storeError(line: string): void {
  try {
    const kept = storedErrors();
    kept.push(line);
    localStorage.setItem(STORE_KEY, JSON.stringify(kept.slice(-STORED)));
  } catch {
    // Storage full or unavailable: the in-memory ring still has it.
  }
}

/** Errors kept in the browser across reloads (browser build), oldest first. */
export function storedErrors(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** This run's lines, oldest first. */
export function recentLines(): string[] {
  return [...ring];
}

let installed = false;

/** Listen for uncaught errors and copy console.error/warn. Call once, before the app mounts. */
export function installCapture(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (e) => {
    const where = e.filename ? ` (${e.filename}:${e.lineno}:${e.colno})` : '';
    logLine('error', `Uncaught ${errorText(e.error ?? e.message)}${where}`);
  });
  window.addEventListener('unhandledrejection', (e) => logLine('error', `Unhandled rejection: ${errorText(e.reason)}`));
  let busy = false;
  for (const level of ['error', 'warn'] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      if (busy) return;
      busy = true;
      try {
        logLine(level, args.map(errorText).join(' '));
      } finally {
        busy = false;
      }
    };
  }
}

// ── The report ────────────────────────────────────────────────────────────

/** Browser and engine from a user agent string, e.g. `Edge/WebView2 131.0.2903.86`. */
export function describeUserAgent(ua: string): string {
  const pick = (re: RegExp) => re.exec(ua)?.[1];
  const edge = pick(/Edg\/([\d.]+)/);
  if (edge) return `Edge/WebView2 ${edge}`;
  const firefox = pick(/Firefox\/([\d.]+)/);
  if (firefox) return `Firefox ${firefox}`;
  const chrome = pick(/Chrome\/([\d.]+)/);
  if (chrome) return `Chrome ${chrome}`;
  const safari = pick(/Version\/([\d.]+).*Safari/);
  if (safari) return `Safari ${safari}`;
  return 'unknown browser';
}

/** Windows 10 and 11 both say "Windows NT 10.0"; Client Hints' platformVersion tells them apart (13+ is 11). */
export function describeOs(platform: string, platformVersion?: string): string {
  const major = Number(platformVersion?.split('.')[0]);
  if (/win/i.test(platform)) {
    if (!platformVersion || !Number.isFinite(major)) return 'Windows';
    return `Windows ${major >= 13 ? 11 : 10} (${platformVersion})`;
  }
  if (/mac/i.test(platform)) return platformVersion ? `macOS ${platformVersion}` : 'macOS';
  if (/linux|x11/i.test(platform)) return 'Linux';
  return platform || 'unknown OS';
}

export interface ReportInput {
  description: string;
  version: string;
  build: 'desktop' | 'web';
  os: string;
  browser: string;
  now: Date;
  audio: string[];
  /** Recording input: devices, formats, chosen config, faults (support/inputReport.ts). */
  recording?: string[];
  settings: string[];
  crashes: Crash[];
  /** Recent errors, newest first. */
  errors: string[];
  /** Recent log lines, oldest first. */
  log: string[];
}

const MAX_ERRORS = 10;
const MAX_LOG = 40;
const MAX_CRASH_LINES = 25;

/** The report text. Everything is scrubbed again here, the user's own description included. */
export function buildReport(r: ReportInput): string {
  const out = [
    `${PRODUCT_NAME} problem report`,
    `App: ${r.version} ${r.build} (${r.os}, ${r.browser})`,
    `Time: ${r.now.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    '',
    'What happened:',
    r.description.trim() || '(not described)',
    '',
    'Audio:',
    ...r.audio.map((l) => `  ${l}`),
    ...(r.recording?.length ? ['', 'Recording input:', ...r.recording.map((l) => `  ${l}`)] : []),
    '',
    'Settings:',
    ...r.settings.map((l) => `  ${l}`),
  ];
  const last = r.crashes.at(-1);
  if (last) {
    const when = new Date(last.atMs).toISOString().slice(0, 16).replace('T', ' ');
    const more = r.crashes.length > 1 ? ` (${r.crashes.length} kept)` : '';
    out.push('', `Last crash: ${when} UTC, version ${last.version}${more}`, ...last.text.split('\n').slice(0, MAX_CRASH_LINES));
  }
  out.push('', `Recent errors (newest first):`, ...(r.errors.length ? r.errors.slice(0, MAX_ERRORS) : ['(none)']));
  out.push('', `Recent log:`, ...(r.log.length ? r.log.slice(-MAX_LOG) : ['(empty)']));
  return scrub(out.join('\n'));
}

const isErrorLine = (l: string) => / (ERROR|PANIC) /.test(l);

/** What the app knows that the report needs. */
export interface ReportContext {
  latencyOffsetMs: number;
  inputChannel: string;
  input: OpenedInput | null;
  inputError: string | null;
  soundPack: boolean;
  signedIn: boolean;
  /** Lines from inputReportLines, when the build can record. */
  recording?: string[];
}

interface UaData {
  platform?: string;
  getHighEntropyValues?(hints: string[]): Promise<{ platform?: string; platformVersion?: string; architecture?: string; bitness?: string }>;
}

async function outputInfo(): Promise<string> {
  if (typeof AudioContext === 'undefined') return 'output: no Web Audio';
  const ctx = new AudioContext();
  try {
    const ms = (s: number | undefined) => (s === undefined ? '?' : `${Math.round(s * 1000)} ms`);
    return `output: ${ctx.sampleRate} Hz, base latency ${ms(ctx.baseLatency)}, output latency ${ms(ctx.outputLatency)}`;
  } finally {
    void ctx.close();
  }
}

/** Gather everything for the report (the user still reads and edits it before it goes anywhere). */
export async function collectReport(ctx: ReportContext, description: string): Promise<string> {
  const snap = await backend?.read().catch((e: unknown) => {
    logLine('warn', `reading the logs failed: ${errorText(e)}`);
    return null;
  });
  const uaData = (navigator as Navigator & { userAgentData?: UaData }).userAgentData;
  const hints = await uaData?.getHighEntropyValues?.(['platform', 'platformVersion', 'architecture', 'bitness']).catch(() => undefined);
  const platform = hints?.platform ?? uaData?.platform ?? navigator.platform;
  const arch = snap?.arch ?? (hints?.architecture ? `${hints.architecture}${hints.bitness ? `-${hints.bitness}` : ''}` : '');
  const os = [describeOs(platform, hints?.platformVersion), arch].filter(Boolean).join(', ');

  const i = ctx.input;
  const input = i
    ? `input: ${anonymizeDeviceName(i.name)}${snap ? ` (${snap.audioHost})` : ''}, ${i.sampleRate} Hz, ${i.channels} ch${i.format ? `, ${i.format}` : ''}`
    : `input: not open${snap ? ` (${snap.audioHost})` : ''}`;
  const audio = [
    input,
    ...(i?.details ? [`  ${i.details}`] : []),
    ...(ctx.inputError ? [`input error: ${ctx.inputError}`] : []),
    await outputInfo(),
  ];
  const settings = [
    `latency offset: ${ctx.latencyOffsetMs} ms, input channel: ${ctx.inputChannel}`,
    `sound pack: ${ctx.soundPack ? 'installed' : 'not installed'}, signed in: ${ctx.signedIn ? 'yes' : 'no'}`,
  ];
  const log = snap ? snap.lines : recentLines();
  const errors = snap
    ? log.filter(isErrorLine).reverse()
    : [...new Set([...storedErrors(), ...recentLines().filter(isErrorLine)])].reverse();
  return buildReport({
    description,
    version: APP_VERSION,
    build: backend ? 'desktop' : 'web',
    os,
    browser: describeUserAgent(navigator.userAgent),
    now: new Date(),
    audio,
    ...(ctx.recording ? { recording: ctx.recording } : {}),
    settings,
    crashes: snap?.crashes ?? [],
    errors,
    log,
  });
}

/** `mailto:` that fits Windows mail handlers (~2 000 characters); longer reports ask for a paste. */
export function mailtoLink(to: string, report: string, description: string, version = APP_VERSION, limit = 1900): string {
  const short = `${scrub(description.trim()) || '(describe the problem here)'}\n\nThe full report is on your clipboard: paste it here.`;
  return mailto(to, `Problem report: ${PRODUCT_NAME} ${version}`, report, short, limit);
}

/** A `mailto:` link with `body`, or with `short` when the link would be longer than `limit`. */
export function mailto(to: string, subject: string, body: string, short: string, limit = 1900): string {
  const link = (text: string) => `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
  const full = link(body);
  return full.length <= limit ? full : link(short);
}

const SEEN_KEY = 'fretline.lastCrashSeen';

/** The newest crash not offered yet, if any; marks it offered. Desktop only. */
export async function newCrashSinceLastRun(): Promise<Crash | null> {
  if (!backend) return null;
  const snap = await backend.read().catch(() => null);
  const last = snap?.crashes.at(-1);
  if (!last) return null;
  const seen = Number(localStorage.getItem(SEEN_KEY) ?? 0);
  if (last.atMs <= seen) return null;
  localStorage.setItem(SEEN_KEY, String(last.atMs));
  return last;
}
