import { expect, test } from 'bun:test';
import { health } from '../src/ops/health.ts';
import { fakeD1 } from './d1-shim.ts';

test('healthy without accounts, and with a database that answers', async () => {
  expect(await health({}, 0)).toEqual({ status: 200, body: { ok: true, time: '1970-01-01T00:00:00.000Z', db: 'off' } });
  expect((await health({ ACCOUNTS: fakeD1() })).body.db).toBe('ok');
});

test('a failing database is 503', async () => {
  const broken = {
    prepare: () => ({ bind: () => ({ all: () => Promise.reject(new Error('down')), run: () => Promise.reject(new Error('down')) }) }),
    batch: async () => [],
  };
  const r = await health({ ACCOUNTS: broken as never });
  expect(r.status).toBe(503);
  expect(r.body).toMatchObject({ ok: false, db: 'fail' });
});
