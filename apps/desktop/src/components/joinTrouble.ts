/** Why joining a band didn't work: what is wrong, what to do about it, and whether another link or another try is the way on. */
export interface Trouble {
  wrong: string;
  todo: string;
  fix: 'link' | 'again';
}

/** `status` and `error` are the server's answer (apps/sync/src/room.ts, `join`); status 0 is no answer. */
export function joinTrouble(status: number, error: string, from?: string): Trouble {
  const them = from ?? 'the person who sent it';
  if (status === 404)
    return { wrong: 'This band isn’t there any more.', todo: `It was deleted. Ask ${them} if there is a new one.`, fix: 'link' };
  if (status === 400)
    return { wrong: 'This link doesn’t work.', todo: `Copy the whole link from the message, or ask ${them} for a new one.`, fix: 'link' };
  if (status === 403 && /expired|used up/.test(error))
    return { wrong: 'This link has ended.', todo: `A link lets up to 10 people in, for a week. Ask ${them} for a new one.`, fix: 'link' };
  if (status === 403 && /read-only/.test(error))
    return {
      wrong: 'Nobody new can join this band now.',
      todo: 'Its plan has ended. When its owner renews Bands, this link works again.',
      fix: 'again',
    };
  if (status === 403 && /people already/.test(error))
    return { wrong: 'This band is full.', todo: `${error} Someone has to leave before you can join.`, fix: 'again' };
  if (status === 0) return { wrong: 'The band’s server doesn’t answer.', todo: 'Check your connection, then try again.', fix: 'again' };
  return { wrong: 'Joining didn’t work.', todo: error, fix: 'again' };
}
