import { describe, expect, test } from 'bun:test';
import { SECURITY_HEADERS, withSecurityHeaders } from '../src/ops/headers.ts';

describe('security headers', () => {
  test('every answer gets them, and keeps its own status, body and headers', async () => {
    const res = withSecurityHeaders(
      new Response('RIFF....<html><script>alert(1)</script>', {
        status: 200,
        headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    expect(res.headers.get('Content-Type')).toBe('audio/wav');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.text()).toContain('RIFF');
    for (const k of Object.keys(SECURITY_HEADERS)) expect(res.headers.has(k)).toBe(true);
  });

  test('errors get them too; a header the route set wins', () => {
    const res = withSecurityHeaders(new Response('{}', { status: 404, headers: { 'Referrer-Policy': 'same-origin' } }));
    expect(res.status).toBe(404);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Referrer-Policy')).toBe('same-origin');
  });
});
