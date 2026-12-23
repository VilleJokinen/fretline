// /api/backup/*: cloud backup of personal songs (session auth on every call). Bodies, tokens and
// song contents are never logged.
//
//   GET    /api/backup                         → { songs, takes, used, quota, canWrite }
//   DELETE /api/backup                         → { ok }: every song, as DELETE of each
//   PUT    /api/backup/songs/:id               { title, artist?, format, fileName, base, data (base64) } → { song }
//   GET    /api/backup/songs/:id               → { song, data (base64) }
//   DELETE /api/backup/songs/:id               → { ok }
//   PUT    /api/backup/takes/:song/:take       WAV body, X-Take: JSON info → { take }
//   GET    /api/backup/takes/:song/:take       → the WAV
//   DELETE /api/backup/takes/:song/:take       → { ok }

import { AccountError, type Accounts } from '../accounts/accounts.ts';
import { b64, BackupError, BACKUP_LIMITS, unb64, type Backups } from './backup.ts';

type Json = (body: unknown, status?: number) => Response;

/** A base64 body for the largest song, plus the JSON around it. */
const MAX_JSON = Math.ceil((BACKUP_LIMITS.songBytes * 4) / 3) + 10_000;

async function jsonBody(req: Request): Promise<Record<string, unknown>> {
  if (Number(req.headers.get('Content-Length') ?? 0) > MAX_JSON) throw new BackupError(413, 'This song is too large to back up.');
  const text = await req.text();
  if (text.length > MAX_JSON) throw new BackupError(413, 'This song is too large to back up.');
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    throw new BackupError(400, 'Not JSON.');
  }
}

const HOUR = 3600_000;
const DAY = 24 * HOUR;

/** Count an upload against the account's limits; a refusal says how long to wait. */
async function countUpload(accounts: Accounts, account: string): Promise<void> {
  const message = 'Too many uploads to the backup. The rest can be sent later.';
  for (const [key, window, max] of [
    [`uploadh:${account}`, HOUR, BACKUP_LIMITS.uploadsPerHour],
    [`uploadd:${account}`, DAY, BACKUP_LIMITS.uploadsPerDay],
  ] as const) {
    try {
      await accounts.limit([[key, window, max, message]]);
    } catch (e) {
      if (!(e instanceof AccountError) || e.status !== 429) throw e;
      throw new BackupError(429, message, { retryAfter: accounts.retryAfter(window) });
    }
  }
}

export async function handleBackup(
  req: Request,
  parts: string[],
  accounts: Accounts | null,
  backups: Backups,
  json: Json,
): Promise<Response> {
  try {
    if (!accounts) return json({ error: 'This server has no accounts.' }, 404);
    const me = await accounts.auth(req.headers.get('Authorization')?.replace(/^Bearer /, ''));
    const [, , kind, a, b] = parts;
    const route = `${req.method} ${[kind, a && ':a', b && ':b'].filter(Boolean).join('/')}`;
    switch (route) {
      case 'GET ':
        return json(await backups.list(me));
      case 'DELETE ':
        await backups.deleteSongs(me);
        return json({ ok: true });
      case 'PUT songs/:a': {
        await countUpload(accounts, me.account.id);
        const body = await jsonBody(req);
        if (typeof body.data !== 'string') throw new BackupError(400, 'No song data.');
        let data: Uint8Array;
        try {
          data = unb64(body.data);
        } catch {
          throw new BackupError(400, 'Bad song data.');
        }
        return json({ song: await backups.putSong(me, a, { ...body, data } as Parameters<Backups['putSong']>[2]) });
      }
      case 'GET songs/:a': {
        const { song, data } = await backups.getSong(me, a);
        return json({ song, data: b64(data) });
      }
      case 'DELETE songs/:a':
        await backups.deleteSong(me, a);
        return json({ ok: true });
      case 'PUT takes/:a/:b': {
        await countUpload(accounts, me.account.id);
        let meta: unknown;
        try {
          meta = JSON.parse(req.headers.get('X-Take') ?? '{}');
        } catch {
          throw new BackupError(400, 'Bad take info.');
        }
        const bytes = Number(req.headers.get('Content-Length'));
        if (!req.body) throw new BackupError(400, 'No audio.');
        return json({ take: await backups.putTake(me, a, b, meta, req.body, bytes) });
      }
      case 'GET takes/:a/:b': {
        const t = await backups.getTake(me, a, b);
        const res = json(null);
        const headers = new Headers(res.headers);
        headers.set('Content-Type', 'audio/wav');
        headers.set('Content-Length', String(t.bytes));
        return new Response(t.body instanceof Uint8Array ? new Uint8Array(t.body) : t.body, { status: 200, headers });
      }
      case 'DELETE takes/:a/:b':
        await backups.deleteTake(me, a, b);
        return json({ ok: true });
    }
    return json({ error: 'Not found.' }, 404);
  } catch (e) {
    if (e instanceof BackupError) return json({ error: e.message, ...e.extra }, e.status);
    if (e instanceof AccountError) return json({ error: e.message }, e.status);
    console.log('backup route failed');
    return json({ error: 'Something went wrong on the server.' }, 500);
  }
}
