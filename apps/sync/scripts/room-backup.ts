// Export a room from a sync server, restore it into another (or the same), and check the result.
// Uses the operator's /admin/ API (README.md, "Backups and restore"). The admin token comes from
// the environment, never the command line, so it stays out of shell history:
//
//   FRETLINE_ADMIN_TOKEN=…  bun scripts/room-backup.ts export --server https://sync.example --room <id> --out room.ndjson
//   FRETLINE_ADMIN_TOKEN=…  bun scripts/room-backup.ts import --server http://127.0.0.1:8788 --file room.ndjson [--room <id>] [--replace]
//   FRETLINE_ADMIN_TOKEN=… FRETLINE_ADMIN_TOKEN_TO=… \
//     bun scripts/room-backup.ts copy --from <url> --room <id> --to <url> [--key <device key>] [--out room.ndjson]
//
// `copy` exports, imports into a new room on the other server, exports that room again and
// compares every row, then (with --key, a device key of the old room) connects over WebSocket
// as that member and checks that each song arrives exactly as it was.

import { LIVE_PROTOCOL, type Json, type ServerMsg } from '@fretline/song-core/live';

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const flag = (name: string) => args.includes(`--${name}`);

function need(v: string | undefined, what: string): string {
  if (!v) {
    console.error(`Missing ${what}.`);
    process.exit(2);
  }
  return v;
}

const tokenFrom = () => need(process.env.FRETLINE_ADMIN_TOKEN, 'FRETLINE_ADMIN_TOKEN in the environment');
const tokenTo = () => process.env.FRETLINE_ADMIN_TOKEN_TO ?? tokenFrom();
const base = (url: string) => url.replace(/\/+$/, '');

async function exportRoom(server: string, token: string, room: string): Promise<string> {
  const res = await fetch(`${base(server)}/admin/rooms/${room}/export`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Export failed: ${res.status} ${await res.text()}`);
  const text = await res.text();
  if (!text.trimEnd().endsWith('}') || !text.includes('"end":true')) throw new Error('Export is cut off.');
  return text;
}

interface Imported {
  room: string;
  rows: number;
  from: string;
  members: { id: string; role: string; account: string | null }[];
  /** Takes unlisted because their audio isn't in this server's R2. */
  missingAudio: { song: string; id: string; name: string }[];
  /** Members whose account isn't in this server's database (README, "Restore runbook"). */
  accountsMissing?: { account: string; role: string }[];
}

async function importRoom(server: string, token: string, text: string, room?: string, replace = false): Promise<Imported> {
  const url = room ? `${base(server)}/admin/rooms/${room}/import${replace ? '?replace=1' : ''}` : `${base(server)}/admin/rooms/import`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-ndjson' },
    body: text,
  });
  const body = (await res.json().catch(() => ({}))) as Imported & { error?: string };
  if (!res.ok) throw new Error(`Import failed: ${res.status} ${body.error ?? ''}`);
  return { ...body, room: body.room ?? room! };
}

/** A dump's rows, comparable across rooms: the header and bookkeeping in `meta` are left out. */
function rowsOf(text: string): string[] {
  return text
    .split('\n')
    .filter((l) => l.startsWith('{"t":'))
    .filter((l) => {
      const { t, r } = JSON.parse(l) as { t: string; r: { k?: string } };
      return !(t === 'meta' && (r.k === 'blobRoom' || r.k === 'backup'));
    })
    .sort();
}

/** The songs' keys as the dump holds them. */
function songsOf(text: string): Map<string, Record<string, Json>> {
  const out = new Map<string, Record<string, Json>>();
  for (const l of text.split('\n')) {
    if (!l.startsWith('{"t":"state"')) continue;
    const { r } = JSON.parse(l) as { r: { song: string; k: string; v: string } };
    if (!out.has(r.song)) out.set(r.song, {});
    out.get(r.song)![r.k] = JSON.parse(r.v) as Json;
  }
  return out;
}

/** Connect as a member with a device key and collect each song's snapshot. */
function liveSongs(server: string, room: string, key: string, songs: string[]): Promise<Map<string, Record<string, Json>>> {
  const ws = new WebSocket(`${base(server).replace(/^http/, 'ws')}/api/rooms/${room}/ws`);
  const got = new Map<string, Record<string, Json>>();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => (ws.close(), reject(new Error('No snapshot within 10 s.'))), 10_000);
    ws.onopen = () =>
      ws.send(JSON.stringify({ t: 'hello', key, protocol: LIVE_PROTOCOL, have: Object.fromEntries(songs.map((s) => [s, 0])) }));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as ServerMsg;
      if (m.t === 'error') return (clearTimeout(timer), ws.close(), reject(new Error(`Server said: ${m.message}`)));
      if (m.t === 'snapshot') got.set(m.song, m.keys as Record<string, Json>);
      if (got.size === songs.length) {
        clearTimeout(timer);
        ws.close();
        resolve(got);
      }
    };
    ws.onerror = () => (clearTimeout(timer), reject(new Error('WebSocket failed.')));
  });
}

const same = (a: unknown, b: unknown) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v)
        .sort(([x], [y]) => (x < y ? -1 : 1))
        .map(([k, x]) => [k, sortKeys(x)]),
    );
  return v;
}

async function main() {
  if (cmd === 'export') {
    const text = await exportRoom(need(opt('server'), '--server'), tokenFrom(), need(opt('room'), '--room'));
    const out = opt('out');
    if (out) await Bun.write(out, text);
    else process.stdout.write(text);
    console.error(`Exported ${rowsOf(text).length} rows.`);
    return;
  }
  if (cmd === 'import') {
    const text = await Bun.file(need(opt('file'), '--file')).text();
    const r = await importRoom(need(opt('server'), '--server'), tokenFrom(), text, opt('room'), flag('replace'));
    console.log(
      JSON.stringify({
        room: r.room,
        rows: r.rows,
        from: r.from,
        members: r.members.length,
        takesWithoutAudio: r.missingAudio,
        accountsMissing: r.accountsMissing,
      }),
    );
    return;
  }
  if (cmd === 'copy') {
    const from = need(opt('from'), '--from');
    const to = need(opt('to'), '--to');
    const room = need(opt('room'), '--room');
    const t0 = performance.now();
    const text = await exportRoom(from, tokenFrom(), room);
    if (opt('out')) await Bun.write(opt('out')!, text);
    const r = await importRoom(to, tokenTo(), text);
    const again = await exportRoom(to, tokenTo(), r.room);
    // Takes whose audio the other server doesn't have are unlisted there on purpose.
    const dropped = new Set(r.missingAudio.map((t) => `${t.song}/${t.id}`));
    const a = rowsOf(text).filter((l) => {
      const { t, r: row } = JSON.parse(l) as { t: string; r: { song?: string; id?: string } };
      return !(t === 'takes' && dropped.has(`${row.song}/${row.id}`));
    });
    const b = rowsOf(again);
    const missing = a.filter((x) => !b.includes(x));
    const extra = b.filter((x) => !a.includes(x));
    const report: Record<string, unknown> = {
      from: `${from} ${room}`,
      to: `${to} ${r.room}`,
      rows: a.length,
      rowsMatch: missing.length === 0 && extra.length === 0,
      takesWithoutAudio: r.missingAudio.map((t) => t.name),
      ms: Math.round(performance.now() - t0),
    };
    if (missing.length || extra.length) report.diff = { missing: missing.slice(0, 5), extra: extra.slice(0, 5) };
    const key = opt('key');
    if (key) {
      const want = songsOf(text);
      const got = await liveSongs(to, r.room, key, [...want.keys()]);
      report.liveSongs = [...want.keys()].map((s) => ({
        song: s,
        keys: Object.keys(want.get(s)!).length,
        match: same(want.get(s), got.get(s)),
      }));
    }
    console.log(JSON.stringify(report, null, 2));
    const ok = report.rowsMatch && (!key || (report.liveSongs as { match: boolean }[]).every((s) => s.match));
    process.exit(ok ? 0 : 1);
  }
  console.error('Usage: room-backup.ts export|import|copy … (see the top of this file)');
  process.exit(2);
}

await main();
