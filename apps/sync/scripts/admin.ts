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
//   bun scripts/admin.ts <server> counts [weeks]   # weekly totals, no accounts or names (docs/35)
//   bun scripts/admin.ts token               # print a new random token for ADMIN_TOKEN

import type { Counts } from '../src/counts.ts';

const [server, action, email, product, days] = process.argv.slice(2);

function usage(): never {
  console.error(
    'usage: bun scripts/admin.ts <server> lookup|grant|revoke|export|delete <email> [pro|bands] [days]\n       bun scripts/admin.ts <server> counts [weeks]\n       bun scripts/admin.ts token',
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

// counts takes a number of weeks where the others take an email.
const body: Record<string, unknown> = action === 'counts' ? (email ? { weeks: Number(email) } : {}) : { email };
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

const res = await fetch(`${server.replace(/\/+$/, '')}/api/admin/${action}`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const text = await res.text();
if (!res.ok) {
  console.error(`${res.status}: ${text}`);
  process.exit(1);
}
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
