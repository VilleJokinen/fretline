/** In-app updates from GitHub releases (docs/12#releases). The Rust shell checks, verifies and installs. */

export interface UpdateInfo {
  version: string;
  currentVersion: string;
  /** Release notes (Markdown), when the release has any. */
  notes: string | null;
}

export interface UpdateProgress {
  downloaded: number;
  /** Null when the server sent no length. */
  total: number | null;
}

/** Update actions the desktop shell offers; absent in the browser build. */
export interface UpdateBridge {
  /** The newer release, or null when this is the latest (or a development build). */
  checkForUpdate(): Promise<UpdateInfo | null>;
  /** Download, verify and install the update found by the last check, then restart. Resolves only on failure paths. */
  installUpdate(onProgress: (p: UpdateProgress) => void): Promise<void>;
  /** Called with the new version after the app replaced an outdated MCP server at startup. */
  onServerUpdated(fn: (version: string) => void): void;
}

/** Offer an update found by an automatic check unless the user skipped that version. A manual check always offers it. */
export function shouldOffer(info: UpdateInfo | null, skipVersion: string | null, manual: boolean): info is UpdateInfo {
  return info !== null && (manual || info.version !== skipVersion);
}

/** "12.3 / 40.1 MB", or "12.3 MB" without a total. */
export function progressLabel(p: UpdateProgress): string {
  const mb = (n: number) => (n / 1_048_576).toFixed(1);
  return p.total ? `${mb(p.downloaded)} / ${mb(p.total)} MB` : `${mb(p.downloaded)} MB`;
}

/**
 * The change lines of GitHub's generated release notes, for the banner: list items without
 * the bullet and the "by @user in <PR url>" suffix. Headings and the changelog link are dropped.
 */
export function notesSummary(notes: string | null, maxLines = 6): string[] {
  if (!notes) return [];
  return notes
    .split(/\r?\n/)
    .filter((l) => /^\s*[-*]\s+/.test(l))
    .map((l) =>
      l
        .replace(/^\s*[-*]\s+/, '')
        .replace(/\s+by @\S+ in \S+$/, '')
        .trim(),
    )
    .filter((l) => l.length > 0)
    .slice(0, maxLines);
}
