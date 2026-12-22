/**
 * When the audio input fails (docs/16#when-the-input-fails): what the recorder reported, in words
 * a guitarist can act on, and how to find the saved input again when its id or name changed.
 */
import type { InputDevice, InputFault, InputFaultKind, OpenedInput } from './backend.ts';
import type { InputChannel } from '../settings/settings.ts';
import { PRODUCT_NAME } from '../product.ts';

const KINDS: readonly InputFaultKind[] = [
  'deviceLost',
  'busy',
  'invalidated',
  'stalled',
  'resumed',
  'permission',
  'glitch',
  'notice',
  'other',
];

/** The recorder's open errors read `"<kind>: <message>"` (recorder.rs `open_error`); anything else is `other`. */
export function parseRecorderError(e: unknown): { kind: InputFaultKind; message: string } {
  const text = e instanceof Error ? e.message : String(e);
  const m = /^([a-zA-Z]+): ([\s\S]*)$/.exec(text);
  if (m && (KINDS as readonly string[]).includes(m[1]!)) return { kind: m[1] as InputFaultKind, message: m[2]! };
  return { kind: 'other', message: text };
}

/** A fault event from either backend: the desktop sends objects, older code paths plain strings. */
export function toFault(x: unknown): InputFault {
  if (x && typeof x === 'object' && 'kind' in x && 'message' in x) {
    const f = x as { kind: unknown; message: unknown; atMs?: unknown };
    const kind = (KINDS as readonly string[]).includes(String(f.kind)) ? (f.kind as InputFaultKind) : 'other';
    return { kind, message: String(f.message), atMs: typeof f.atMs === 'number' ? f.atMs : 0 };
  }
  return { kind: 'other', message: String(x), atMs: 0 };
}

/** A fault that ends the input: the stream is gone or must be rebuilt. */
export const isFatal = (k: InputFaultKind): boolean =>
  k === 'deviceLost' || k === 'busy' || k === 'invalidated' || k === 'stalled' || k === 'permission';

/** What happened and what to do, for the panel. `device` is the input's name when known. */
export function describeFault(kind: InputFaultKind, message: string, device?: string | null): string {
  const it = device ? `“${device}”` : 'The input';
  const its = device ? `“${device}”` : 'the input';
  switch (kind) {
    case 'deviceLost':
      return `${it} was disconnected or switched off. Plug it back in: ${PRODUCT_NAME} reconnects by itself.`;
    case 'busy':
      return `Another app is using ${its} exclusively (a DAW, a call, a game). Close it, or in Windows Sound settings → the device → Advanced, turn off “Allow applications to take exclusive control”. ${PRODUCT_NAME} keeps trying.`;
    case 'invalidated':
      return `Windows reset ${its} (the default device changed, or its format was changed in Sound settings). Reconnecting…`;
    case 'stalled':
      return `${it} stopped sending audio. Check the cable and the USB hub; a Bluetooth headset may have switched to call mode. ${PRODUCT_NAME} reconnects when it can.`;
    case 'permission':
      return 'Windows blocks microphone access for desktop apps. Turn on Settings → Privacy & security → Microphone → “Let desktop apps access your microphone”, then reopen the panel.';
    case 'resumed':
      return `${it} is sending audio again.`;
    default:
      return message;
  }
}

/** Device names Windows numbers per USB port or session: "Microphone (2- Zoom G2X Four)", "Zoom G2X Four (2)". */
export function normalizeDeviceName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\(\s*\d+\s*-\s*/g, '(')
    .replace(/^\d+\s*-\s*/, '')
    .replace(/\s*\(\d+\)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Find the saved input in the current list. By id first (stable on one machine); when the id is
 * gone (another USB port can give the device a new id) by name, ignoring Windows' numbering; a
 * name that matches more than one device is not trusted.
 */
export function resolveDevice(
  saved: { id: string | null; name: string | null },
  devices: readonly InputDevice[],
): { id: string | null; how: 'default' | 'id' | 'name' | 'missing' } {
  if (!saved.id) return { id: null, how: 'default' };
  if (devices.some((d) => d.id === saved.id)) return { id: saved.id, how: 'id' };
  if (saved.name) {
    const want = normalizeDeviceName(saved.name);
    const hits = devices.filter((d) => normalizeDeviceName(d.name) === want);
    if (hits.length === 1) return { id: hits[0]!.id, how: 'name' };
  }
  return { id: null, how: 'missing' };
}

/** Warnings about an input that opens but will record badly. */
export function inputWarnings(input: OpenedInput | null, asked: InputChannel): string[] {
  if (!input) return [];
  const out: string[] = [];
  if (/hands-?free|headset|\bAG Audio\b|bluetooth/i.test(input.name) && input.sampleRate > 0 && input.sampleRate <= 16_000)
    out.push(
      `“${input.name}” is a Bluetooth headset microphone (${input.sampleRate / 1000} kHz). Using it switches the headphones to call quality. Record through a USB interface or a wired input instead.`,
    );
  else if (input.sampleRate > 0 && input.sampleRate < 32_000)
    out.push(
      `The input runs at ${input.sampleRate / 1000} kHz, which loses the top of the guitar's sound. Set it to 48 kHz in Windows Sound settings if it allows.`,
    );
  const wanted = asked === 'mix' ? null : asked - 1;
  if (wanted !== null && input.channel !== undefined && input.channel !== wanted && input.channels > 0)
    out.push(
      input.channels === 1
        ? 'This input has one channel, so that one is recorded.'
        : `This input has ${input.channels} channels, so input ${wanted + 1} isn't there; the channels are mixed.`,
    );
  return out;
}
