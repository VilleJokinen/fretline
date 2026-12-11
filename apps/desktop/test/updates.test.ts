import { expect, test } from 'bun:test';
import { DEFAULT_SETTINGS, mergeSettings } from '../src/settings/settings.ts';
import { notesSummary, progressLabel, shouldOffer, type UpdateInfo } from '../src/runtime/updates.ts';

const info: UpdateInfo = { version: '0.3.0', currentVersion: '0.2.0', notes: null };

test('a skipped version is offered only on a manual check', () => {
  expect(shouldOffer(null, null, true)).toBe(false);
  expect(shouldOffer(info, null, false)).toBe(true);
  expect(shouldOffer(info, '0.3.0', false)).toBe(false);
  expect(shouldOffer(info, '0.3.0', true)).toBe(true);
  expect(shouldOffer(info, '0.2.5', false)).toBe(true);
});

test('progress label', () => {
  expect(progressLabel({ downloaded: 1_048_576 * 2.5, total: 1_048_576 * 6 })).toBe('2.5 / 6.0 MB');
  expect(progressLabel({ downloaded: 524_288, total: null })).toBe('0.5 MB');
});

test('release notes summary keeps the change lines of GitHub generated notes', () => {
  const notes = [
    "## What's Changed",
    '* feat: in-app updates by @VilleJokinen in https://github.com/VilleJokinen/fretline/pull/12',
    '- fix: loop count-in',
    '',
    '**Full Changelog**: https://github.com/VilleJokinen/fretline/compare/v0.1.0...v0.2.0',
  ].join('\r\n');
  expect(notesSummary(notes)).toEqual(['feat: in-app updates', 'fix: loop count-in']);
  expect(notesSummary(null)).toEqual([]);
  expect(notesSummary('* a\n* b\n* c', 2)).toEqual(['a', 'b']);
});

test('update settings merge', () => {
  expect(mergeSettings(undefined).updates).toEqual(DEFAULT_SETTINGS.updates);
  expect(mergeSettings({ updates: { checkAtStartup: false, skipVersion: '0.3.0' } }).updates).toEqual({
    checkAtStartup: false,
    skipVersion: '0.3.0',
  });
  expect(mergeSettings({ updates: { checkAtStartup: 'no', skipVersion: 3 } }).updates).toEqual(DEFAULT_SETTINGS.updates);
});

test('transcription setting defaults off and persists only when boolean', () => {
  expect(DEFAULT_SETTINGS.display.transcription).toBe(false);
  expect(mergeSettings({}).display.transcription).toBe(false);
  expect(mergeSettings({ display: { transcription: true } }).display.transcription).toBe(true);
  expect(mergeSettings({ display: { transcription: 'yes' } }).display.transcription).toBe(false);
});
