// Finding a package's licence and NOTICE files and matching them to the licence we take.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { choices, type Conjunction } from './spdx.ts';

const NAME = /^(licen[cs]e|copying|notice|copyright|unlicense|third[-_]party)/i;

/** Which licence a file holds, from its name first and its text second. 'NOTICE' for notice files. */
export function classify(name: string, text: string): string | null {
  const n = name.toLowerCase();
  if (/^notice/.test(n)) return 'NOTICE';
  const byName: [RegExp, string][] = [
    [/mit/, 'MIT'],
    [/apache/, 'Apache-2.0'],
    [/zlib/, 'Zlib'],
    [/unicode/, 'Unicode-3.0'],
    [/boost|bsl/, 'BSL-1.0'],
    [/cc0/, 'CC0-1.0'],
    [/unlicense/, 'Unlicense'],
    [/mpl/, 'MPL-2.0'],
    [/isc/, 'ISC'],
    [/bsd/, 'BSD-3-Clause'],
    [/lgpl/, 'LGPL'],
  ];
  for (const [re, id] of byName) if (re.test(n.replace(/^(licen[cs]e|copying)/, ''))) return id;
  const t = text.slice(0, 6000).replace(/\s+/g, ' ');
  if (/Apache License[\s\S]{0,40}Version 2\.0/i.test(t)) return 'Apache-2.0';
  if (/Mozilla Public License,? (Version|v\.?) ?2\.0/i.test(t)) return 'MPL-2.0';
  if (/SIL OPEN FONT LICENSE/i.test(t)) return 'OFL-1.1';
  if (/Boost Software License/i.test(t)) return 'BSL-1.0';
  if (/UNICODE LICENSE|Unicode, Inc\./i.test(t)) return 'Unicode-3.0';
  if (/This is free and unencumbered software released into the public domain/i.test(t)) return 'Unlicense';
  if (/CC0|Creative Commons (Legal Code|Zero)/i.test(t)) return 'CC0-1.0';
  if (/Community Data License Agreement/i.test(t)) return 'CDLA-Permissive-2.0';
  if (/Permission to use, copy, modify, and(\/or)? distribute this software for any purpose/i.test(t)) return 'ISC';
  if (/Permission is hereby granted, free of charge/i.test(t)) return 'MIT';
  if (/Redistribution and use in source and binary forms/i.test(t)) {
    return /Neither the name|names of its contributors/i.test(t) ? 'BSD-3-Clause' : 'BSD-2-Clause';
  }
  if (/This software is provided 'as-is'/i.test(t)) return 'Zlib';
  if (/GNU LESSER GENERAL PUBLIC LICENSE/i.test(t)) return 'LGPL';
  return null;
}

export interface LicenseFile {
  name: string;
  license: string | null;
  text: string;
}

export function licenseFiles(dir: string, extra: string[] = []): LicenseFile[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const picked = new Set(names.filter((n) => NAME.test(n) && !/\.(rs|ts|js|mjs|cjs|py|json|toml|html|sh)$/i.test(n)));
  for (const e of extra) picked.add(e);
  const out: LicenseFile[] = [];
  for (const name of [...picked].sort()) {
    const path = join(dir, name);
    try {
      if (!statSync(path).isFile()) continue;
    } catch {
      continue;
    }
    const text = normalise(readFileSync(path, 'utf8'));
    if (!text.trim()) continue;
    out.push({ name, license: classify(name.split(/[\\/]/).pop()!, text), text });
  }
  return out;
}

export const normalise = (text: string) =>
  text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim() + '\n';

const sameFamily = (want: string, got: string | null) => {
  if (!got) return false;
  const base = want.replace(/ WITH .*/, '');
  if (got === base) return true;
  if (base.startsWith('BSD') && got.startsWith('BSD')) return true;
  if (base.startsWith('Unicode') && got.startsWith('Unicode')) return true;
  if (base === 'MIT-0' && got === 'MIT') return true;
  return false;
};

export interface Resolved {
  /** The option of the expression we take, e.g. ['MIT']. */
  chosen: Conjunction;
  /** Licence texts for `chosen`, from the package, in order. */
  texts: string[];
  /** NOTICE files (Apache-2.0 §4(d)) and other files we must pass on. */
  notices: string[];
  /** Licences in `chosen` with no text in the package: the caller adds the standard text. */
  missing: string[];
}

/**
 * Pick the licence option to take and the files that carry it. Prefers an allowed option whose
 * texts the package actually ships. Returns null when no option is allowed.
 */
export function resolve(expr: string, files: LicenseFile[], component?: string): Resolved | null {
  const options = choices(expr, component);
  if (!options.length) return null;
  const licences = files.filter((f) => f.license !== 'NOTICE');
  let best: Resolved | null = null;
  for (const chosen of options) {
    const texts: string[] = [];
    const missing: string[] = [];
    for (const id of chosen) {
      let match = licences.filter((f) => sameFamily(id, f.license));
      // A lone unclassified LICENSE file in a single-licence package is that licence.
      if (!match.length && options.length === 1 && chosen.length === 1 && licences.length === 1 && licences[0]!.license === null) {
        match = licences;
      }
      if (match.length) texts.push(...match.map((f) => f.text));
      else missing.push(id);
    }
    // Pass on NOTICE files and anything we could not classify (e.g. ring's LICENSE, which explains
    // which licence covers which part); leave out texts of licences we did not take.
    const used = new Set(texts);
    const notices = files.filter((f) => f.license === 'NOTICE' || (f.license === null && !used.has(f.text))).map((f) => f.text);
    const r = { chosen, texts: [...used], notices, missing };
    if (!missing.length) return r;
    best ??= r;
  }
  return best;
}
