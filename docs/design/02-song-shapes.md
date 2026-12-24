# Step 2 — Each song knows its shape

The app works out every song's parts, key and speed, and keeps this week's practice ready, so lists can show them at once.

|        |                                                |
| ------ | ---------------------------------------------- |
| Needs  | [0](00-rules-and-pictures.md)                  |
| Size   | small                                          |
| Target | [songs](img/songs.webp), [home](img/home.webp) |
| Today  | `03-own-library`                               |

![Target: songs](img/songs.webp)

![Target: home](img/home.webp)

## The vision

The start page appears complete, never filling in piece by piece. That needs facts the song list does not have today: a list entry knows its title, artist and tags, not its parts, key or speed.

## What you see

Nothing yet. Steps 3 and 5 use it.

## Build it like this

1. `src/library/summary.ts`: `summaryOf(song)` gives `{ parts: [{ name, share }], key, tempo, meter, bars, lengthMs }`. `share` is the part's share of the **played** time, repeats included, the same as the map today (`sectionSpans`). Put the arithmetic in song-core next to `expand`, so the app and the tests share it.
2. **Key:** the song's own `key`; if it has none, the key finder in song-core (`analyzeKeys`), and only when it is sure. Otherwise empty. Never a guess shown as a fact.
3. **Where it is kept:** one entry in the app's store, `songSummaries`, by song id and revision (file size and date for formats without one). It can always be rebuilt, so it is not backed up, not synced, and the first thing to go when storage is full.
4. **When it is made:** on import, on save, when a song opens. Old songs are filled in after the first paint, one at a time while the app is idle, never while music plays or a take is recorded.
5. Shared songs use the offline copy. Without one the entry stays empty.
6. **This week:** minutes per day for the last seven days, read after the first paint. Today this is only read when a daily goal is set.
7. **What to practise next, as data:** song-core's `suggestedFocus` is ready-made sentences. Add `focus: { part, firstBar, lastBar, cleanBpm } | null` beside it. The sentences stay for the connection to other programs.

## Must still be there

The song list, sorting, search and practice stats exactly as they are. The connector's output does not change.

## Checks

- Unit tests: a song with repeats, one without parts, one with a change of speed, an empty one, drums only, every demo song.
- A 200-bar song takes under 5 ms. With 1000 songs the list still scrolls smoothly while the summaries fill in.
- Full storage: nothing breaks, the entries are left out.
- `docs/09-storage.md` describes the new entry.

## Done when

- Asking for any demo song's summary gives its parts in order with shares that add up to 1.
