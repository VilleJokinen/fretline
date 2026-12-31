import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ICNS_SIZES, ICO_SIZES, outdated, pixels, PNGS, SMALL, SOURCE } from '../scripts/app-icon.ts';
import { PART_COLORS, THEMES } from '../src/theme/theme.ts';

const ROOT = join(import.meta.dir, '../../..');
const read = (file: string) => readFileSync(join(ROOT, file));
const pngSize = (b: Buffer) => [b.toString('latin1', 1, 4), b.readUInt32BE(16), b.readUInt32BE(20)];

describe('the app’s icon', () => {
  test('every SVG is what scripts/app-icon.ts makes of the source', () => {
    expect(outdated()).toEqual([]);
  });

  test('it has the colours of verse, chorus and solo on ink, as the theme has them', () => {
    const fills = [
      ...read(SOURCE)
        .toString()
        .matchAll(/fill="(#\w+)"/g),
    ].map((m) => m[1]!);
    const { blue, coral, yellow } = PART_COLORS.dark;
    expect(fills).toEqual([THEMES.dark.onInk, blue, coral, yellow]);
    expect(read('apps/desktop/msix/AppxManifest.xml').toString()).toContain(`BackgroundColor="${THEMES.dark.onInk}"`);
  });

  test('every PNG has the size its name says', () => {
    for (const { file, size } of PNGS) {
      expect([file, ...pngSize(read(file))]).toEqual([file, 'PNG', size, size]);
      const named = /(\d+)x(\d+)(@2x)?/.exec(file) ?? /-(\d+)\.png/.exec(file);
      if (named) expect([file, Number(named[1]) * (named[3] ? 2 : 1)]).toEqual([file, size]);
    }
  });

  test('icon.ico holds every size Windows asks for', () => {
    const ico = read('apps/desktop/src-tauri/icons/icon.ico');
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
      const o = 6 + 16 * i;
      const at = ico.readUInt32LE(o + 12);
      // The picture itself, not only what the list says of it.
      const width = ico.readUInt32LE(at) === 40 ? ico.readInt32LE(at + 4) : ico.readUInt32BE(at + 16);
      expect(ico[o] || 256).toBe(width);
      expect(at + ico.readUInt32LE(o + 8)).toBeLessThanOrEqual(ico.length);
      return width;
    });
    expect(sizes).toEqual(ICO_SIZES);
  });

  test('icon.icns holds the sizes its types stand for', () => {
    const icns = read('apps/desktop/src-tauri/icons/icon.icns');
    expect(icns.readUInt32BE(4)).toBe(icns.length);
    const found: Record<string, number> = {};
    for (let p = 8; p < icns.length; p += icns.readUInt32BE(p + 4)) found[icns.toString('latin1', p, p + 4)] = icns.readUInt32BE(p + 24);
    expect(found).toEqual(ICNS_SIZES);
  });

  test('the small sizes have gaps of whole pixels, one or more', () => {
    for (const [left, blueEnd, coral, coralEnd, yellow, right] of Object.values(SMALL)) {
      expect([left, blueEnd, coral, coralEnd, yellow, right].every(Number.isInteger)).toBe(true);
      expect(Math.min(coral - blueEnd, yellow - coralEnd)).toBeGreaterThanOrEqual(1);
    }
    // And in the picture: the row in the middle is tile, blue, tile, coral, tile, yellow, tile.
    const { width, data } = pixels(read('apps/desktop/src-tauri/icons/32x32.png'));
    const [l, b, c, d, y, r] = SMALL[32]!;
    const color = (x: number) => data.toString('hex', (16 * width + x) * 4, (16 * width + x) * 4 + 3);
    const tile = THEMES.dark.onInk.slice(1);
    const { blue, coral, yellow } = PART_COLORS.dark;
    for (const x of [l - 1, b, c - 1, d, y - 1, r]) expect([x, color(x)]).toEqual([x, tile]);
    for (const [x, want] of [
      [b - 1, blue],
      [c, coral],
      [d - 1, coral],
      [y, yellow],
    ] as const)
      expect([x, `#${color(x)}`]).toEqual([x, want]);
  });

  test('the maskable icon fills its square and keeps the mark inside the circle that is never cut', () => {
    const { width, data } = pixels(read('apps/desktop/public/icons/icon-maskable-512.png'));
    const tile = Buffer.from(THEMES.dark.onInk.slice(1), 'hex');
    let farthest = 0;
    for (let y = 0; y < width; y++)
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        if (data[o + 3] !== 255) throw new Error(`see-through at ${x}, ${y}`);
        if (tile.compare(data, o, o + 3) !== 0) farthest = Math.max(farthest, Math.hypot(x + 0.5 - width / 2, y + 0.5 - width / 2));
      }
    expect(farthest / width).toBeLessThan(0.4);
    const { icons } = JSON.parse(read('apps/desktop/public/manifest.webmanifest').toString()) as {
      icons: { src: string; purpose: string }[];
    };
    expect(icons.filter((i) => i.purpose === 'maskable').map((i) => i.src)).toEqual(['icons/icon-maskable-512.png']);
  });
});
