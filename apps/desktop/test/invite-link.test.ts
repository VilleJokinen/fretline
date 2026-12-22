// Invite links carry the sender's name and the song's title for the bandmate's Join dialog
// (docs/29, Start a band); the Bands price and grace the app shows.
import { describe, expect, test } from 'bun:test';
import { inviteLink, parseInvite } from '../src/shared/client.ts';
import { bandsPriceText, hasBands } from '../src/account/prices.ts';

const base = { server: 'https://sync.example.com', room: 'a'.repeat(64), token: 'T'.repeat(43) };

describe('invite links', () => {
  test('name and title ride along in the fragment and come back', () => {
    const link = inviteLink({ ...base, from: 'Ville', title: 'Riff & Ride #2' });
    expect(link).toContain('#');
    expect(link.slice(0, link.indexOf('#'))).not.toContain('Ville');
    expect(parseInvite(link)).toEqual({ ...base, from: 'Ville', title: 'Riff & Ride #2' });
  });

  test('without them, a link reads as before; old links still parse', () => {
    const link = inviteLink(base);
    expect(new URLSearchParams(link.slice(link.indexOf('#') + 1)).has('n')).toBe(false);
    expect(parseInvite(link)).toEqual(base);
  });

  test('long or spaced-out names and titles are trimmed', () => {
    const inv = parseInvite(inviteLink({ ...base, from: `  ${'x'.repeat(60)}  `, title: 'A \n  B' }))!;
    expect(inv.from).toHaveLength(40);
    expect(inv.title).toBe('A B');
  });
});

describe('Bands', () => {
  test('price text', () => {
    expect(bandsPriceText()).toBe('€36 a year (or €4 a month)');
  });

  test('works through the 7-day grace, not after', () => {
    const now = 1_000_000_000_000;
    expect(hasBands(null, now)).toBe(false);
    expect(hasBands(now + 1, now)).toBe(true);
    expect(hasBands(now - 6 * 86_400_000, now)).toBe(true);
    expect(hasBands(now - 8 * 86_400_000, now)).toBe(false);
  });
});
