# Step 12 — Phone and tablet

On a phone the browser version gets its own start page, a player with thumb-sized buttons, and one sheet for the rest.

|        |                                                                                         |
| ------ | --------------------------------------------------------------------------------------- |
| Needs  | [5](05-start-page.md), [7](07-side-panel.md), [10](10-focus-strip-highway-fretboard.md) |
| Size   | medium                                                                                  |
| Target | [phone](img/phone.webp)                                                                 |
| Today  | `08-phone-first`, `08-phone-after`, `08-phone-play`, `08-phone-menu`                    |

![Target: phone](img/phone.webp)

## The vision

A bandmate opens your link on the bus. In five seconds they see the song, press play and slow the chorus down. It does not feel like a shrunken desktop program.

## What you see

**Home:** the last song with its shape and one big button, recent songs, and Home, Songs, Bands, Settings along the bottom.
**Player:** the song's name, the tab, the map as a row you swipe, the loop and the speed side by side, a 68 px play button.
**More:** a sheet with eight tiles (Count-in, Click, Mute me, Trainer, Mix, Progress, Focus, Record) and rows for the tab view, notes from the band, Share, and Edit "on a bigger screen".

## Build it like this

1. The same components as on the desktop, put together by one file per page in `components/phone/`. No second copy of a button.
2. **Map:** blocks at least 64 wide, scrolls sideways, follows the song. Tap picks a part.
3. **Sheets** instead of pop-ups and side panels: from the bottom, corner 18, at most 85 % high, closed by swiping down, Back, or a tap outside. Mix, Progress, Band, loop, speed and trainer all use it.
4. **Lying down:** the tab takes the height; map and controls share one row, 56 high.
5. **Tablet** (600 to 1099): the desktop layout with panels over the card, everything at least 44 px, tiles in two rows below 900.
6. **First visit from an invite link:** "Mika invited you to Harbour Lights", your name, Join. Nothing else first.
7. Safe areas for notches; no layout jump when the address bar hides.

## Must still be there

Every item of today's menu. Back closes one layer at a time and leaves nothing behind. Edit says why it is not here.

## Checks

- `responsive`, `back`, `a11y` (phone), `firstrun`, `takes`, `shared`, `band-welcome`.
- 320 × 568, 375 × 812, 412 × 915, 812 × 375, 768 × 1024, 1024 × 768, and 200 % text.
- On a real phone, iPhone and Android: sound starts at the first tap, the bottom bar is not under the system's.

## Done when

- Play, loop and speed can be used with one thumb.
- Nothing scrolls sideways except the map and the tab.
