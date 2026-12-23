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
  /** Download and verify the update found by the last check. The app keeps running. */
  downloadUpdate(onProgress: (p: UpdateProgress) => void): Promise<void>;
  /** Install the downloaded update and restart, without any close handler running. Resolves only on failure paths. */
  installUpdate(): Promise<void>;
  /** Called with the new version after the app replaced an outdated MCP server at startup. */
  onServerUpdated(fn: (version: string) => void): void;
}

export interface UpdateSteps {
  /** Why the app must not restart now (a recording is running, say), or null. */
  blocker(): string | null;
  download(): Promise<void>;
  /** Write everything not on disk yet. False when something couldn't be kept. */
  save(): Promise<boolean>;
  install(): Promise<void>;
}

/**
 * "Update and restart". The installer ends the app without the window's close handlers, so
 * everything is saved here, after the download: the user can go on working while it runs.
 */
export async function runUpdate(steps: UpdateSteps): Promise<void> {
  const check = () => {
    const why = steps.blocker();
    if (why) throw new Error(why);
  };
  check();
  await steps.download();
  check();
  if (!(await steps.save())) throw new Error('Your last edits couldn’t be saved, so nothing was installed. Save them, then try again.');
  check();
  await steps.install();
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
