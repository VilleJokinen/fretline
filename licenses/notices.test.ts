// Keeps the third-party notices honest (docs/25-licensing.md): every shipped dependency is listed
// with a licence on the allowlist and its licence text. Runs in `bun test` without cargo: the Rust
// side is checked against Cargo.lock through licenses/cargo.json (refresh: `bun run notices:cargo`).

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cargoLockPackages, loadCargo, ROOT, shippedNpm } from './inventory.ts';
import { collect, COPYRIGHT, render } from './notices.ts';
import { ALLOWED, choices, parse } from './spdx.ts';

describe('SPDX expressions', () => {
  test('parses OR, AND, parentheses and the old slash form', () => {
    expect(parse('MIT')).toEqual([['MIT']]);
    expect(parse('MIT/Apache-2.0')).toEqual([['MIT'], ['Apache-2.0']]);
    expect(parse('(MIT OR Apache-2.0) AND Unicode-3.0')).toEqual([
      ['MIT', 'Unicode-3.0'],
      ['Apache-2.0', 'Unicode-3.0'],
    ]);
    expect(parse('MIT AND (MIT OR Apache-2.0)')).toEqual([['MIT'], ['MIT', 'Apache-2.0']]);
    expect(parse('Apache-2.0 WITH LLVM-exception OR MIT')).toEqual([['Apache-2.0 WITH LLVM-exception'], ['MIT']]);
  });

  test('takes an allowed option, MIT first, and refuses copyleft', () => {
    expect(choices('Apache-2.0 OR MIT')[0]).toEqual(['MIT']);
    expect(choices('Apache-2.0 OR LGPL-2.1-or-later OR MIT')[0]).toEqual(['MIT']);
    expect(choices('GPL-3.0-only')).toEqual([]);
    expect(choices('MIT AND GPL-2.0')).toEqual([]);
    expect(choices('CC-BY-NC-4.0')).toEqual([]);
    expect(choices('LGPL-2.1-or-later')).toEqual([]);
    expect(choices('LGPL-2.1-or-later', 'bun-runtime')).toEqual([['LGPL-2.1-or-later']]);
  });
});

describe('Rust crates (licenses/cargo.json)', () => {
  const cargo = loadCargo();
  const lock = cargoLockPackages(readFileSync(join(ROOT, 'apps/desktop/src-tauri/Cargo.lock'), 'utf8')).filter(
    (k) => !k.startsWith('fretline@'),
  );

  test('accounts for every package in Cargo.lock, and only those (else run `bun run notices:cargo`)', () => {
    const listed = [...cargo.crates.map((c) => `${c.name}@${c.version}`), ...cargo.excluded].sort();
    expect(listed).toEqual([...lock].sort());
  });

  test('every shipped crate has an allowed licence and a licence text', () => {
    for (const c of cargo.crates) {
      expect({ crate: c.name, allowed: choices(c.license, c.name).length > 0 }).toEqual({ crate: c.name, allowed: true });
      expect({ crate: c.name, texts: c.texts.length > 0 }).toEqual({ crate: c.name, texts: true });
      for (const i of [...c.texts, ...c.notices]) expect(cargo.texts[i]).toBeString();
    }
  });
});

describe('npm packages', () => {
  test.each(['desktop', 'web', 'mcp'] as const)('the %s build lists every production dependency with an allowed licence', (flavour) => {
    const n = collect(flavour);
    const listed = new Set(n.components.filter((c) => c.kind === 'npm' && c.version).map((c) => `${c.name}@${c.version}`));
    for (const p of shippedNpm(flavour)) expect(listed).toContain(`${p.name}@${p.version}`);
    for (const c of n.components) {
      expect({ component: c.name, allowed: choices(c.license, c.name === 'Bun runtime' ? 'bun-runtime' : c.name).length > 0 }).toEqual({
        component: c.name,
        allowed: true,
      });
      // Only the optional guitar-fl download is listed with a notice and no licence text.
      if (!c.name.startsWith('guitar-fl'))
        expect({ component: c.name, texts: c.texts.length > 0 }).toEqual({ component: c.name, texts: true });
    }
  });

  test('development tools do not ship', () => {
    const names = new Set(['desktop', 'web', 'mcp'].flatMap((f) => shippedNpm(f as 'desktop').map((p) => p.name)));
    for (const dev of [
      'vite',
      'typescript',
      'eslint',
      'prettier',
      'playwright',
      '@tauri-apps/cli',
      '@anthropic-ai/mcpb',
      'svelte-check',
      '@types/node',
    ]) {
      expect(names.has(dev)).toBe(false);
    }
  });
});

describe('the notices files', () => {
  const desktop = render(collect('desktop'));
  const web = render(collect('web'));
  const mcp = render(collect('mcp'));

  test('carry the notices docs/25 names', () => {
    for (const text of [desktop, web]) {
      expect(text).toContain(COPYRIGHT);
      expect(text).toContain('This product includes software developed at\nSpotify AB'); // Basic Pitch NOTICE
      expect(text).toContain('Source code: https://github.com/CoderLine/alphaTab/tree/v1.9.0');
      expect(text).toContain('Mozilla Public License Version 2.0');
      expect(text).toContain('SIL OPEN FONT LICENSE Version 1.1');
      expect(text).toContain('Copyright (c) 2004-2006 Sonic Network Inc.');
      expect(text).toContain('Copyright (c) (C) 2017, 2018 Bernhard Schelling'); // TinySoundFont
      expect(text).toContain('Copyright (c) (C) 2012 Steve Folta'); // SFZero
      expect(text).toMatch(/spessasynth_lib [\d.]+: Apache-2.0/);
      expect(text).toContain('Apache License\n                           Version 2.0, January 2004');
    }
    expect(desktop).toMatch(/symphonia [\d.]+: MPL-2.0\n.*\n {2}Source code: https:\/\/crates.io\/crates\/symphonia\//);
    expect(desktop).toContain('guitar-fl');
    expect(web).not.toContain('tauri-runtime');
    expect(mcp).toMatch(/@modelcontextprotocol\/server [\d.]+: Apache-2.0/);
    expect(mcp).toContain('Bun itself is MIT-licensed.');
    expect(mcp).toContain('GNU LESSER GENERAL PUBLIC LICENSE');
  });

  test('the allowlist holds only permissive and weak-copyleft licences', () => {
    for (const id of ALLOWED) expect(id).not.toMatch(/GPL|SSPL|BUSL|NC|CC-BY-SA/);
  });

  test('the copyright line matches in the generator, the About screen and the README', () => {
    expect(readFileSync(join(ROOT, 'README.md'), 'utf8')).toContain(COPYRIGHT);
    expect(readFileSync(join(ROOT, 'apps/desktop/src/components/AboutSection.svelte'), 'utf8')).toContain(`COPYRIGHT = '${COPYRIGHT}'`);
  });
});
