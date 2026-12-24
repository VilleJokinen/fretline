# Demo videos: scripts and storyboard

Three short clips for the website, the store page and social posts. Together they tell the pitch in order:

> **Write the song together, record your part, practise it until it's tight.**

| #   | Clip                           | Length | Says                         | Script                                               |
| --- | ------------------------------ | ------ | ---------------------------- | ---------------------------------------------------- |
| 1   | Co-op editing with a bandmate  | 45 s   | Write the song together      | [01-coop-editing.md](01-coop-editing.md)             |
| 2   | Recording a take over the song | 40 s   | Record your part             | [02-record-a-take.md](02-record-a-take.md)           |
| 3   | Loop plus speed trainer        | 35 s   | Practise it until it's tight | [03-loop-speed-trainer.md](03-loop-speed-trainer.md) |

Each script has a prep list, a shot list with the exact clicks and keys, the on-screen captions, an optional voice-over, and what to check before you hit record. Claude is not in any clip: it is an optional helper and gets its own material later.

`{{PRODUCT}}` stands for the product name in captions and end cards until the name is final. The app itself still says Fretline; crop or blur the window title if that matters for a given cut.

## Storyboard at a glance

```
CLIP 1  WRITE IT TOGETHER (45 s)
┌──────────────┬──────────────┬──────────────┬──────────────┬──────────────┐
│ 0–5 s        │ 5–12 s       │ 12–25 s      │ 25–38 s      │ 38–45 s      │
│ Two windows  │ Copy invite  │ Bandmate's   │ You add the  │ End card     │
│ side by side │ link → paste │ caret types  │ chorus; both │ "Write the   │
│ same song    │ → Join       │ the verse    │ screens play │ song         │
│              │              │ riff live    │ it           │ together"    │
└──────────────┴──────────────┴──────────────┴──────────────┴──────────────┘

CLIP 2  RECORD YOUR PART (40 s)
┌──────────────┬──────────────┬──────────────┬──────────────┬──────────────┐
│ 0–4 s        │ 4–10 s       │ 10–26 s      │ 26–34 s      │ 34–40 s      │
│ Guitar +     │ R → arm      │ Count-in,    │ Take lane    │ End card     │
│ interface,   │ guitar, meter│ tab scrolls, │ appears; it  │ "Record your │
│ song open    │ moves        │ you play     │ plays back   │ part"        │
└──────────────┴──────────────┴──────────────┴──────────────┴──────────────┘

CLIP 3  PRACTISE UNTIL IT'S TIGHT (35 s)
┌──────────────┬──────────────┬──────────────┬──────────────┬──────────────┐
│ 0–4 s        │ 4–9 s        │ 9–26 s       │ 26–30 s      │ 30–35 s      │
│ Chorus at    │ Click Chorus │ Trainer on:  │ Stats panel: │ End card     │
│ full speed:  │ (1) → loop; T│ 76 % → 100 % │ clean BPM    │ "Practise it │
│ "too fast"   │ trainer      │ pass by pass │ went up      │ until it's   │
│              │              │ G G G        │              │ tight"       │
└──────────────┴──────────────┴──────────────┴──────────────┴──────────────┘
```

A 2-minute cut for the website's hero is the three clips back to back with the end cards replaced by a 1 s title card each ("1 · Write it together", …) and one end card at the end.

## Recording setup (all clips)

- **Screen:** 1920 × 1080, Windows scaling 100 % or 125 % (the app's minimum width is 1024 px; 125 % keeps text readable on phones). Record at 60 fps, export 1080p and a 1080 × 1350 (4:5) crop for social feeds.
- **Tool:** OBS Studio, one scene per clip. Capture the app window, not the whole desktop, so notifications never show. Turn on Windows' Do not disturb.
- **Theme:** pick one theme in Settings and keep it for all three clips.
- **Cursor:** enlarge the pointer (Windows Settings → Accessibility → Mouse pointer, size 2) and turn on click highlighting in OBS (or a cursor-highlight tool) so viewers see each click.
- **Keys:** show pressed keys on screen (for example Carnac or KeyCastOW) in clips 2 and 3: the shortcuts are part of the message.
- **Audio:** record the app's output on its own track (OBS → Application Audio Capture) and the guitar on another, so the mix can be fixed afterwards. Never record the microphone.
- **Data:** use a fresh data folder with no personal songs or names in it: start the app with `FRETLINE_HOME` pointing at an empty folder (docs/12-dev-setup.md#using-a-dev-data-dir), then follow each clip's prep.
- **Song:** Glass Harbor, the built-in demo (E minor, 118 BPM, Intro 2 bars, Verse 4, Chorus 4; its own trainer range is 90 → 118 BPM). It is short, sounds good on the synth and every clip can reuse it. Demos can't be edited or recorded into, so each clip starts from **a copy** (prep says how). The demo's artist field says "Claude": change it in the copy (Song info) to your band's name, so Claude is not on screen.
- **Captions:** burned in, bottom third, max 6 words per line, 2 s minimum on screen. The voice-over is optional; the clips must work muted (most social views are).

## End card (all clips)

3–5 s, plain background in the site's colours:

```
{{PRODUCT}}
<the clip's line from the pitch>
Free for Windows and the browser · {{DOMAIN}}
```

## Before publishing

- [ ] No real e-mail addresses, account names, invite links or file paths visible (blur them, or use a demo account named after the band).
- [ ] The window title and any "Fretline" text are acceptable for this cut, or cropped.
- [ ] Captions spell-checked; the clip works with sound off.
- [ ] Loudness about −14 LUFS integrated for web and social.
- [ ] Each clip exported in 16:9 1080p and 4:5; a poster frame (PNG) saved next to each for the website's `<video poster>`.
