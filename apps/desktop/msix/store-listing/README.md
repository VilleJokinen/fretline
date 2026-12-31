# Pictures for the Microsoft Store page

What to upload in Partner Center under **Store listings** ([docs/33](../../../../docs/33-microsoft-store.md#submitting-to-the-store)). Nothing here is part of the app or of its package.

## Screenshots

Under **Desktop**, in this order. All are 1920×1080 PNG, in the dark theme. The caption goes in the field beside each picture (200 characters at most), never into the picture.

| File | Caption |
|---|---|
| `1-play.png` | Play any tab. The parts of the song have their own colours: click one, press Loop and slow it down. |
| `2-edit.png` | Write tab from the keyboard. With a shared song, your bandmates’ changes show up as they make them. |
| `3-tracks.png` | Record your part over the song. Takes line up with the tab and play in place of the synth. |
| `4-focus.png` | Focus fills the screen with the part, the beat and the notes, large enough to read with the guitar in your hands. |
| `5-progress.png` | See how fast you play each part cleanly, and which bars to practise next. |
| `6-home.png` | Your last song, the part that needs work and what changed in your band, all on the start page. |

Recording and Progress are part of Pro, and sharing a song with a band is part of Bands. Say so in the description of the page.

## Store logos and other pictures

| File | Where it goes |
|---|---|
| `icon-300.png` | 1:1 app tile icon, 300×300 |
| `hero-1920x1080.png` | 16:9 super hero art. It has no text, as the Store asks |

Poster art and box art are not needed for an app.

## Making them again

From the root of the repository:

```sh
bun run site:screenshots store   # the six screenshots
bun run site:og                  # the wide picture (and the website's link previews)
bun run icons:app                # the tile icon (and every other icon)
```

Look at each one afterwards, and at its caption.
