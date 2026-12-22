import { describe, expect, test } from 'bun:test';
import { buildReport } from '../src/support/diagnostics.ts';
import { anonymizeDeviceName, inputReportLines, type InputReport } from '../src/support/inputReport.ts';

const g2x = {
  name: 'Line 6 G2X Four',
  isDefault: false,
  default: '48000 Hz, 2 ch, i24',
  buffer: [64, 2048] as [number, number],
  formats: [
    { channels: 2, minRate: 44100, maxRate: 96000, format: 'i24' },
    { channels: 1, minRate: 48000, maxRate: 48000, format: 'f32' },
  ],
  more: 0,
};

const base: InputReport = {
  devices: [
    { name: "Headset (Ville's AirPods)", isDefault: true, default: '16000 Hz, 1 ch, f32', buffer: null, formats: [], more: 0 },
    g2x,
  ],
  listed: [],
  input: {
    id: 'wasapi:{0.0.1.00000000}.{6f1c-guid}',
    name: 'Line 6 G2X Four',
    sampleRate: 48000,
    channels: 2,
    format: 'i24',
    channel: 1,
    fallback: false,
  },
  inputError: null,
  channel: 2,
  savedDevice: true,
  fellBack: false,
  offsetMs: -12.4,
  calibration: { offsetMs: -12.4, spreadMs: 0.3, used: 10, total: 10, at: '2026-12-20T18:03:11.000Z' },
  faults: [
    { kind: 'glitch', message: 'audio dropped out (xrun)', atMs: 1000 },
    { kind: 'deviceLost', message: 'The requested device is no longer available', atMs: 50_000 },
  ],
  spools: 0,
  nowMs: 62_000,
};

describe('anonymizeDeviceName', () => {
  test('drops owner names from Bluetooth and phone devices', () => {
    expect(anonymizeDeviceName("Headset (Ville's AirPods)")).toBe("Headset (<name>'s AirPods)");
    expect(anonymizeDeviceName('Microphone (Ville Jokinen’s AirPods Pro)')).toBe("Microphone (<name>'s AirPods Pro)");
    expect(anonymizeDeviceName("Anna's iPhone Microphone")).toBe("<name>'s iPhone Microphone");
    expect(anonymizeDeviceName("Chris' Headset")).toBe("<name>'s Headset");
    expect(anonymizeDeviceName('iPhone de Marie Microphone')).toBe('iPhone de <name> Microphone');
    expect(anonymizeDeviceName("“Ville's AirPods” was disconnected")).toBe("“<name>'s AirPods” was disconnected");
  });

  test('leaves interface and driver names alone', () => {
    for (const n of [
      'Line 6 G2X Four',
      'Microphone (2- Focusrite USB Audio)',
      'Headset (WH-1000XM4 Hands-Free AG Audio)',
      'Microphone (Realtek(R) Audio)',
      'IN 1-2 (BEHRINGER UMC 204HD 192k)',
    ])
      expect(anonymizeDeviceName(n)).toBe(n);
  });
});

describe('inputReportLines', () => {
  test('lists the chosen config, calibration, faults newest first and every device with its formats', () => {
    const text = inputReportLines(base).join('\n');
    expect(text).toContain('open: Line 6 G2X Four, 48000 Hz, 2 ch, i24');
    expect(text).toContain('device setting: a saved device, channel: input 2');
    expect(text).toContain('offset: -12.4 ms, calibrated 2026-12-20 (-12.4 ms, spread 0.3 ms, 10/10 clicks)');
    expect(text.indexOf('deviceLost 12 s ago')).toBeLessThan(text.indexOf('glitch 61 s ago'));
    expect(text).toContain("* Headset (<name>'s AirPods): default 16000 Hz, 1 ch, f32");
    expect(text).toContain('Line 6 G2X Four: default 48000 Hz, 2 ch, i24, buffer 64–2048');
    expect(text).toContain('supports 2 ch i24 44100–96000; 1 ch f32 48000');
    expect(text).not.toContain('Ville');
    expect(text).not.toContain('guid');
  });

  test('says when the asked input is missing, nothing is open, or the saved device fell back', () => {
    const text = inputReportLines({
      ...base,
      input: null,
      inputError: 'The input is in use by another app',
      channel: 4,
      fellBack: true,
      calibration: null,
      faults: [],
      spools: 2,
    }).join('\n');
    expect(text).toContain('open: none');
    expect(text).toContain('error: The input is in use by another app');
    expect(text).toContain('a saved device that is missing');
    expect(text).toContain('not calibrated');
    expect(text).toContain('input faults: none');
    expect(text).toContain('takes waiting to be recovered: 2');
    const missing = inputReportLines({ ...base, channel: 4, input: { ...base.input!, channel: 1 } }).join('\n');
    expect(missing).toContain('input 4 (device has 2; using input 2)');
  });

  test('the browser lists device names only', () => {
    const text = inputReportLines({
      ...base,
      devices: null,
      listed: [{ id: 'x', name: "Ville's AirPods", isDefault: true, channels: 2, sampleRate: 48000 }],
      nowMs: null,
    }).join('\n');
    expect(text).toContain("devices (1):\n  * <name>'s AirPods");
    expect(text).toContain('deviceLost: The requested');
  });

  test('goes into the report under its own heading', () => {
    const r = buildReport({
      description: '',
      version: '1.0.0',
      build: 'desktop',
      os: 'Windows 11',
      browser: 'WebView2',
      now: new Date(0),
      audio: ['output: 48000 Hz'],
      recording: inputReportLines(base),
      settings: [],
      crashes: [],
      errors: [],
      log: [],
    });
    expect(r).toContain('Recording input:\n  open: Line 6 G2X Four');
  });
});
