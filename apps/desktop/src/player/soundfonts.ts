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
