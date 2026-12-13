import { describe, expect, test } from 'bun:test';
import { describeInputError, openStream } from '../src/recording/webInput.ts';

const err = (name: string) => Object.assign(new Error('The object can not be found here.'), { name });
const stream = {} as MediaStream;

describe('openStream', () => {
  test('uses the saved device when it exists', async () => {
    const seen: unknown[] = [];
    const r = await openStream(async (c) => (seen.push(c.audio), stream), 'abc');
    expect(r.fellBack).toBe(false);
    expect((seen[0] as MediaTrackConstraints).deviceId).toEqual({ exact: 'abc' });
  });
  test('a missing saved device falls back to the default input', async () => {
    const r = await openStream(async (c) => {
      if ((c.audio as MediaTrackConstraints).deviceId) throw err('NotFoundError');
      return stream;
    }, 'gone');
    expect(r.fellBack).toBe(true);
  });
  test('falls back to bare audio when constraints fail', async () => {
    const r = await openStream(async (c) => {
      if (c.audio !== true) throw err('OverconstrainedError');
      return stream;
    }, null);
    expect(r.fellBack).toBe(false);
  });
  test('permission errors are not retried', async () => {
    let calls = 0;
    await expect(openStream(async () => (calls++, Promise.reject(err('NotAllowedError'))), 'x')).rejects.toThrow();
    expect(calls).toBe(1);
  });
  test('no device at all rethrows NotFoundError', async () => {
    await expect(openStream(() => Promise.reject(err('NotFoundError')), null)).rejects.toMatchObject({ name: 'NotFoundError' });
  });
});

describe('describeInputError', () => {
  test('maps each error type to a next step', () => {
    expect(describeInputError(err('NotFoundError'))).toContain('No audio input');
    expect(describeInputError(err('NotAllowedError'))).toContain('blocked');
    expect(describeInputError(err('NotReadableError'))).toContain('in use');
    expect(describeInputError(new Error('boom'))).toBe('boom');
  });
});
