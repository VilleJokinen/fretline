/**
 * The recording-input part of Report a problem (docs/30): every input device and what it offers,
 * the input and format Fretline chose, its calibration, and the input's last faults. Audio
 * hardware is most of what support hears about, and most of it can be answered from this.
 *
 * Personal data: device ids are left out (Windows puts machine-unique GUIDs in them), and device
 * names lose the owner's name that Bluetooth and phone mics carry ("Ville's AirPods").
 */
import type { DeviceReport, InputDevice, InputFault, OpenedInput } from '../recording/backend.ts';
import type { CalibrationRecord, InputChannel } from '../settings/settings.ts';

export interface InputReport {
  /** Full device list with formats (desktop), or null where only the plain list is known (browser). */
  devices: DeviceReport[] | null;
  /** The plain device list, used when `devices` is null. */
  listed: InputDevice[];
  input: OpenedInput | null;
  inputError: string | null;
  /** The channel setting: mixed or an input number. */
  channel: InputChannel;
  /** A device is saved in settings (as opposed to "system default"). */
  savedDevice: boolean;
  /** The saved device wasn't found, so another one is open. */
  fellBack: boolean;
  offsetMs: number;
  calibration: CalibrationRecord | null;
  /** Newest last, as the recorder logs them. */
  faults: InputFault[];
  /** Takes on disk waiting to be recovered. */
  spools: number;
  /** Recorder clock now (ms), to show faults as "12 s ago". */
  nowMs: number | null;
}

const MAX_DEVICES = 12;
const MAX_FAULTS = 8;

/**
 * A device name without its owner's name: "Ville's AirPods" → "<name>'s AirPods",
 * "iPhone de Marie" → "iPhone de <name>". Interface and driver names are left alone.
 */
export function anonymizeDeviceName(name: string): string {
  return (
    name
      // At the start or after "(" or a quote, a first and last name may come before the possessive.
      .replace(/(^|[(“"])(?:\p{Lu}[\p{L}-]*\s)?\p{Lu}[\p{L}-]*['’]s?(?=\s)/gu, "$1<name>'s")
      .replace(/(\s)\p{Lu}[\p{L}-]*['’]s(?=\s)/gu, "$1<name>'s")
      .replace(/\b(de|di|da|von|van|du)\s+\p{Lu}[\p{L}-]+/gu, '$1 <name>')
  );
}

const fmtRate = (min: number, max: number) => (min === max ? `${min}` : `${min}–${max}`);

function channelText(channel: InputChannel, input: OpenedInput | null): string {
  if (channel === 'mix') return 'all inputs mixed';
  const used = input?.channel;
  const note =
    input && used !== undefined && used !== null && used + 1 !== channel ? ` (device has ${input.channels}; using input ${used + 1})` : '';
  return `input ${channel}${note}`;
}

function ago(atMs: number, nowMs: number | null): string {
  if (nowMs === null) return '';
  const s = Math.max(0, Math.round((nowMs - atMs) / 1000));
  return s < 120 ? `${s} s ago` : s < 7200 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
}

export function inputReportLines(r: InputReport): string[] {
  const out: string[] = [];
  const i = r.input;
  if (i) {
    out.push(
      `open: ${anonymizeDeviceName(i.name)}, ${i.sampleRate} Hz, ${i.channels} ch${i.format ? `, ${i.format}` : ''}${i.fallback ? ' (not the device default format)' : ''}`,
    );
  } else out.push(`open: none${r.inputError ? '' : ' (Tracks → Input… not opened yet)'}`);
  if (r.inputError) out.push(`error: ${anonymizeDeviceName(r.inputError)}`);
  out.push(
    `device setting: ${r.savedDevice ? (r.fellBack ? 'a saved device that is missing (default open instead)' : 'a saved device') : 'system default'}, channel: ${channelText(r.channel, i)}`,
  );
  const cal = r.calibration;
  out.push(
    `offset: ${r.offsetMs} ms, ${cal ? `calibrated ${cal.at.slice(0, 10)} (${cal.offsetMs} ms, spread ${cal.spreadMs} ms, ${cal.used}/${cal.total} clicks)` : 'not calibrated'}`,
  );
  if (r.spools > 0) out.push(`takes waiting to be recovered: ${r.spools}`);

  const faults = r.faults.slice(-MAX_FAULTS).reverse();
  out.push(faults.length ? 'input faults (newest first):' : 'input faults: none');
  for (const f of faults) {
    const when = ago(f.atMs, r.nowMs);
    out.push(`  ${f.kind}${when ? ` ${when}` : ''}: ${anonymizeDeviceName(f.message)}`);
  }

  if (r.devices) {
    out.push(`devices (${r.devices.length}):`);
    for (const d of r.devices.slice(0, MAX_DEVICES)) {
      const buffer = d.buffer ? `, buffer ${d.buffer[0]}–${d.buffer[1]}` : '';
      out.push(`  ${d.isDefault ? '* ' : ''}${anonymizeDeviceName(d.name)}: default ${d.default}${buffer}`);
      const formats = d.formats.map((f) => `${f.channels} ch ${f.format} ${fmtRate(f.minRate, f.maxRate)}`);
      if (formats.length) out.push(`      supports ${formats.join('; ')}${d.more ? `; +${d.more} more` : ''}`);
    }
    if (r.devices.length > MAX_DEVICES) out.push(`  +${r.devices.length - MAX_DEVICES} more`);
  } else {
    out.push(`devices (${r.listed.length}):`);
    for (const d of r.listed.slice(0, MAX_DEVICES)) out.push(`  ${d.isDefault ? '* ' : ''}${anonymizeDeviceName(d.name)}`);
  }
  return out;
}
