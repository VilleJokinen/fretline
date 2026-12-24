# Step 5 — Start page and songs

The app opens on a start page with your last song, all songs, your bands and this week's practice. In a song, the tab gets the full width.

|        |                                                                                                                                             |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Needs  | [2](02-song-shapes.md), [4](04-top-bar-and-dock.md)                                                                                         |
| Size   | large                                                                                                                                       |
| Target | [home](img/home.webp), [home-light](img/home-light.webp), [home-first](img/home-first.webp), [songs](img/songs.webp), [band](img/band.webp) |
| Today  | `01-first-run`, `03-own-library`, `01-first-after-close`                                                                                    |

![Target: home](img/home.webp)

![Target: home-light](img/home-light.webp)

![Target: home-first](img/home-first.webp)

![Target: songs](img/songs.webp)

![Target: band](img/band.webp)

## The vision

You open the app and it knows where you left off: the song, its shape, and the part that needs work, one click from playing. A new user sees a coloured song and three ways to begin, not an empty list and a page of instructions.

## What you see

A page with navigation on the left: Home, All songs, your bands, Start or join a band, Settings, Help. In a song the list is gone and the tab uses the whole window. "Songs" at the top left, or Ctrl+B, takes you back and forth.

## Build it like this

1. **Places:** `app.place` is `home`, `songs`, `band` or `song`. New folder `components/home/`: SideNav, Home, Hero, SongRow, AllSongs, BandPage, Week, FirstRun. `Library.svelte` (808 lines) is taken apart and removed; its logic already lives in `library/library.ts` and stays.
2. **Start:** Home is painted first, before the sound is ready. The last song loads behind it, so opening it is instant. Exceptions that go straight to where they lead: an invite link, a file dropped on the app or opened with it, and a song opened by a connected program.
3. **Leaving a song** pauses it and keeps the place, loop and speed. Space and the other player keys do nothing on the start page. Recording: ask to stop first.
4. **Hero:** the last song, name at 34 px, artist, key, speed, "You play guitar." The big map shows how close each part is to full speed. One line under it says what is furthest off. The main button does what that line says: "Practise the solo" opens the song with the loop on that part and the trainer at its clean speed. Without history the main button is "Play".
5. **Song rows**, 54 high: round play button, title and artist, mini map, key, speed, last played, ⋯. Click opens, the round button opens and plays. Right-click and ⋯ open the song's menu.
6. **Home's list:** the nine latest, with filters Recent, each band and your most used tags ("To learn" in the picture is a tag), and Sort. **All songs:** every song, filters Everything, Yours, each band, Demo songs, Tags; columns that sort by click; a field that narrows the list as you type. Only visible rows are drawn, so 1000 songs scroll smoothly.
7. **Band page:** its songs with who changed them last, members, copy the invite link, rename, members and links, leave. Only what the app really knows: last change per song, not where people are.
8. **This week:** seven bars, total time, and "14 of 20 min today" when a daily goal is set.
9. **First run** (`home-first`): the coloured demo song, "Click a part to loop it, then slow it down until your hands have it", three cards (bring a tab, write a song, join a band), demo songs. It replaces the welcome window on desktop, and the browser version gets a welcome it does not have today. Better sounds are offered as one line after the first song has been played.
10. **Notices** (browser storage, backup, update, offline): the one-line form in the rules, one at a time, not in the list.

## Must still be there

Search and `#tag` search, sorting, tags, difficulty dots, new and changed marks, import by button and by dropping, new song, join with a link, rename in place, make shared, share a file, history, show in folder, remove with Undo, hide and show demo songs, back up all songs, daily goal, recovered edits after a crash, Back on a phone.

## Checks

- First change the tests: put "open a song" into one helper, `e2e/songs.ts` (`.library` is used 89 times in `e2e/`). Then change the page. Files: `app`, `firstrun`, `songmenu`, `responsive`, `back`, `keyboard`, `a11y`, `shared`, `band-*`, `backup`, `storage-full`. In the picture script, `player()` (`scripts/design-shots/browser.ts`) must then go to the song, not stop on Home.
- Cold start to Home under 1.0 s. Search with 1000 songs under 16 ms.
- A connected program can still open a song while Home is showing, and still learns what is open.

## Done when

- From starting the app to playing the last song: one click.
- Every item in the old list's menus works from the new rows.
