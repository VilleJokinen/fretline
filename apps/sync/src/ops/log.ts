// One structured log line per request, for Workers Logs (JSON lines are indexed as fields).
// It carries no personal data: the route is a template (every path segment that is not a known
// word becomes ":id", so room ids, song ids and emails never appear), and the line has the method,
// status and time only. No IP, headers, query string, body or user agent. Errors log their kind
// (the error's name), never the message, which may quote data.

const WORDS = new Set([
  'api',
  'health',
  'rooms',
  'join',
  'device',
  'link',
  'owner',
  'invites',
  'list',
  'songs',
  'members',
  'history',
  'me',
  'ws',
  'takes',
  'auth',
  'key',
  'start',
  'verify',
  'signout',
  'account',
  'cert',
  'export',
  'backup',
  'billing',
  'polar',
  'admin',
  'lookup',
  'grant',
  'revoke',
  'delete',
  'counts',
  'room',
  'signout-room',
  'remove-song',
]);

/** "/api/rooms/abc123/songs/xyz" → "/api/rooms/:id/songs/:id". */
export function routeOf(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean).slice(0, 8);
  if (parts[0] !== 'api') return '/:other';
  return '/' + parts.map((p) => (WORDS.has(p) ? p : ':id')).join('/');
}

export interface RequestLog {
  t: 'req';
  method: string;
  route: string;
  status: number;
  ms: number;
  error?: string;
}

const METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'HEAD', 'PATCH']);

export function requestLog(req: Request, status: number, ms: number, error?: unknown): RequestLog {
  const line: RequestLog = {
    t: 'req',
    method: METHODS.has(req.method) ? req.method : 'OTHER',
    route: routeOf(new URL(req.url).pathname),
    status,
    ms: Math.max(0, Math.round(ms)),
  };
  if (error !== undefined) line.error = error instanceof Error ? error.name.replace(/[^A-Za-z]/g, '').slice(0, 40) || 'Error' : 'Unknown';
  return line;
}

/** Run a handler, log one line, and turn a thrown error into a plain 500. */
export async function logged(req: Request, handle: () => Promise<Response>, now: () => number = () => Date.now()): Promise<Response> {
  const t0 = now();
  try {
    const res = await handle();
    console.log(JSON.stringify(requestLog(req, res.status, now() - t0)));
    return res;
  } catch (e) {
    console.log(JSON.stringify(requestLog(req, 500, now() - t0, e)));
    return new Response(JSON.stringify({ error: 'Something went wrong on the server.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}
