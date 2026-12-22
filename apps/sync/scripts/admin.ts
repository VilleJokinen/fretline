// Support tools from a terminal (README, Admin). The token comes from the environment, never the
// command line, so it stays out of shell history:
//
//   export FRETLINE_ADMIN_TOKEN=…            # the ADMIN_TOKEN secret
//   bun scripts/admin.ts <server> lookup someone@example.com
//   bun scripts/admin.ts <server> grant  someone@example.com pro
//   bun scripts/admin.ts <server> grant  someone@example.com bands 365
//   bun scripts/admin.ts <server> revoke someone@example.com pro|bands
//   bun scripts/admin.ts <server> export someone@example.com > export.json
//   bun scripts/admin.ts <server> delete someone@example.com
//   bun scripts/admin.ts <server> signout someone@example.com          # everywhere, rooms too
//   bun scripts/admin.ts <server> room <room id>                       # its songs, and who can get in
//   bun scripts/admin.ts <server> signout-room <room id>
//   bun scripts/admin.ts <server> remove-song <room id> <song id>
//   bun scripts/admin.ts <server> counts [weeks]   # weekly totals, no accounts or names (docs/35)
//   bun scripts/admin.ts token               # print a new random token for ADMIN_TOKEN
//
// signout, signout-room and remove-song only say what they would do, until you add --yes.

import type { Counts } from '../src/counts.ts';

const yes = process.argv.includes('--yes');
const [server, action, email, product, days] = process.argv.slice(2).filter((a) => a !== '--yes');
const ROOM_ACTIONS = ['room', 'signout-room', 'remove-song'];

function usage(): never {
  console.error(
    'usage: bun scripts/admin.ts <server> lookup|grant|revoke|export|delete <email> [pro|bands] [days]\n       bun scripts/admin.ts <server> signout <email> [--yes]\n       bun scripts/admin.ts <server> room <room>\n       bun scripts/admin.ts <server> signout-room <room> [--yes]\n       bun scripts/admin.ts <server> remove-song <room> <song> [--yes]\n       bun scripts/admin.ts <server> counts [weeks]\n       bun scripts/admin.ts token',
  );
  process.exit(2);
}

if (server === 'token') {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  console.log(Buffer.from(b).toString('base64url'));
  process.exit(0);
}
if (!server || !action || (!email && action !== 'counts')) usage();
const token = process.env.FRETLINE_ADMIN_TOKEN;
if (!token) {
  console.error('Set FRETLINE_ADMIN_TOKEN to the ADMIN_TOKEN secret first.');
  process.exit(2);
}

async function call(action: string, body: Record<string, unknown>): Promise<string> {
  const res = await fetch(`${server!.replace(/\/+$/, '')}/api/admin/${action}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    console.error(`${res.status}: ${text}`);
    process.exit(1);
  }
  return text;
}

/** What the action is about to do; it goes on only with --yes. */
function confirmed(what: string): void {
  console.error(what);
  if (yes) return;
  console.error('Nothing has changed. Add --yes to do it.');
  process.exit(1);
}

// counts takes a number of weeks, and the room actions a room id, where the others take an email.
const body: Record<string, unknown> =
  action === 'counts' ? (email ? { weeks: Number(email) } : {}) : ROOM_ACTIONS.includes(action) ? { room: email } : { email };
if (action === 'signout') {
  const a = JSON.parse(await call('lookup', { email })) as { sessions: { label: string }[]; rooms: { room: string }[] };
  const labels = a.sessions.map((s) => JSON.stringify(s.label)).join(', ');
  confirmed(
    `Signs ${email} out of ${a.sessions.length} device(s)${labels ? ` (${labels})` : ''}, and cancels their keys to ${a.rooms.length} room(s).`,
  );
}
if (action === 'signout-room' || action === 'remove-song') {
  const r = JSON.parse(await call('room', body)) as {
    songs: { id: string; title: string; takes: number; bytes: number }[];
    members: number;
    guests: number;
    devices: number;
    invites: number;
  };
  if (action === 'signout-room') {
    confirmed(
      `Cancels ${r.devices} device key(s) of ${r.members} member(s) and ${r.invites} invite(s). ` +
        `${r.guests} member(s) have no account: they need a new invite to come back.`,
    );
    body.confirm = email;
  } else {
    if (!product) usage();
    const s = r.songs.find((x) => x.id === product);
    if (!s) {
      console.error(`No song ${product} in this room. \`room\` lists them.`);
      process.exit(1);
    }
    confirmed(
      `Removes ${JSON.stringify(s.title)} (${s.id}) from the room for everyone, with its history, its notes and ` +
        `${s.takes} take(s), ${(s.bytes / 1e6).toFixed(1)} MB of audio.`,
    );
    body.song = body.confirm = product;
  }
}
if (action === 'grant' || action === 'revoke') {
  if (product !== 'pro' && product !== 'bands') usage();
  body.product = product;
  if (days) body.days = Number(days);
}
if (action === 'delete') {
  process.stderr.write(`Delete the account ${email}, its backup and its room memberships? Type the email to confirm: `);
  const line = (await new Response(Bun.stdin.stream()).text()).split('\n')[0]?.trim() ?? '';
  body.confirm = line;
}

const text = await call(action, body);
if (action === 'counts') {
  const c = JSON.parse(text) as Counts;
  const row = (cells: unknown[]) =>
    cells
      .map((x, i) => String(x).padEnd([12, 7, 7, 23, 12][i]!))
      .join('')
      .trimEnd();
  console.log(row(['Week from', 'Bands', 'Rooms', 'Songs edited together', 'Takes shared']));
  c.weeks.forEach((w, i) =>
    console.log(row([w.week, w.bands, w.rooms, w.songsEditedTogether, w.takesShared]) + (i === 0 ? '  (so far)' : '')),
  );
  if (c.failed) console.error(`${c.failed} room(s) didn’t answer, so these totals are too low. Try again.`);
  if (c.partial) console.error('Too many rooms for one call: only the newest are counted.');
} else console.log(JSON.stringify(JSON.parse(text), null, 2));
