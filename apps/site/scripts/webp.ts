/**
 * Writes WebP copies of the site's screenshots next to the PNGs: <name>.webp at full width and
 * <name>-720.webp (-375 for a phone's) at half width for phones. Chromium does the encoding, so no image library is needed.
 * screenshots.ts runs this at the end; run it alone after replacing a PNG by hand:
 *
 *   bun run site:webp
 */
import { chromium } from 'playwright';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pictureSize, SHOTS_DIR, webpName } from '../src/lib/shots.ts';

const QUALITY = 0.82;

export async function writeWebp(): Promise<void> {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const png of readdirSync(SHOTS_DIR).filter((f) => f.endsWith('.png'))) {
    const dataUrl = `data:image/png;base64,${readFileSync(join(SHOTS_DIR, png)).toString('base64')}`;
    const full = pictureSize(png).width;
    for (const width of [full, full / 2]) {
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
      writeFileSync(
        join(SHOTS_DIR, webpName(png, width === full ? undefined : width)),
        Buffer.from(out.slice(out.indexOf(',') + 1), 'base64'),
      );
      console.log(`wrote ${webpName(png, width === full ? undefined : width)}`);
    }
  }
  await browser.close();
}

if (import.meta.main) await writeWebp();
