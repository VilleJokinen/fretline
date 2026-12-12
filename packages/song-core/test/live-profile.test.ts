import { describe, expect, test } from 'bun:test';
import { authorLabel, newProfile, normalizeProfile, PROFILE_COLORS } from '../src/live/index.ts';

describe('profile', () => {
  test('new profiles get an id and a palette colour', () => {
    const p = newProfile('  Ville  ');
    expect(p.id).toMatch(/^[a-z0-9]{16}$/);
    expect(p.name).toBe('Ville');
    expect(PROFILE_COLORS as readonly string[]).toContain(p.color);
  });
  test('stored profiles are kept, bad parts replaced', () => {
    const good = { id: 'abcdefghij012345', name: 'Mikko', color: '#AABBCC' };
    expect(normalizeProfile(good)).toEqual({ ...good, color: '#aabbcc' });
    const bad = normalizeProfile({ id: 'nope', name: 7, color: 'red' });
    expect(bad.id).toMatch(/^[a-z0-9]{16}$/);
    expect(bad.name).toBe('');
    expect(normalizeProfile(undefined).id).toMatch(/^[a-z0-9]{16}$/);
  });
  test('author labels', () => {
    const names: Record<string, string> = { a: 'Mikko' };
    expect(authorLabel({ user: 'a' }, (id) => names[id])).toBe('Mikko');
    expect(authorLabel({ user: 'a', agent: 'claude' }, (id) => names[id])).toBe("Claude (Mikko's)");
    expect(authorLabel({ user: 'z' }, (id) => names[id])).toBe('Someone');
  });
});
