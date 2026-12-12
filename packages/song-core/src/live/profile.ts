// The local profile: who you are in a shared project (docs/22#identity). No accounts: the id is
// made on this machine, the name and colour are yours to pick.

import { randomId } from './ids.ts';

export interface Profile {
  /** Made once on this machine: 16 base-36 characters. */
  id: string;
  /** Shown to bandmates next to your caret and in history. 1–40 characters. */
  name: string;
  /** Caret and highlight colour, `#rrggbb`. */
  color: string;
}

/** Who made a change: a person, or that person's Claude. */
export interface Author {
  /** The profile id. */
  user: string;
  /** Set when an agent acting for the user made the change ("Claude (Ville's)"). */
  agent?: 'claude';
}

/** Caret colours that read on both themes and are told apart by people with common colour blindness. */
export const PROFILE_COLORS = ['#e8a33d', '#4c9be8', '#d9534f', '#5cb85c', '#a070d8', '#36b5b0', '#e07bb5', '#9a8c4e'] as const;

const PROFILE_ID = /^[a-z0-9]{16}$/;
const COLOR = /^#[0-9a-f]{6}$/i;

export const newProfileId = (): string => randomId(16);

export function newProfile(name = '', id = newProfileId()): Profile {
  // The colour follows from the id, so two new profiles rarely start with the same one.
  const color = PROFILE_COLORS[[...id].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 0) % PROFILE_COLORS.length]!;
  return { id, name: cleanName(name), color };
}

const cleanName = (name: string): string => name.replace(/\s+/g, ' ').trim().slice(0, 40);

/** A stored profile made safe: a bad id gets a new one, a bad colour the default for the id. */
export function normalizeProfile(raw: unknown): Profile {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const id = typeof r.id === 'string' && PROFILE_ID.test(r.id) ? r.id : newProfileId();
  const base = newProfile(typeof r.name === 'string' ? r.name : '', id);
  return { ...base, color: typeof r.color === 'string' && COLOR.test(r.color) ? r.color.toLowerCase() : base.color };
}

/** How an author is shown: "Mikko", "Claude (Mikko's)". */
export function authorLabel(author: Author, nameOf: (id: string) => string | undefined): string {
  const name = nameOf(author.user) || 'Someone';
  return author.agent === 'claude' ? `Claude (${name}'s)` : name;
}
