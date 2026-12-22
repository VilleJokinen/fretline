/**
 * Writes WebP copies of the site's screenshots next to the PNGs: <name>.webp at full width and
 * <name>-720.webp at half width for phones. Chromium does the encoding, so no image library is needed.
 * screenshots.ts runs this at the end; run it alone after replacing a PNG by hand:
 *
 *   bun run site:webp
 */
import { chromium } from 'playwright';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SHOTS_DIR = join(import.meta.dirname, '../public/screenshots');
/** Widths written for each screenshot; the first is the PNG's own width. */
export const WEBP_WIDTHS = [1440, 720] as const;
const QUALITY = 0.82;

export function webpName(png: string, width: number): string {
  const base = png.replace(/\.png$/, '');
  return width === WEBP_WIDTHS[0] ? `${base}.webp` : `${base}-${width}.webp`;
}

export async function writeWebp(dir = SHOTS_DIR): Promise<void> {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const png of readdirSync(dir).filter((f) => f.endsWith('.png'))) {
    const dataUrl = `data:image/png;base64,${readFileSync(join(dir, png)).toString('base64')}`;
    for (const width of WEBP_WIDTHS) {
      const out: string = await page.evaluate(
        async ([src, w, q]) => {
          const img = new Image();
          img.src = src;
          await img.decode();
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = Math.round((img.naturalHeight * w) / img.naturalWidth);
          const ctx = canvas.getContext('2d')!;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL('image/webp', q);
        },
        [dataUrl, width, QUALITY] as const,
      );
      if (!out.startsWith('data:image/webp')) throw new Error('this Chromium cannot encode WebP');
      writeFileSync(join(dir, webpName(png, width)), Buffer.from(out.slice(out.indexOf(',') + 1), 'base64'));
      console.log(`wrote ${webpName(png, width)}`);
    }
  }
  await browser.close();
}

if (import.meta.main) await writeWebp();
