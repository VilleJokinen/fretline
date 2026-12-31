// Third-party notices for one build of Fretline (docs/25-licensing.md, compliance step 1).
//
//   bun licenses/notices.ts <desktop|web|mcp> <out-dir>
//
// writes THIRD_PARTY_NOTICES.txt (shipped next to the program) and notices.json (read by
// Settings → About and updates → Licences). The Vite build and the MCP release script call writeNotices()
// directly. Fails if a shipped component's licence is not on the allowlist in licenses/spdx.ts.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { licenseFiles, normalise, resolve } from './files.ts';
import { type Flavour, loadCargo, npmLicense, packageDir, ROOT, shippedNpm, standardText, TEXTS, TextTable } from './inventory.ts';
import { choices } from './spdx.ts';
import { PRODUCT_NAME } from '../product-name.ts';

export const COPYRIGHT = 'Copyright © 2026 Ville Jokinen';
export const REPO = 'https://github.com/VilleJokinen/fretline';

export interface Component {
  name: string;
  version?: string;
  kind: 'npm' | 'crate' | 'asset' | 'model' | 'runtime';
  /** The licence the component declares. */
  license: string;
  /** The option Fretline uses, when the component offers a choice. */
  chosen: string;
  url?: string;
  /** Where its source is (required for MPL-2.0 and LGPL components). */
  source?: string;
  note?: string;
  texts: number[];
  notices: number[];
}

export interface Notices {
  flavour: Flavour;
  app: { name: string; version: string; copyright: string; license: string; source: string };
  components: Component[];
  texts: string[];
}

const DESCRIPTION: Record<Flavour, string> = {
  desktop: `the ${PRODUCT_NAME} desktop app for Windows`,
  web: `the ${PRODUCT_NAME} web app`,
  mcp: `the ${PRODUCT_NAME} MCP server (the standalone fretline-mcp binary and the fretline.mcpb Claude Desktop extension)`,
};

/** Notes for npm packages, keyed by name. `{version}` is filled in. */
const NPM_NOTES: Record<string, { note?: string; source?: string; files?: string[]; copyright?: string }> = {
  'onnxruntime-web': { copyright: 'Microsoft Corporation' },
  'onnxruntime-common': { copyright: 'Microsoft Corporation' },
  '@coderline/alphatab': {
    note:
      'Used unmodified. Includes TinySoundFont, SFZero and the Bravura font (listed separately). ' +
      'Its "♪ alphaTab.net" attribution stays visible in rendered scores.',
    source: 'https://github.com/CoderLine/alphaTab/tree/v{version}',
    files: ['LICENSE.header'],
  },
};

const alphaTabDir = () => packageDir(shippedNpm('web').find((p) => p.name === '@coderline/alphatab')!);

interface Extra {
  component: Omit<Component, 'texts' | 'notices'>;
  /** Licence text files; `@alphatab/` is alphaTab's package folder, `@texts/` licenses/texts/. */
  texts: string[];
  notices?: string[];
  flavours: Flavour[];
}

const EXTRAS: Extra[] = [
  {
    component: {
      name: 'Basic Pitch model (nmp.onnx)',
      kind: 'model',
      license: 'Apache-2.0',
      chosen: 'Apache-2.0',
      url: 'https://github.com/spotify/basic-pitch',
      note: 'Note detection for Transcribe to tab. Copyright 2022 Spotify AB.',
    },
    texts: ['apps/desktop/src-tauri/models/basic-pitch/LICENSE'],
    notices: ['apps/desktop/src-tauri/models/basic-pitch/NOTICE'],
    flavours: ['desktop', 'web'],
  },
  {
    component: {
      name: 'Bravura music font',
      kind: 'asset',
      license: 'OFL-1.1',
      chosen: 'OFL-1.1',
      url: 'https://github.com/steinbergmedia/bravura',
      note: 'Copyright © 2015, Steinberg Media Technologies GmbH. Shipped with alphaTab.',
    },
    texts: ['@alphatab/dist/font/Bravura-OFL.txt'],
    notices: ['@alphatab/dist/font/Bravura-FONTLOG.txt'],
    flavours: ['desktop', 'web'],
  },
  {
    component: {
      name: 'Schibsted Grotesk',
      kind: 'asset',
      license: 'OFL-1.1',
      chosen: 'OFL-1.1',
      url: 'https://github.com/schibsted/schibsted-grotesk',
      note: 'The typeface. Copyright 2023 The Schibsted-Grotesk Project Authors.',
    },
    texts: ['apps/desktop/src/theme/fonts/OFL.txt'],
    flavours: ['desktop', 'web'],
  },
  {
    component: {
      name: 'Phosphor Icons',
      kind: 'asset',
      license: 'MIT',
      chosen: 'MIT',
      url: 'https://github.com/phosphor-icons/core',
      note: 'Most of the icons. Copyright (c) 2023 Phosphor Icons.',
    },
    texts: ['apps/desktop/src/ui/icons/LICENSE.txt'],
    flavours: ['desktop', 'web'],
  },
  {
    component: {
      name: 'SONiVOX SoundFont (sonivox.sf2)',
      kind: 'asset',
      license: 'Apache-2.0',
      chosen: 'Apache-2.0',
      url: 'https://android.googlesource.com/platform/external/sonivox/',
      note: 'The default instrument sounds. Copyright (c) 2004-2006 Sonic Network Inc. Shipped with alphaTab.',
    },
    texts: ['@texts/Apache-2.0.txt'],
    notices: ['@alphatab/dist/soundfont/LICENSE', '@alphatab/dist/soundfont/README.md'],
    flavours: ['desktop', 'web'],
  },
  {
    component: {
      name: 'TinySoundFont',
      kind: 'npm',
      license: 'MIT',
      chosen: 'MIT',
      url: 'https://github.com/schellingb/TinySoundFont',
      note: 'SoundFont loading and synthesis, inside alphaTab.',
    },
    texts: ['@texts/TinySoundFont-MIT.txt'],
    flavours: ['desktop', 'web'],
  },
  {
    component: {
      name: 'SFZero',
      kind: 'npm',
      license: 'MIT',
      chosen: 'MIT',
      url: 'https://github.com/stevefolta/SFZero',
      note: 'TinySoundFont is based on SFZero, inside alphaTab.',
    },
    texts: ['@texts/SFZero-MIT.txt'],
    flavours: ['desktop', 'web'],
  },
  {
    component: {
      name: 'Bun runtime',
      version: Bun.version,
      kind: 'runtime',
      license: 'MIT AND LGPL-2.1-or-later',
      chosen: 'MIT AND LGPL-2.1-or-later',
      url: 'https://bun.com',
      source: `https://github.com/oven-sh/bun/tree/bun-v${Bun.version} (WebKit/JavaScriptCore: https://github.com/oven-sh/WebKit)`,
      note:
        'Compiled into the standalone fretline-mcp binary (not the .mcpb extension, which runs on Node). ' +
        'Statically links JavaScriptCore/WebKit (LGPL-2) and the libraries listed in its licence below. ' +
        `To relink it with a modified JavaScriptCore, build Bun from source as its licence describes, then run ${PRODUCT_NAME}'s ` +
        'packages/mcp-server build with it.',
    },
    texts: ['@texts/bun-LICENSE.md', '@texts/LGPL-2.1.txt'],
    flavours: ['mcp'],
  },
];

/** Optional downloads: not part of the build, listed so users know what they get. */
const OPTIONAL: Record<Flavour, string[]> = {
  desktop: ['GeneralUser GS SoundFont (Settings → Sound, optional download): GeneralUser GS License v2.0, shipped with its licence file.'],
  web: ['GeneralUser GS SoundFont (Settings → Sound, optional download): GeneralUser GS License v2.0, served with its licence file.'],
  mcp: [],
};

function readText(path: string): string {
  const full = path.startsWith('@alphatab/')
    ? join(alphaTabDir(), path.slice('@alphatab/'.length))
    : path.startsWith('@texts/')
      ? join(TEXTS, path.slice('@texts/'.length))
      : join(ROOT, path);
  return normalise(readFileSync(full, 'utf8'));
}

const appVersion = () =>
  (JSON.parse(readFileSync(join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8')) as { version: string }).version;

/** Everything one build ships, with licence texts. Throws on a licence outside the allowlist. */
export function collect(flavour: Flavour): Notices {
  const texts = new TextTable();
  const components: Component[] = [];
  const problems: string[] = [];

  for (const p of shippedNpm(flavour)) {
    const dir = packageDir(p);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const expr = npmLicense(pkg);
    const extra = NPM_NOTES[p.name];
    const r = expr ? resolve(expr, licenseFiles(dir, extra?.files), p.name) : null;
    if (!r) {
      problems.push(`npm ${p.name}@${p.version}: licence "${expr}" is not on the allowlist (licenses/spdx.ts)`);
      continue;
    }
    const ids = r.texts.map((t) => texts.add(t));
    for (const m of r.missing) ids.push(texts.add(standardText(m)));
    const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
    const repoUrl = repo
      ? String(repo)
          .replace(/^git\+/, '')
          .replace(/\.git$/, '')
          .replace(/^(github:)?([\w.-]+\/[\w.-]+)$/, 'https://github.com/$2')
      : undefined;
    const url = (pkg.homepage as string | undefined) ?? repoUrl;
    const chosen = r.chosen.join(' AND ');
    const author = extra?.copyright ?? (typeof pkg.author === 'string' ? pkg.author : pkg.author?.name);
    components.push({
      name: p.name,
      version: p.version,
      kind: 'npm',
      license: expr,
      chosen,
      url: url ?? `https://www.npmjs.com/package/${p.name}`,
      source:
        extra?.source?.replace('{version}', p.version) ??
        (/MPL|LGPL/.test(chosen) ? `https://www.npmjs.com/package/${p.name}/v/${p.version}` : undefined),
      note:
        [
          extra?.note,
          r.missing.length
            ? `The package has no licence file; the standard ${r.missing.join(', ')} text applies${author ? `, copyright ${author}` : ''}.`
            : '',
        ]
          .filter(Boolean)
          .join(' ') || undefined,
      texts: ids,
      notices: r.notices.map((t) => texts.add(t)),
    });
  }

  if (flavour === 'desktop') {
    const cargo = loadCargo();
    for (const c of cargo.crates) {
      if (!choices(c.license, c.name).length) problems.push(`crate ${c.name}@${c.version}: licence "${c.license}" is not on the allowlist`);
      components.push({
        name: c.name,
        version: c.version,
        kind: 'crate',
        license: c.license,
        chosen: c.chosen,
        url: c.repository,
        source: /MPL|LGPL/.test(c.chosen) ? `https://crates.io/crates/${c.name}/${c.version}` : undefined,
        note: c.standardText
          ? `The crate has no licence file; the standard ${c.standardText.join(', ')} text applies${c.authors ? `, copyright ${c.authors}` : ''}.`
          : undefined,
        texts: c.texts.map((i) => texts.add(cargo.texts[i]!)),
        notices: c.notices.map((i) => texts.add(cargo.texts[i]!)),
      });
    }
  }

  for (const e of EXTRAS) {
    if (!e.flavours.includes(flavour)) continue;
    if (!choices(e.component.license, e.component.name === 'Bun runtime' ? 'bun-runtime' : e.component.name).length) {
      problems.push(`${e.component.name}: licence "${e.component.license}" is not on the allowlist`);
    }
    components.push({
      ...e.component,
      texts: e.texts.map((f) => texts.add(readText(f))),
      notices: (e.notices ?? []).map((f) => texts.add(readText(f))),
    });
  }

  if (problems.length) throw new Error(`Third-party licence problems:\n  ${problems.join('\n  ')}`);
  const version = appVersion();
  return {
    flavour,
    app: { name: PRODUCT_NAME, version, copyright: COPYRIGHT, license: 'GPL-3.0-or-later', source: `${REPO}/tree/v${version}` },
    components,
    texts: texts.list,
  };
}

const RULE = '='.repeat(78);
const label = (c: Component) => `${c.name}${c.version ? ` ${c.version}` : ''}`;

/** The plain-text notices file. */
export function render(n: Notices): string {
  const out: string[] = [
    'THIRD-PARTY SOFTWARE NOTICES',
    `${n.app.name} ${n.app.version}: ${DESCRIPTION[n.flavour]}`,
    '',
    n.app.name,
    n.app.copyright,
    `${n.app.name} is free software under the GNU General Public License, version 3 or later.`,
    `Source code: ${n.app.source}`,
    '',
    `${n.app.name} includes the third-party components below. Each is used under the licence shown`,
    'and its licence texts and notices follow. Where a component offers a choice of licences, the',
    `licence shown in brackets is the one ${n.app.name} uses.`,
    '',
    RULE,
    `COMPONENTS (${n.components.length})`,
    RULE,
    '',
  ];
  for (const c of n.components) {
    out.push(`${label(c)}: ${c.license}${c.chosen !== c.license ? ` [${c.chosen}]` : ''}`);
    if (c.url) out.push(`  ${c.url}`);
    if (c.source) out.push(`  Source code: ${c.source}`);
    if (c.note) out.push(`  ${c.note}`);
  }
  if (OPTIONAL[n.flavour].length)
    out.push('', 'Optional downloads, not part of this build:', ...OPTIONAL[n.flavour].map((l) => `  - ${l}`));

  const section = (title: string, key: 'texts' | 'notices') => {
    const users = new Map<number, Component[]>();
    for (const c of n.components) for (const i of c[key]) users.set(i, [...(users.get(i) ?? []), c]);
    if (!users.size) return;
    out.push('', RULE, title, RULE);
    for (const [i, cs] of [...users].sort((a, b) => a[0] - b[0])) {
      out.push('', '-'.repeat(78), `Applies to: ${cs.map(label).join(', ')}`, '-'.repeat(78), '', n.texts[i]!.trimEnd());
    }
  };
  section('NOTICES', 'notices');
  section('LICENCE TEXTS', 'texts');
  return out.join('\n') + '\n';
}

/** Write THIRD_PARTY_NOTICES.txt and notices.json for `flavour` into `dir`. */
export function writeNotices(flavour: Flavour, dir: string): Notices {
  const n = collect(flavour);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'THIRD_PARTY_NOTICES.txt'), render(n));
  writeFileSync(join(dir, 'notices.json'), JSON.stringify(n));
  return n;
}

if (import.meta.main) {
  const [flavour, dir] = process.argv.slice(2) as [Flavour, string];
  if (!['desktop', 'web', 'mcp'].includes(flavour) || !dir) {
    console.error('usage: bun licenses/notices.ts <desktop|web|mcp> <out-dir>');
    process.exit(2);
  }
  const n = writeNotices(flavour, dir);
  console.log(`${n.components.length} components, ${n.texts.length} texts → ${join(dir, 'THIRD_PARTY_NOTICES.txt')}`);
}
