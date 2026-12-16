// critique_song: a producer's brief for Claude to critique its own finished song and then revise it.
// The eval (packages/mcp-server/eval, critic.ts --critic self) found that this pass, after
// create_song, made the blind judge prefer the revised song in 14 of 16 pairs. Unlike review_song's
// checklist flags, the brief asks for musical ideas: hook and melody, groove, shape.

import type { Song } from '@fretline/song-core';
import { reviewSong } from './review.ts';
import { renderSong } from './tab.ts';

export function critiqueBrief(song: Song, id: string, request?: string, track?: string): string {
  const review = reviewSong(song).text;
  const grids = review.slice(0, review.indexOf('\n## Flags'));
  const part = track ? song.tracks.find((t) => t.id === track) : undefined;
  if (part) return partBrief(song, id, part.id, part.name, request, grids);
  return `This tool has no opinion of its own. It hands the critique to you: do the three steps below now, in this turn, before you reply to the user.

Step out of the writer's role and listen to "${song.meta.title}" as a record producer and arranger would.

${request ? `The request was:\n<request>\n${request}\n</request>\n\n` : "Recall the user's request.\n\n"}The song is below twice: as compact tab (d<N> = 1/N note, "." dotted, t3:2 triplet, r rest, [string/fret+techniques] with string 1 highest, (drums), {chord}, xN repeats; patterns are reusable bars) and as rhythm grids per bar with the guitar's top line and bass notes named.

1. Hear it in your head. Write out (in your reply text) the three changes that would most improve it as music: the hook or melody (is there a line worth humming, does it develop), the groove (do drums, bass and guitar feel like one band in this style), and the shape (does it build, contrast and land). For each: where (section and bar), what is wrong musically, and what to write instead, concretely. Be a producer, not a checklist: no crashes, fills or variations for their own sake, don't change what already works, and keep the request's length, tempo, key, tuning, instruments and difficulty. Anything that misses the request comes first. If the song is already strong, give fewer changes.
2. Apply the changes you still agree with, unless the song is already strong in every respect: get_song for the revision, then patch_song, upsert_section or update_song on id ${id}. Fix any validation errors.
3. Tell the user in one or two sentences what you wrote and what the revision improved.

<tab>
${renderSong(song)}
</tab>

<grids>
${grids}
</grids>`;
}

/**
 * The same pass for one new part added to an existing song (docs/21, H5): the other tracks are the
 * user's, so the critique is about how the new part fits them, and only that track changes.
 */
function partBrief(song: Song, id: string, trackId: string, name: string, request: string | undefined, grids: string): string {
  return `This tool has no opinion of its own. It hands the critique to you: do the three steps below now, in this turn, before you reply to the user.

Step out of the writer's role and listen to "${song.meta.title}" as a record producer would, with the new part "${name}" (track ${trackId}) in the band. The other tracks are the user's song: they stay as they are.

${request ? `The request was:\n<request>\n${request}\n</request>\n\n` : "Recall the user's request.\n\n"}The song is below twice: as compact tab (d<N> = 1/N note, "." dotted, t3:2 triplet, r rest, [string/fret+techniques] with string 1 highest, (drums), {chord}, xN repeats; patterns are reusable bars) and as rhythm grids per bar with the guitar's top line and bass notes named.

1. Hear the new part with the band. Write out (in your reply text) the three changes to ${name} that would most improve the song: does it lock with the kick and the riff's rhythm, does it follow every chord (and the song's own chord labels and key), does it leave room for the melody (register, busy where the melody rests, not doubling it note for note), and does it have its own shape (different in each section, lifting in the chorus, a fill or approach into section changes, landing with the ending). For each: where (section and bar), what is wrong musically, and what to write instead, concretely. Anything that misses the request comes first. If the part already fits, give fewer changes.
2. Apply the changes you still agree with, to track ${trackId} only: get_song for the revision, then patch_song on id ${id}. Don't change other tracks, sections, tempo or the arrangement. Fix any validation errors.
3. Tell the user in one or two sentences what you added and what the revision improved.

<tab>
${renderSong(song)}
</tab>

<grids>
${grids}
</grids>`;
}
