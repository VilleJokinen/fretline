// The icons in use (docs/38-design.md#icons, docs/adr/0016-bundled-font-and-icons.md). Writes src/ui/icons/.
//   bun run icons            write a component for each icon below, and remove the ones that left the list
//   bun run icons --check    fail if the folder doesn't match the list (test/icons.test.ts, as `bun run test` does)
//
// A new icon is one line here and one run. Look for names on https://phosphoricons.com. `regular` is the resting
// form, `toggles` also has the filled one (<Metronome on />), `fill` is filled always, `bold` is for under 16 px, and `line` is
// the resting form of one that is also filled or bold here.
// Import an icon only where it is used: a component costs nothing until a screen that shows it is loaded.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const PHOSPHOR: Record<'regular' | 'toggles' | 'fill' | 'bold' | 'line', string[]> = {
  regular: [
    'arrow-circle-up',
    'arrow-clockwise',
    'arrow-counter-clockwise',
    'arrow-line-left',
    'arrow-line-right',
    'align-left',
    'arrows-clockwise',
    'arrows-horizontal',
    'arrows-out-line-horizontal',
    'arrows-vertical',
    'article',
    'clipboard-text',
    'clock',
    'clock-counter-clockwise',
    'copy',
    'copy-simple',
    'corners-in',
    'corners-out',
    'download-simple',
    'export',
    'eye-slash',
    'file-arrow-down',
    'file-arrow-up',
    'file-audio',
    'folder-open',
    'guitar',
    'headphones',
    'link-simple',
    'list',
    'magnet-straight',
    'magnifying-glass',
    'magnifying-glass-minus',
    'magnifying-glass-plus',
    'music-notes-plus',
    'note',
    'palette',
    'pencil-line',
    'pencil-simple',
    'question',
    'repeat',
    'rows',
    'rows-plus-bottom',
    'scissors',
    'selection',
    'share-network',
    'sign-out',
    'sliders-horizontal',
    'sort-ascending',
    'sparkle',
    'tag',
    'text-aa',
    'trash',
    'user',
    'user-plus',
    'users',
    'waveform',
    'wifi-slash',
    'x-circle',
  ],
  toggles: [
    'chart-line-up',
    'cloud-arrow-up',
    'cursor',
    'eye',
    'faders',
    'gear-six',
    'hand-tap',
    'house',
    'info',
    'keyboard',
    'metronome',
    'microphone',
    'music-notes',
    'paint-brush',
    'piano-keys',
    'plugs-connected',
    'sidebar-simple',
    'speaker-high',
    'speaker-slash',
    'star',
    'trend-up',
    'user-circle',
    'user-sound',
    'users-three',
    'wrench',
  ],
  fill: ['pause', 'play', 'record', 'skip-back', 'stop', 'warning'],
  bold: [
    'arrow-down',
    'arrow-left',
    'arrow-right',
    'arrow-up',
    'caret-down',
    'caret-left',
    'caret-right',
    'check',
    'dots-three',
    'dots-three-vertical',
    'minus',
    'plus',
    'x',
  ],
  // In a menu, beside regular ones: PlayLine.
  line: ['arrow-down', 'arrow-up', 'pause', 'play', 'plus'],
};

/** What Phosphor lacks, drawn as lines on its grid. */
const OWN: Record<string, string> = {
  Drums:
    'M220 104c0 22.1-41.2 40-92 40s-92-17.9-92-40 41.2-40 92-40 92 17.9 92 40ZM36 104v64c0 22 41 40 92 40s92-18 92-40v-64M92 141v62M164 141v62M150 78l66-46',
  Bass: 'M126 118 206 38m-8-14 34 34M126 118c-18-22-40-20-52-4-8 12-6 22-22 30-24 12-28 44-8 64s52 16 64-8c8-16 18-14 30-22 16-12 18-34-4-52M104 164a12 12 0 1 1-24 0 12 12 0 1 1 24 0Z',
};

const DIR = join(import.meta.dir, '../src/ui/icons');
const ASSETS = join(dirname(Bun.resolveSync('@phosphor-icons/core/package.json', import.meta.dir)), 'assets');

/** The outline of a Phosphor icon. Each is one or more paths in one colour. */
function outline(name: string, weight: 'regular' | 'fill' | 'bold'): string {
  const file = join(ASSETS, weight, weight === 'regular' ? `${name}.svg` : `${name}-${weight}.svg`);
  const svg = readFileSync(file, 'utf8');
  const paths = [...svg.matchAll(/<path d="([^"]+)"\/>/g)].map((m) => m[1]!);
  const others = svg.replace(/<\/?svg[^>]*>|<path d="[^"]+"\/>/g, '').trim();
  if (!paths.length || others) throw new Error(`${name} (${weight}) is not made of plain paths: ${others}`);
  return paths.join('');
}

const pascal = (name: string) => name.replace(/(^|-)(\w)/g, (_, _dash, c: string) => c.toUpperCase());
const HEAD = `<!-- Written by scripts/icons.ts. Change the list there. -->\n<script lang="ts">\n  import Icon, { type IconProps } from '../Icon.svelte';\n\n`;

/** File name → content: the components, and Phosphor's licence for the notices (licenses/notices.ts). */
export function icons(): Map<string, string> {
  const files = new Map<string, string>([['LICENSE.txt', readFileSync(join(ASSETS, '../LICENSE'), 'utf8')]]);
  for (const [kind, names] of Object.entries(PHOSPHOR))
    for (const name of names) {
      const file = `${pascal(name)}${kind === 'line' ? 'Line' : ''}.svelte`;
      if (files.has(file)) throw new Error(`${name} is on the list twice`);
      files.set(
        file,
        kind === 'toggles'
          ? `${HEAD}  let { size, on }: IconProps = $props();\n</script>\n\n<Icon\n  {size}\n  d={on\n    ? '${outline(name, 'fill')}'\n    : '${outline(name, 'regular')}'}\n/>\n`
          : `${HEAD}  let { size }: IconProps = $props();\n</script>\n\n<Icon\n  {size}\n  d="${outline(name, kind === 'line' ? 'regular' : (kind as 'regular' | 'fill' | 'bold'))}"\n/>\n`,
      );
    }
  for (const [name, d] of Object.entries(OWN))
    files.set(`${name}.svelte`, `${HEAD}  let { size }: IconProps = $props();\n</script>\n\n<Icon\n  {size}\n  drawn\n  d="${d}"\n/>\n`);
  return files;
}

/** Git on Windows may check text files out with other line ends. */
const lf = (s: string) => s.replaceAll('\r\n', '\n');

/** Files that are missing, different or no longer on the list. */
export function outdated(): string[] {
  const want = icons();
  const have = existsSync(DIR) ? readdirSync(DIR) : [];
  return [
    ...[...want].filter(([f, code]) => !have.includes(f) || lf(readFileSync(join(DIR, f), 'utf8')) !== lf(code)).map(([f]) => f),
    ...have.filter((f) => !want.has(f)),
  ].sort();
}

if (import.meta.main) {
  const wrong = outdated();
  if (process.argv.includes('--check')) {
    if (wrong.length) {
      console.error(`src/ui/icons/ doesn't match scripts/icons.ts: ${wrong.join(', ')}. Run bun run icons.`);
      process.exit(1);
    }
  } else {
    const want = icons();
    mkdirSync(DIR, { recursive: true });
    for (const f of wrong) {
      const code = want.get(f);
      if (code === undefined) rmSync(join(DIR, f));
      else writeFileSync(join(DIR, f), code);
    }
    console.log(`${want.size - 1} icons, ${wrong.length} written or removed`);
  }
}
