// Download addresses (docs/12-dev-setup.md#download-hosts), from /downloads.json. The Rust shell reads the
// same file (src-tauri/src/downloads.rs), so the app, latest.json and the release workflow agree.
//
// Layout, the same on both hosts below their base:
//   GitHub:  https://github.com/<repo>/releases/download/<tag>/<file>   latest: …/releases/latest/download/latest.json
//   primary: <primary>/releases/<tag>/<file>                             latest: <primary>/latest.json
//
// Usage: bun scripts/downloads.ts asset <tag> <file>   prints the URLs to try, best first, one per line
//        bun scripts/downloads.ts latest               the same for latest.json
//        bun scripts/downloads.ts primary              the primary base, or nothing while it is unset

import config from '../../../downloads.json';

export interface DownloadConfig {
  /** Base URL of the own download host, without a trailing slash; null while downloads stay on GitHub. */
  primary: string | null;
  /** owner/repo whose GitHub Releases are the fallback (and, while primary is null, the only host). */
  github: string;
}

export const DOWNLOADS: DownloadConfig = { primary: config.primary, github: config.github };

/** Throws when the config can't work: a primary that isn't https, has a trailing slash, or a bad repo name. */
export function checkConfig(c: DownloadConfig): void {
  if (c.primary !== null) {
    if (!/^https:\/\/[^/\s]+(\/[^\s]*)?$/.test(c.primary)) throw new Error(`downloads.json primary must be an https URL: ${c.primary}`);
    if (c.primary.endsWith('/')) throw new Error('downloads.json primary must not end with /');
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(c.github)) throw new Error(`downloads.json github must be owner/repo: ${c.github}`);
}

/** Bases that hold `<tag>/<file>`, best first. */
export function releaseBases(c: DownloadConfig = DOWNLOADS): string[] {
  const github = `https://github.com/${c.github}/releases/download`;
  return c.primary ? [`${c.primary}/releases`, github] : [github];
}

/** Where a release asset can be downloaded, best first. */
export function assetUrls(tag: string, file: string, c: DownloadConfig = DOWNLOADS): string[] {
  return releaseBases(c).map((b) => `${b}/${tag}/${encodeURIComponent(file)}`);
}

/** The updater's endpoints: the newest release's latest.json, best first. */
export function latestJsonUrls(c: DownloadConfig = DOWNLOADS): string[] {
  const github = `https://github.com/${c.github}/releases/latest/download/latest.json`;
  return c.primary ? [`${c.primary}/latest.json`, github] : [github];
}

if (import.meta.main) {
  checkConfig(DOWNLOADS);
  const [cmd, tag, file] = process.argv.slice(2);
  if (cmd === 'asset' && tag && file) console.log(assetUrls(tag, file).join('\n'));
  else if (cmd === 'latest') console.log(latestJsonUrls().join('\n'));
  else if (cmd === 'primary') console.log(DOWNLOADS.primary ?? '');
  else {
    console.error('usage: bun scripts/downloads.ts asset <tag> <file> | latest | primary');
    process.exit(2);
  }
}
