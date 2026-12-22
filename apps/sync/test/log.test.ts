import { expect, spyOn, test } from 'bun:test';
import { logged, requestLog, routeOf } from '../src/ops/log.ts';

test('routes are templates: ids, emails and unknown words become :id', () => {
  expect(routeOf('/api/rooms/0123abcd/songs/SONG1')).toBe('/api/rooms/:id/songs/:id');
  expect(routeOf('/api/rooms/0123abcd/history/s/42')).toBe('/api/rooms/:id/history/:id/:id');
  expect(routeOf('/api/backup/songs/x')).toBe('/api/backup/songs/:id');
  expect(routeOf('/api/auth/verify')).toBe('/api/auth/verify');
  expect(routeOf('/api/x/someone@example.com')).toBe('/api/:id/:id');
  expect(routeOf('/wp-login.php')).toBe('/:other');
});

test('a line has method, route, status and time only', () => {
  const req = new Request('https://sync.example/api/rooms/abc/join?invite=SECRET', {
    method: 'POST',
    headers: { Authorization: 'Bearer TOKEN', 'CF-Connecting-IP': '1.2.3.4' },
  });
  const line = JSON.stringify(requestLog(req, 200, 12.4));
  expect(JSON.parse(line)).toEqual({ t: 'req', method: 'POST', route: '/api/rooms/:id/join', status: 200, ms: 12 });
  for (const bad of ['SECRET', 'TOKEN', '1.2.3.4', 'abc']) expect(line).not.toContain(bad);
});

test('logged() logs one line per request and turns a throw into a 500 with only the error kind', async () => {
  const log = spyOn(console, 'log').mockImplementation(() => {});
  let t = 0;
  const ok = await logged(
    new Request('https://x/api/health'),
    async () => new Response('{}', { status: 200 }),
    () => (t += 5),
  );
  expect(ok.status).toBe(200);
  const bad = await logged(new Request('https://x/api/account'), async () => {
    throw new TypeError('token abc123 for ville@example.com');
  });
  expect(bad.status).toBe(500);
  const lines = log.mock.calls.map((c) => JSON.parse(c[0] as string));
  log.mockRestore();
  expect(lines[0]).toEqual({ t: 'req', method: 'GET', route: '/api/health', status: 200, ms: 5 });
  expect(lines[1]).toMatchObject({ route: '/api/account', status: 500, error: 'TypeError' });
  expect(JSON.stringify(lines)).not.toContain('ville@example.com');
});
