/**
 * SoundFonts beyond the built-in SONiVOX bank (docs/06#soundfonts). The desktop
 * app keeps them in `<data dir>/soundfonts/`; the browser build only holds files
 * added this session, in memory.
 */

export interface SoundFontFile {
  name: string;
  size: number;
}

export interface SoundFontBackend {
  list(): Promise<SoundFontFile[]>;
  read(name: string): Promise<Uint8Array>;
  /** Store a user's .sf2/.sf3; resolves to its stored name. */
  add(name: string, bytes: Uint8Array): Promise<string>;
  remove(name: string): Promise<void>;
  /** Download the better-sounds pack; desktop only. Resolves to its stored name. */
  downloadPack?(onProgress: (fraction: number) => void): Promise<string>;
}

/** `settings.audio.soundFont` value for the built-in bank. */
export const BUILTIN_SOUNDFONT = 'default';

/** The optional download; must match PACK_FILE in src-tauri/src/soundfonts.rs. */
export const PACK = {
  file: 'GeneralUser-GS-2.0.3.sf2',
  label: 'GeneralUser GS (better sounds)',
  sizeMb: 31,
} as const;

/** Where the browser build serves the pack from (same origin: GitHub release assets send no CORS headers). */
export const PACK_WEB_URL = `${import.meta.env.BASE_URL}soundfonts/${PACK.file}`;

/** SF2 and SF3 both start with a RIFF header of form `sfbk`. */
export function looksLikeSoundFont(bytes: Uint8Array): boolean {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  return bytes.length > 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'sfbk';
}

export function soundFontLabel(name: string): string {
  if (name === BUILTIN_SOUNDFONT) return 'Built-in (basic)';
  if (name === PACK.file) return PACK.label;
  return name.replace(/\.sf[23]$/i, '');
}

export class MemorySoundFonts implements SoundFontBackend {
  private files = new Map<string, Uint8Array>();
  async list(): Promise<SoundFontFile[]> {
    return [...this.files].map(([name, b]) => ({ name, size: b.length })).sort((a, b) => a.name.localeCompare(b.name));
  }
  async read(name: string): Promise<Uint8Array> {
    const b = this.files.get(name);
    if (!b) throw new Error(`${name} is not available`);
    return b;
  }
  async add(name: string, bytes: Uint8Array): Promise<string> {
    const base = name.split(/[/\\]/).pop()!.trim();
    if (!/\.sf[23]$/i.test(base)) throw new Error('a SoundFont must be an .sf2 or .sf3 file');
    if (!looksLikeSoundFont(bytes)) throw new Error(`${base} is not a SoundFont`);
    this.files.set(base, bytes);
    return base;
  }
  async remove(name: string): Promise<void> {
    this.files.delete(name);
  }
}

const DB = 'fretline-soundfonts';
const STORE = 'files';

function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE, mode);
      const req = run(tx.objectStore(STORE));
      tx.oncomplete = () => {
        open.result.close();
        resolve(req.result);
      };
      tx.onerror = tx.onabort = () => reject(tx.error);
    };
  });
}

/**
 * Browser build: SoundFonts persist in IndexedDB (user files and the downloaded pack), so a
 * 31 MB download happens once. Falls back to nothing special if storage is blocked: errors surface
 * as toasts through the app.
 */
export class BrowserSoundFonts implements SoundFontBackend {
  constructor(private readonly packUrl: string = PACK_WEB_URL) {}

  async list(): Promise<SoundFontFile[]> {
    const [keys, sizes] = await Promise.all([
      idb<IDBValidKey[]>('readonly', (s) => s.getAllKeys()),
      idb<Uint8Array[]>('readonly', (s) => s.getAll()),
    ]);
    return keys.map((k, i) => ({ name: String(k), size: sizes[i]!.length })).sort((a, b) => a.name.localeCompare(b.name));
  }

  async read(name: string): Promise<Uint8Array> {
    const b = await idb<Uint8Array | undefined>('readonly', (s) => s.get(name));
    if (!b) throw new Error(`${name} is not available`);
    return b;
  }

  async add(name: string, bytes: Uint8Array): Promise<string> {
    const base = name.split(/[/\\]/).pop()!.trim();
    if (!/\.sf[23]$/i.test(base)) throw new Error('a SoundFont must be an .sf2 or .sf3 file');
    if (!looksLikeSoundFont(bytes)) throw new Error(`${base} is not a SoundFont`);
    await idb('readwrite', (s) => s.put(bytes, base));
    return base;
  }

  async remove(name: string): Promise<void> {
    await idb('readwrite', (s) => s.delete(name));
  }

  async downloadPack(onProgress: (fraction: number) => void): Promise<string> {
    const res = await fetch(this.packUrl);
    if (!res.ok || !res.body) throw new Error(`the server answered ${res.status}`);
    const total = Number(res.headers.get('content-length')) || PACK.sizeMb * 1024 * 1024;
    const chunks: Uint8Array[] = [];
    let got = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onProgress(Math.min(1, got / total));
    }
    const bytes = new Uint8Array(got);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.length;
    }
    if (!looksLikeSoundFont(bytes)) throw new Error('the download is not a SoundFont (is the pack hosted on this site?)');
    return this.add(PACK.file, bytes);
  }
}
