/**
 * Loads a part of the app that is a file of its own, in a way that can be tried again.
 *
 * Browsers differ in what a failed `import()` leaves behind: Chrome before 159 remembers it, for the file itself and for
 * every file that one imports, and answers each later try with the same error until the page is reloaded, without asking
 * the server. So the files are fetched first, which nobody remembers, and imported only when all have arrived. (Importing
 * again under another address, `?retry=1`, would not help for the files it imports, and could give one of them a second
 * copy with a state of its own.)
 *
 * The list of files comes from Vite's preload helper, which wraps every `import()` in the built browser version: the plugin
 * `retryableImports` in vite.config.ts has it call `arrived` first. In development and in the desktop app, where the files
 * are on the disk, `loadable` is a plain import.
 */
let asked = false;
const here = new Set<string>();

export function loadable<T>(load: () => Promise<T>): Promise<T> {
  // The helper is called at once, so this reaches only the `import()` inside `load`.
  asked = true;
  try {
    return load();
  } finally {
    asked = false;
  }
}

/** Nothing to wait for unless `loadable` asked: what the app starts with goes the short way. */
export function arrived(files: readonly string[] = [], base = import.meta.env.BASE_URL): Promise<unknown> | undefined {
  if (!asked) return;
  return Promise.all(
    files.map(async (file) => {
      if (!file.endsWith('.js') || here.has(file)) return;
      const answer = await fetch(base + file);
      if (!answer.ok) throw new Error(`${file}: ${answer.status}`);
      // All of it, so that the browser has it at hand for the import.
      await answer.arrayBuffer();
      here.add(file);
    }),
  );
}
