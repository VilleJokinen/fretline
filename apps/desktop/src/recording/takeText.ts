/** How a take is written: in Tracks and in the mix. */
import type { App } from '../app.svelte.ts';
import { playedLabel } from '../library/library.ts';
import type { Take } from './takes.ts';

/** "Take 3", or "Joni, take 3" for a bandmate's. */
export function takeTitle(app: App, take: Take): string {
  if (!take.by || take.by === app.shared.myId) return take.name;
  return `${app.shared.who(take.by).name}, ${take.name.replace(/^Take(?= \d)/, 'take')}`;
}

/** "0:58" */
export function takeLength(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** "today 21:46", "yesterday", "last week"; empty when the take doesn't say. */
export function takeWhen(take: Take): string {
  const at = Date.parse(take.createdAt);
  if (Number.isNaN(at)) return '';
  const day = playedLabel(at);
  return day === 'today' ? `today ${new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}` : day;
}

/** When and how long, and the bars of a punch-in: "yesterday, 0:58, bars 3–6 replaced". */
export const takeFacts = (take: Take): string =>
  [takeWhen(take), takeLength(take.durationMs), take.punch && `bars ${take.punch.from + 1}–${take.punch.to + 1} replaced`]
    .filter(Boolean)
    .join(', ');
