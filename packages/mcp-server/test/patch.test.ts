import { expect, test } from 'bun:test';
import { ToolError } from '../src/errors.ts';
import { applyPatch } from '../src/patch.ts';

test('applies RFC 6902 ops on a copy', () => {
  const doc = { a: 1, list: [1, 2, 3], o: { 'x/y': 1 } };
  const out = applyPatch(doc, [
    { op: 'replace', path: '/a', value: 2 },
    { op: 'add', path: '/list/1', value: 9 },
    { op: 'add', path: '/list/-', value: 4 },
    { op: 'remove', path: '/list/0' },
    { op: 'copy', from: '/a', path: '/b' },
    { op: 'move', from: '/o/x~1y', path: '/z' },
    { op: 'test', path: '/z', value: 1 },
  ]);
  expect(out).toEqual({ a: 2, b: 2, list: [9, 2, 3, 4], o: {}, z: 1 } as any);
  expect(doc.a).toBe(1);
});

test('errors name the op', () => {
  expect(() => applyPatch({ a: [1] }, [{ op: 'replace', path: '/a/5', value: 1 }])).toThrow(/ops\[0\]/);
  expect(() => applyPatch({ a: 1 }, [{ op: 'remove', path: '/b' }])).toThrow(ToolError);
  expect(() => applyPatch({ a: 1 }, [{ op: 'test', path: '/a', value: 2 }])).toThrow(/test failed/);
  expect(() => applyPatch({ a: 1 }, [{ op: 'replace', path: 'a', value: 2 }])).toThrow(/JSON pointer/);
});

test('test compares objects by value, not key order', () => {
  const doc = {
    n: {
      s: 3,
      f: 17,
      tech: ['slide', 'vibrato'],
      bend: {
        type: 'custom',
        points: [
          [0, 0],
          [30, 4],
        ],
      },
    },
  };
  const same = {
    bend: {
      points: [
        [0, 0],
        [30, 4],
      ],
      type: 'custom',
    },
    tech: ['slide', 'vibrato'],
    f: 17,
    s: 3,
  };
  expect(() => applyPatch(doc, [{ op: 'test', path: '/n', value: same }])).not.toThrow();
  expect(() => applyPatch(doc, [{ op: 'test', path: '/n', value: { ...same, f: 16 } }])).toThrow(/test failed at \/n: it is/);
  expect(() => applyPatch(doc, [{ op: 'test', path: '/n', value: { ...same, extra: 1 } }])).toThrow(/test failed/);
  expect(() => applyPatch(doc, [{ op: 'test', path: '/n/tech', value: ['vibrato', 'slide'] }])).toThrow(/test failed/);
  expect(() => applyPatch({ a: [1] }, [{ op: 'test', path: '/a', value: { 0: 1 } }])).toThrow(/test failed/);
});
