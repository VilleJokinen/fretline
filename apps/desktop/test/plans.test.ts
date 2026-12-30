// Prices and plan texts have one source, plans.ts at the repository root: the app and the website show the same.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as plans from '../../../plans.ts';
import * as site from '../../site/src/site.config.ts';
import { bandsPriceText, PRO_ADDS, proPrice } from '../src/account/prices.ts';
import { PRO_FEATURES } from '../src/account/pro.ts';

const ROOT = join(import.meta.dir, '../../..');

describe('plans', () => {
  test('the website has the prices and texts the app has', () => {
    expect(site.PRICES).toBe(plans.PRICES);
    expect(site.PLANS).toBe(plans.PLANS);
    expect(site.LAUNCH_OFFER).toBe(plans.LAUNCH_OFFER);
    expect(bandsPriceText()).toBe(`${site.price(site.PRICES.bandsYearly)} a year (or ${site.price(site.PRICES.bandsMonthly)} a month)`);
  });

  test('Pro costs the launch price while the website says so, then the full one', () => {
    expect(proPrice().now).toBe(site.price(site.LAUNCH_OFFER ? site.PRICES.proLaunch : site.PRICES.pro));
    expect(proPrice(true)).toEqual({ now: site.price(site.PRICES.proLaunch), later: site.price(site.PRICES.pro) });
    expect(proPrice(false)).toEqual({ now: site.price(site.PRICES.pro) });
  });

  test('what the Pro window lists is what the website lists, one line for each locked feature', () => {
    expect(Object.keys(PRO_ADDS).sort()).toEqual(Object.keys(PRO_FEATURES).sort());
    const pro = site.PLANS.find((p) => p.id === 'pro')!;
    expect(pro.features).toEqual(['Everything in Free', ...Object.values(PRO_ADDS)]);
  });

  test('no other file sets a price', () => {
    const files = Bun.spawnSync(['git', 'ls-files', '-z', 'apps/desktop/src', 'apps/site/src'], { cwd: ROOT })
      .stdout.toString()
      .split('\0')
      .filter((f) => /\.(ts|svelte|astro|md)$/.test(f));
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((f) => /€\s?\d/.test(readFileSync(join(ROOT, f), 'utf8').replace(/^\s*(\/\/|\/?\*).*$/gm, '')))).toEqual([]);
  });
});
