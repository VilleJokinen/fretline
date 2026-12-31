// The app's icon everywhere (docs/38-design.md#the-icon-of-the-app). One drawing, src-tauri/app-icon.svg: change that, then
//   bun run icons:app            write every file below
//   bun run icons:app --check    fail if an SVG doesn't match the drawing (test/app-icon.test.ts, as `bun run test` does)
//
// Under 64 px the drawing would put its gaps and edges between the pixels, so those sizes have edges of their own
// (SMALL), on whole pixels and with gaps of at least one. Chromium draws the PNGs; the .ico and .icns are put together here.
import { chromium } from 'playwright';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

const ROOT = join(import.meta.dir, '../../..');
const APP = 'apps/desktop/public';
const SITE = 'apps/site/public';
const TAURI = 'apps/desktop/src-tauri/icons';
export const SOURCE = 'apps/desktop/src-tauri/app-icon.svg';

/** Left and right edge of the three blocks at a size, then the top and bottom of the pick. */
export const SMALL: Record<number, readonly [number, number, number, number, number, number, number, number]> = {
  16: [2, 5, 6, 10, 11, 14, 2, 14],
  20: [3, 7, 8, 12, 13, 17, 3, 17],
  24: [4, 8, 9, 15, 16, 21, 3, 21],
  30: [6, 11, 12, 19, 20, 26, 5, 25],
  32: [6, 11, 13, 20, 22, 28, 5, 27],
  36: [7, 13, 15, 22, 24, 31, 6, 30],
  40: [8, 14, 16, 25, 27, 35, 7, 33],
  44: [9, 16, 18, 28, 30, 38, 7, 37],
  48: [10, 18, 20, 30, 32, 41, 8, 40],
  50: [10, 18, 20, 31, 33, 43, 9, 41],
};
/** The mark without its tile, at 40 px: the pick fills the picture. */
const MARK = [4, 12, 14, 25, 27, 37, 3.5, 36.5] as const;

/** Where the curve of the source's pick begins and ends. (Its control points lie further out.) */
const PICK = { top: 180, bottom: 844 };

/** What the source holds: the pick's outline, the colours, and the size it is drawn at. */
function source() {
  const svg = readFileSync(join(ROOT, SOURCE), 'utf8').replaceAll('\r\n', '\n');
  const rects = [...svg.matchAll(/<rect [^>]*\/>/g)].map(([r]) => ({
    x: Number(/ x="([\d.]+)"/.exec(r)?.[1] ?? 0),
    width: Number(/ width="([\d.]+)"/.exec(r)?.[1]),
    rx: Number(/ rx="([\d.]+)"/.exec(r)?.[1] ?? 0),
    fill: / fill="(#[0-9a-f]{6})"/.exec(r)?.[1] ?? '',
  }));
  const path = / d="([^"]+)"/.exec(svg)?.[1];
  if (!path || rects.length !== 4 || rects.some((r) => !r.fill || !r.width))
    throw new Error(`${SOURCE} is not a tile, a pick and three blocks`);
  const [tile, ...blocks] = rects as [(typeof rects)[0], ...typeof rects];
  return { svg, path, tile, blocks };
}

const round = (n: number) => String(Math.round(n * 100) / 100);

interface Look {
  /** A corner like the source's, none (whoever shows it cuts the corners), or no tile at all. */
  tile: 'round' | 'full' | 'none';
  /** The edges to use instead of the source's own. */
  edges?: readonly number[];
}

/** The icon as an SVG `size` units wide. */
export function drawing(size: number, { tile, edges }: Look): string {
  const s = source();
  const unit = size / s.tile.width;
  const xs = s.blocks.flatMap((b) => [b.x, b.x + b.width]);
  const e = edges ?? [...xs, PICK.top, PICK.bottom].map((v) => v * unit);
  // The outline follows the blocks' edges, so its proportions may change by a pixel.
  const kx = (e[5]! - e[0]!) / (xs[5]! - xs[0]!);
  const ky = (e[7]! - e[6]!) / (PICK.bottom - PICK.top);
  const d = s.path.replace(/([\d.]+) ([\d.]+)/g, (_, x: string, y: string) =>
    [e[0]! + (Number(x) - xs[0]!) * kx, e[6]! + (Number(y) - PICK.top) * ky].map(round).join(' '),
  );
  const blocks = s.blocks.map(
    (b, i) => `    <rect x="${round(e[2 * i]!)}" width="${round(e[2 * i + 1]! - e[2 * i]!)}" height="${size}" fill="${b.fill}"/>\n`,
  );
  const back = { round: ` rx="${round(s.tile.rx * unit)}"`, full: '', none: null }[tile];
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">\n` +
    `  <!-- Written by apps/desktop/scripts/app-icon.ts from ${SOURCE}. Change that. -->\n` +
    `  <clipPath id="pick">\n    <path d="${d}"/>\n  </clipPath>\n` +
    (back === null ? '' : `  <rect width="${size}" height="${size}"${back} fill="${s.tile.fill}"/>\n`) +
    `  <g clip-path="url(#pick)">\n${blocks.join('')}  </g>\n</svg>\n`
  );
}

/** The icon at a size in pixels, with the edges that size has. */
const at = (size: number, tile: Look['tile'] = 'round') => drawing(size, { tile, edges: SMALL[size] });

/** Every SVG made from the source. A browser draws its tab's icon at 16 or 32 px, so the favicon is the 16 px one. */
export function svgs(): Map<string, string> {
  const mark = drawing(40, { tile: 'none', edges: MARK });
  return new Map([
    [`${APP}/favicon.svg`, at(16)],
    [`${APP}/mark.svg`, mark],
    [`${APP}/icons/icon.svg`, source().svg],
    [`${SITE}/favicon.svg`, at(16)],
    [`${SITE}/mark.svg`, mark],
    [`${SITE}/icon.svg`, source().svg],
  ]);
}

/** Every PNG: its size, and whether it fills its square (iOS and Android cut the corners themselves). */
export const PNGS: { file: string; size: number; tile?: Look['tile'] }[] = [
  ...[32, 64, 128].map((size) => ({ file: `${TAURI}/${size}x${size}.png`, size })),
  { file: `${TAURI}/128x128@2x.png`, size: 256 },
  { file: `${TAURI}/icon.png`, size: 512 },
  ...[30, 44, 71, 89, 107, 142, 150, 284, 310].map((size) => ({ file: `${TAURI}/Square${size}x${size}Logo.png`, size })),
  { file: `${TAURI}/StoreLogo.png`, size: 50 },
  ...[256, 512].map((size) => ({ file: `${APP}/icons/icon-${size}.png`, size })),
  { file: `${APP}/icons/icon-maskable-512.png`, size: 512, tile: 'full' },
  { file: `${APP}/icons/apple-touch-icon.png`, size: 180, tile: 'full' },
  { file: `${SITE}/apple-touch-icon.png`, size: 180, tile: 'full' },
  // For the page in the Microsoft Store, which cuts the corners too.
  { file: 'apps/desktop/msix/store-listing/icon-300.png', size: 300, tile: 'full' },
];

/** In icon.ico: what Windows asks for at 100, 125 and 150 % and up. */
export const ICO_SIZES = [16, 20, 24, 30, 32, 36, 40, 48, 64, 256];
/** In icon.icns, by Apple's names for them. */
export const ICNS_SIZES: Record<string, number> = {
  icp4: 16,
  icp5: 32,
  ic11: 32,
  ic12: 64,
  ic07: 128,
  ic13: 256,
  ic08: 256,
  ic14: 512,
  ic09: 512,
  ic10: 1024,
};

/** The pixels of a PNG as Chromium writes it (8 bits, RGB or RGBA), as RGBA. */
export function pixels(png: Buffer): { width: number; height: number; data: Buffer } {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const bytes = { 2: 3, 6: 4 }[png[25]!];
  if (png[24] !== 8 || !bytes || png[28] !== 0) throw new Error('not an 8-bit RGB or RGBA PNG');
  const parts: Buffer[] = [];
  for (let p = 8; p < png.length;) {
    const length = png.readUInt32BE(p);
    if (png.toString('latin1', p + 4, p + 8) === 'IDAT') parts.push(png.subarray(p + 8, p + 8 + length));
    p += length + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * bytes;
  const lines = Buffer.alloc(stride * height);
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let i = 0; i < stride; i++) {
      const o = y * stride + i;
      const a = i >= bytes ? lines[o - bytes]! : 0;
      const b = y ? lines[o - stride]! : 0;
      const c = y && i >= bytes ? lines[o - stride - bytes]! : 0;
      const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      lines[o] = raw[y * (stride + 1) + 1 + i]! + [0, a, b, (a + b) >> 1, paeth][filter]!;
    }
    for (let x = 0; x < width; x++) lines.copy(data, (y * width + x) * 4, y * stride + x * bytes, y * stride + (x + 1) * bytes);
  }
  return { width, height, data };
}

/** One size in an .ico: a bitmap with a mask, which every reader of icons knows. Only 256 px is a PNG. */
function bitmap(png: Buffer): Buffer {
  const { width, height, data } = pixels(png);
  const maskStride = Math.ceil(width / 32) * 4;
  const head = Buffer.alloc(40);
  head.writeUInt32LE(40, 0);
  head.writeInt32LE(width, 4);
  head.writeInt32LE(height * 2, 8);
  head.writeUInt16LE(1, 12);
  head.writeUInt16LE(32, 14);
  const color = Buffer.alloc(width * height * 4);
  const mask = Buffer.alloc(maskStride * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      const row = height - 1 - y;
      const [r, g, b, a] = data.subarray(from, from + 4) as unknown as [number, number, number, number];
      color.set([b, g, r, a], (row * width + x) * 4);
      if (a === 0) mask[row * maskStride + (x >> 3)]! |= 0x80 >> (x & 7);
    }
  return Buffer.concat([head, color, mask]);
}

function ico(images: { size: number; png: Buffer }[]): Buffer {
  const files = images.map(({ size, png }) => (size === 256 ? png : bitmap(png)));
  const head = Buffer.alloc(6 + 16 * files.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(files.length, 4);
  let at = head.length;
  files.forEach((f, i) => {
    const o = 6 + 16 * i;
    head[o] = head[o + 1] = images[i]!.size % 256;
    head.writeUInt16LE(1, o + 4);
    head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(f.length, o + 8);
    head.writeUInt32LE(at, o + 12);
    at += f.length;
  });
  return Buffer.concat([head, ...files]);
}

function icns(images: { type: string; png: Buffer }[]): Buffer {
  const parts = images.map(({ type, png }) => {
    const head = Buffer.alloc(8);
    head.write(type, 'latin1');
    head.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([head, png]);
  });
  const head = Buffer.alloc(8);
  head.write('icns', 'latin1');
  head.writeUInt32BE(8 + parts.reduce((n, p) => n + p.length, 0), 4);
  return Buffer.concat([head, ...parts]);
}

/** SVGs that are missing or don't match the source. */
export function outdated(): string[] {
  return [...svgs()]
    .filter(([f, svg]) => !existsSync(join(ROOT, f)) || readFileSync(join(ROOT, f), 'utf8').replaceAll('\r\n', '\n') !== svg)
    .map(([f]) => f);
}

async function write(): Promise<void> {
  const save = (file: string, data: string | Buffer) => {
    writeFileSync(join(ROOT, file), data);
    console.log(file);
  };
  for (const [file, svg] of svgs()) save(file, svg);

  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const drawn = new Map<string, Buffer>();
  const draw = async (size: number, tile: Look['tile'] = 'round') => {
    const key = `${size} ${tile}`;
    if (!drawn.has(key)) {
      await page.setViewportSize({ width: size, height: size });
      await page.setContent(
        `<style>body{margin:0}svg{display:block}</style>${at(size, tile).replace('<svg ', `<svg width="${size}" height="${size}" `)}`,
      );
      drawn.set(key, await page.screenshot({ omitBackground: true }));
    }
    return drawn.get(key)!;
  };
  for (const { file, size, tile } of PNGS) save(file, await draw(size, tile));
  const some = async <T>(list: T[], size: (t: T) => number) => {
    const out: Buffer[] = [];
    for (const t of list) out.push(await draw(size(t)));
    return out;
  };
  const icoPngs = await some(ICO_SIZES, (n) => n);
  save(`${TAURI}/icon.ico`, ico(ICO_SIZES.map((size, i) => ({ size, png: icoPngs[i]! }))));
  const types = Object.entries(ICNS_SIZES);
  const icnsPngs = await some(types, ([, n]) => n);
  save(`${TAURI}/icon.icns`, icns(types.map(([type], i) => ({ type, png: icnsPngs[i]! }))));
  await browser.close();
}

if (import.meta.main) {
  if (process.argv.includes('--check')) {
    const wrong = outdated();
    if (wrong.length) {
      console.error(`${wrong.join(', ')} don't match ${SOURCE}. Run bun run icons:app.`);
      process.exit(1);
    }
  } else await write();
}
