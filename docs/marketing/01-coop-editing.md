# Clip 1: Write the song together (co-op editing)

**Length:** 45 s · **Message:** two people edit the same tab at the same time and see each other's changes live, like a shared doc. · **Pitch line:** _Write the song together._

## Setup

Two people on one screen: **you** in the desktop app on the left half, **the bandmate** in the browser version on the right half (Win+← and Win+→ to snap the windows). That shows in one frame that a bandmate needs nothing installed. If two people record it, run the second window on a second PC and capture both with OBS (or film the second screen and put it picture-in-picture).

### Prep (do all of this before recording)

1. **Server:** sharing needs the sync server and accounts. Use the production server if it is live, otherwise a local one (`bun run dev:sync`, see `apps/sync/README.md`) and point both windows at it.
2. **Accounts:** account A (you) has Bands; account B (the bandmate) is a free account. Give B a display name that reads well on screen, such as "Mikko"; the carets show names on hover and in the people list.
3. **Desktop, account A:** Library → right-click **Glass Harbor** → **Make a copy to edit**. Open the copy: **Ctrl+2** (Edit) → **Info** → set Artist to your band's name, Title to "Glass Harbor" → Save.
4. Delete the chorus's guitar notes in the copy (select the chorus bars on the guitar track, Delete) so there is something to write on camera. Keep the intro and verse.
5. Library → right-click the copy → **Make shared**. It moves to **Shared songs** and opens.
6. Right-click it → **Copy invite link**. Keep the link in the clipboard (or in a text file off screen) for take 2 onwards.
7. **Browser, account B:** open the browser version, sign in as B. Don't join yet: joining is on camera.
8. Turn off notifications, close every other tab, set both windows to the same zoom (the zoom at the lower right of the tab).
9. Rehearse the riff you'll type in step 4 below twice. Typos on camera read as lag.

## Shot list

| Time      | Screen                                                                | Action (exact)                                                                                                                                                                                                                                                      | Caption                                  | Voice-over (optional)                                        |
| --------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------ |
| 0:00–0:05 | Desktop left, song open in Play mode (Ctrl+1); browser right, library | Nothing moves. Hold 1 s, then the pointer moves to the browser window.                                                                                                                                                                                              | **Your song. Your bandmate.**            | "Here's our song, and here's Mikko."                         |
| 0:05–0:12 | Browser                                                               | Library → **Join…** → paste the invite link (Ctrl+V) → **Join**. The song opens in the bandmate's window.                                                                                                                                                           | **Join with a link. No install.**        | "He joins with a link, straight from the browser."           |
| 0:12–0:14 | Both                                                                  | Desktop: **Ctrl+2** (Edit), pick **Guitar** when asked which track. Browser: **Ctrl+2**, pick **Guitar** too.                                                                                                                                                       |                                          |                                                              |
| 0:14–0:25 | Browser (right) is the focus, desktop visible                         | Bandmate clicks the first beat of the **Chorus** (bar 7), low E string, and types the chorus riff: `0` → `0` → `3` → `5` (→ after each fret, or as the editor needs). **On the left, the notes appear in the desktop window as he types**, with his coloured caret. | **See every change as it happens.**      | "He writes the chorus, and I see it land as he types."       |
| 0:25–0:33 | Desktop (left) is the focus                                           | You click bar 8, A string, type a short answer phrase (3–4 notes). The bandmate's window shows your caret in your colour.                                                                                                                                           | **Both of you, at once.**                | "I answer in the next bar. No sending files back and forth." |
| 0:33–0:38 | Both                                                                  | Desktop: **Ctrl+1** (Play), click **Chorus 1** in the section bar, **Space**. Both windows play the new chorus (only the desktop's audio is recorded).                                                                                                              | **Everyone has the latest version.**     | "And it's already the latest version, for both of us."       |
| 0:38–0:45 | End card                                                              |                                                                                                                                                                                                                                                                     | _{{PRODUCT}} · Write the song together._ |                                                              |

## Check before recording

- [ ] Remote notes really show within half a second on this network. If the sync server is far away, record on a wired connection.
- [ ] The editor's behaviour for typing several frets in a row (whether → is needed between notes, and the note length the editor gives them) matches the keys above; adjust step 0:14–0:25 to what the editor does today. Pick a note length first (the toolbar) so the riff fills the bar as written.
- [ ] Carets show names; nothing shows an e-mail address (the people list and account menu do: keep them closed).
- [ ] The invite link is never readable on screen (paste it without showing it, or blur the field in the edit).
- [ ] The browser window doesn't play audio at the same time as the desktop (mute the browser tab).

## Variants

- **15 s social cut:** 0:12–0:25 only, with the caption "Your bandmate types. You see it." and the end card.
- **Phone:** if the browser version reads well on a phone, a third angle with the bandmate on a phone in hand sells "anywhere". Optional.
