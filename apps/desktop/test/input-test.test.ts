// "Test your input" (docs/16#test-your-input) and numbered input channels.
import { describe, expect, test } from 'bun:test';
import { CLIP, judgeInputTest, recordedInput, type LevelSample } from '../src/recording/inputTest.ts';
import { mergeSettings, parseInputChannel } from '../src/settings/settings.ts';

const fromDb = (d: number) => 10 ** (d / 20);
/** `n` level reports with this peak and RMS (dBFS), and per-input peaks when given. */
const reports = (n: number, peakDb: number, rmsDb: number, inputsDb?: number[]): LevelSample[] =>
  Array.from({ length: n }, () => ({
    peak: fromDb(peakDb),
    rms: fromDb(rmsDb),
    ...(inputsDb ? { channels: inputsDb.map(fromDb) } : {}),
  }));

describe('judging the input test', () => {
  const quiet = reports(40, -70, -80);

  test('a good level', () => {
    const r = judgeInputTest(quiet, reports(100, -9, -20), 'mix', 1);
    expect(r.verdict).toBe('good');
    expect(r.title).toBe('Good level: peaks at −9 dB, noise −80 dB.');
  });

  test('nothing arrives', () => {
    const r = judgeInputTest(quiet, reports(100, -70, -80), 1, 2);
    expect(r.verdict).toBe('silent');
    expect(r.detail).toContain('Privacy');
  });

  test('silent on the picked input, but another hears the guitar', () => {
    const r = judgeInputTest(quiet, reports(100, -90, -100, [-90, -10]), 1, 2);
    expect(r).toMatchObject({ verdict: 'otherInput', suggest: 2 });
    expect(r.title).toBe('Nothing on input 1, but input 2 hears you.');
  });

  test('the guitar is on another input than the one recorded', () => {
    const r = judgeInputTest(quiet, reports(100, -30, -40, [-30, -8]), 1, 2);
    expect(r).toMatchObject({ verdict: 'otherInput', suggest: 2 });
  });

  test('mixing all inputs when the guitar is on one', () => {
    const r = judgeInputTest(quiet, reports(100, -14, -30, [-60, -8, -62, -61]), 'mix', 4);
    expect(r).toMatchObject({ verdict: 'otherInput', suggest: 2 });
    expect(r.detail).toContain('mixing all inputs makes it quieter');
    // Two inputs both carrying the signal (a stereo processor): the mix is fine.
    expect(judgeInputTest(quiet, reports(100, -8, -20, [-8, -9]), 'mix', 2).verdict).toBe('good');
  });

  test('clipping', () => {
    const play = reports(100, -6, -18);
    play[50]!.peak = CLIP;
    expect(judgeInputTest(quiet, play, 'mix', 1).verdict).toBe('clipping');
  });

  test('too quiet', () => {
    const r = judgeInputTest(quiet, reports(100, -30, -45), 'mix', 1);
    expect(r.verdict).toBe('quiet');
    expect(r.title).toContain('−30 dB');
  });

  test('noisy: hum close to the playing level', () => {
    const r = judgeInputTest(reports(40, -30, -40), reports(100, -10, -20), 'mix', 1);
    expect(r.verdict).toBe('noisy');
  });

  test('which input is recorded', () => {
    expect(recordedInput('mix', 2)).toBeNull();
    expect(recordedInput('mix', 1)).toBe(1);
    expect(recordedInput(2, 2)).toBe(2);
    expect(recordedInput(2, 1)).toBe(1);
    expect(recordedInput(5, 4)).toBeNull();
  });
});

describe('input channel setting', () => {
  test('left and right from older settings become inputs 1 and 2', () => {
    expect(parseInputChannel('left')).toBe(1);
    expect(parseInputChannel('right')).toBe(2);
    expect(parseInputChannel('mix')).toBe('mix');
    expect(parseInputChannel(8)).toBe(8);
    expect(parseInputChannel(0)).toBeUndefined();
    expect(parseInputChannel(1.5)).toBeUndefined();
    expect(mergeSettings({ recording: { channel: 'right' } }).recording.channel).toBe(2);
    expect(mergeSettings({ recording: { channel: 'weird' } }).recording.channel).toBe('mix');
  });
});
