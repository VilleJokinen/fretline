import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWrite, exists, isTmp, readJson, sweepTmp, TMP_MARKER } from '../src/fs.ts';
import { fileLogger } from '../src/log.ts';
import { tempRoot } from './helpers.ts';

let cleanup = () => {};
afterEach(() => cleanup());
const root = () => {
  const t = tempRoot();
  cleanup = t.cleanup;
  return t.root;
};

describe('atomicWrite', () => {
  test('creates parent folders, writes, and leaves no temp file', async () => {
    const r = root();
    const target = join(r, 'a', 'b', 'song.json');
    await atomicWrite(target, '{"x":1}');
    expect(readFileSync(target, 'utf8')).toBe('{"x":1}');
    expect(readdirSync(join(r, 'a', 'b'))).toEqual(['song.json']);
  });

  test('replaces an existing file', async () => {
    const r = root();
    const target = join(r, 'f.json');
    await atomicWrite(target, 'one');
    await atomicWrite(target, 'two');
    expect(readFileSync(target, 'utf8')).toBe('two');
  });

  test('gives up after retries, cleans its temp file, and rethrows', async () => {
    const r = root();
    // Renaming a file over a non-empty directory fails on every platform.
    const target = join(r, 'dir');
    mkdirSync(join(target, 'inner'), { recursive: true });
    await expect(atomicWrite(target, 'x')).rejects.toThrow();
    expect(readdirSync(r)).toEqual(['dir']);
  });
});

describe('sweepTmp', () => {
  test('deletes only stale temp files, down to the given depth', async () => {
    const r = root();
    const now = Date.now();
    const old = (p: string) => {
      writeFileSync(p, '');
      utimesSync(p, new Date(now - 2 * 3_600_000), new Date(now - 2 * 3_600_000));
    };
    mkdirSync(join(r, 'l1', 'l2'), { recursive: true });
    old(join(r, `a.json${TMP_MARKER}1`));
    writeFileSync(join(r, `fresh.json${TMP_MARKER}2`), '');
    old(join(r, 'keep.json'));
    old(join(r, 'l1', `b${TMP_MARKER}3`));
    old(join(r, 'l1', 'l2', `c${TMP_MARKER}4`));

    await sweepTmp(r, 1, now);
    expect(readdirSync(r).sort()).toEqual([`fresh.json${TMP_MARKER}2`, 'keep.json', 'l1']);
    expect(readdirSync(join(r, 'l1'))).toEqual(['l2']);
    // Beyond depth 1: untouched.
    expect(readdirSync(join(r, 'l1', 'l2'))).toEqual([`c${TMP_MARKER}4`]);
  });

  test('a missing folder is not an error', async () => {
    await sweepTmp(join(root(), 'nope'), 2);
  });

  test('isTmp looks at the file name only', () => {
    expect(isTmp(`/x/song.json${TMP_MARKER}ab`)).toBe(true);
    expect(isTmp(`/x${TMP_MARKER}dir/song.json`)).toBe(false);
  });
});

describe('readJson / exists', () => {
  test('undefined for missing or malformed files', async () => {
    const r = root();
    writeFileSync(join(r, 'bad.json'), '{');
    writeFileSync(join(r, 'ok.json'), '{"a":[1]}');
    expect(await readJson(join(r, 'missing.json'))).toBeUndefined();
    expect(await readJson(join(r, 'bad.json'))).toBeUndefined();
    expect(await readJson(join(r, 'ok.json'))).toEqual({ a: [1] });
    expect(await exists(join(r, 'ok.json'))).toBe(true);
    expect(await exists(join(r, 'missing.json'))).toBe(false);
  });
});

describe('fileLogger', () => {
  test('writes levels, data and error stacks to logs/mcp.log', () => {
    const r = root();
    const log = fileLogger(r);
    log.info('hello', { n: 1 });
    log.error('boom', new Error('kaput'));
    const text = readFileSync(join(r, 'logs', 'mcp.log'), 'utf8');
    expect(text).toMatch(/^\S+Z INFO hello \{"n":1\}\n/);
    expect(text).toContain('ERROR boom Error: kaput');
  });

  test('rotates past 1 MB and keeps five generations', () => {
    const r = root();
    const log = fileLogger(r);
    mkdirSync(join(r, 'logs'));
    const big = 'x'.repeat(1_100_000);
    for (let i = 0; i < 8; i++) {
      writeFileSync(join(r, 'logs', 'mcp.log'), big);
      log.info(`gen ${i}`);
    }
    const files = readdirSync(join(r, 'logs')).sort();
    expect(files).toEqual(['mcp.log', 'mcp.log.1', 'mcp.log.2', 'mcp.log.3', 'mcp.log.4']);
    // The newest file only holds the last line; the rotated one holds the big write before it.
    expect(readFileSync(join(r, 'logs', 'mcp.log'), 'utf8')).toMatch(/INFO gen 7\n$/);
  });

  test('never throws, even when the log folder cannot be created', () => {
    const r = root();
    writeFileSync(join(r, 'logs'), 'a file where the folder should be');
    expect(() => fileLogger(r).info('x')).not.toThrow();
    expect(existsSync(join(r, 'logs', 'mcp.log'))).toBe(false);
  });
});
