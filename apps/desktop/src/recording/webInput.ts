/** Opening the browser's audio input: constraint fallbacks and readable errors. */
import type { InputFaultKind } from './backend.ts';

type GetUserMedia = (c: MediaStreamConstraints) => Promise<MediaStream>;

const name = (e: unknown): string => (e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : '');

/**
 * getUserMedia with a ladder of looser constraints. A saved device id that no longer exists
 * (NotFoundError / OverconstrainedError) falls back to the default input; the signal-processing
 * flags are only ever preferences, so they can't make a call fail. `fellBack` says the wanted
 * device was not the one opened.
 */
export async function openStream(gum: GetUserMedia, device: string | null): Promise<{ stream: MediaStream; fellBack: boolean }> {
  const base: MediaTrackConstraints = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: { ideal: 2 },
  };
  const ladder: { audio: MediaTrackConstraints | true; fellBack: boolean }[] = [];
  const wanted = !!device && device !== 'default';
  if (wanted) ladder.push({ audio: { ...base, deviceId: { exact: device! } }, fellBack: false });
  ladder.push({ audio: base, fellBack: wanted }, { audio: true, fellBack: wanted });
  let last: unknown;
  for (const step of ladder) {
    try {
      return { stream: await gum({ audio: step.audio }), fellBack: step.fellBack };
    } catch (e) {
      last = e;
      if (name(e) !== 'NotFoundError' && name(e) !== 'OverconstrainedError') throw e;
    }
  }
  throw last;
}

/** A message with a next step instead of the browser's raw DOMException text. */
export function describeInputError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  switch (name(e)) {
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No audio input was found. Plug in or switch on your interface or microphone, check that the browser and the operating system are allowed to use it (privacy settings), then try again.';
    case 'NotAllowedError':
    case 'SecurityError':
      return 'The browser blocked microphone access. Allow it from the icon beside the address (or in the site settings), then try again.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The input is in use by another app or can’t be started. Close other programs that use it (a DAW, a call, another tab), then try again.';
    default:
      return raw;
  }
}

/** The same for the recorder's own words: what kind of failure it is. */
export function inputFaultOf(e: unknown): InputFaultKind {
  switch (name(e)) {
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'deviceLost';
    case 'NotAllowedError':
    case 'SecurityError':
      return 'permission';
    case 'NotReadableError':
    case 'AbortError':
      return 'busy';
    default:
      return 'other';
  }
}
