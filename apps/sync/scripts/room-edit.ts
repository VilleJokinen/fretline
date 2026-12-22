// Change a room's backup file before putting it back: take one song out (a content report), or sign
// every device out of the room (stolen device keys). Works on files only; room-backup.ts moves them
// (README.md, "Taking one song out of a room" and "Signing everyone out of a room"):
//
//   bun scripts/room-edit.ts songs room.ndjson
//   bun scripts/room-edit.ts remove-song room.ndjson edited.ndjson <song id>
//   bun scripts/room-edit.ts sign-out room.ndjson edited.ndjson

type Line = { t: string; r: Record<string, unknown> };

function parse(text: string): { head: string; rows: Line[]; end: Record<string, unknown> } {
  const lines = text.split('\n').filter((l) => l.trim());
  const end = JSON.parse(lines.at(-1) ?? '{}') as Record<string, unknown>;
  if (lines.length < 2 || !lines[0]!.includes('"fretline":"room-backup"') || end.end !== true)
    throw new Error('Not a complete room backup.');
  return { head: lines[0]!, rows: lines.slice(1, -1).map((l) => JSON.parse(l) as Line), end };
}

function keep(text: string, wanted: (l: Line) => boolean): string {
  const { head, rows, end } = parse(text);
  const kept = rows.filter(wanted);
  return [head, ...kept.map((l) => JSON.stringify(l)), JSON.stringify({ ...end, rows: kept.length })].join('\n') + '\n';
}

/** The room's songs with their titles, to find the one a report is about. */
export function songsIn(text: string): { id: string; title: string }[] {
  const { rows } = parse(text);
  const titles = new Map(rows.filter((l) => l.t === 'state' && l.r.k === 'meta/title').map((l) => [l.r.song, String(l.r.v)]));
  return rows.filter((l) => l.t === 'songs').map((l) => ({ id: String(l.r.id), title: titles.get(l.r.id) ?? '' }));
}

/** The room without one song: its content, edit history, notes and take list. */
export function removeSong(text: string, song: string): string {
  if (!songsIn(text).some((s) => s.id === song)) throw new Error(`No song ${song} in this backup.`);
  return keep(text, (l) => (l.t === 'songs' ? l.r.id !== song : l.r.song !== song));
}

/** The room with no device keys and no open invites. Members, songs and takes stay. */
export const signOutAll = (text: string): string => keep(text, (l) => l.t !== 'devices' && l.t !== 'invites');

if (import.meta.main) {
  const [cmd, from, to, song] = process.argv.slice(2);
  try {
    if (cmd === 'songs' && from) for (const s of songsIn(await Bun.file(from).text())) console.log(`${s.id}  ${s.title}`);
    else if (from && to && ((cmd === 'remove-song' && song) || cmd === 'sign-out')) {
      const text = await Bun.file(from).text();
      await Bun.write(to, cmd === 'sign-out' ? signOutAll(text) : removeSong(text, song!));
      console.log(`Wrote ${to}. ${from} still has everything: delete it when you no longer need it.`);
    } else {
      console.error('usage: bun scripts/room-edit.ts songs <file>\n       … remove-song <file> <new file> <song id>\n       … sign-out <file> <new file>'); // prettier-ignore
      process.exit(2);
    }
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
