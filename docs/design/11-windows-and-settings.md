# Step 11 — Windows and Settings

Share, export, upgrade, new song, tuning, history and all other windows get one form. Settings becomes a page with plain sections.

|        |                                                                                      |
| ------ | ------------------------------------------------------------------------------------ |
| Needs  | [5](05-start-page.md), [6](06-menus.md)                                              |
| Size   | large                                                                                |
| Target | [dialogs](img/dialogs.webp), [settings](img/settings.webp)                           |
| Today  | `04-dialogs-share`, `04-dialogs-export`, `04-dialogs-upgrade`, `05-settings-general` |

![Target: dialogs](img/dialogs.webp)

![Target: settings](img/settings.webp)

## The vision

Every window answers one question and has one main button. Settings reads like a list of sentences you agree or disagree with.

## What you see

One Share window instead of four ways to share. A Pro window that shows what you get, not a paragraph about it. Settings you find by looking, with the technical ones under Advanced.

## Build it like this

1. **Share** replaces ShareDialog, the invite part of SharedDialogs, StartBandDialog's last step and ExportDialog: "With your band" (members, copy the invite link, who can edit), "As a file", "For another app". For a song that is not shared, the first part is "Start a band with this song" and walks through name, sign-in and payment inside the same window, only the steps that are needed.
2. **Pro** (`UpgradeDialog.svelte`): what you were about to do as the heading, a picture of it, three things that come with it, the price once, "Get Pro" and "Not now". Last line: what stays free. Texts and prices from the same place as the website.
3. **New song:** name, guitar or bass, strings, tuning, speed, meter, with a live line of empty tab that shows the tuning.
4. **Tracks and tuning, Song info, History, Tags, Join, Harmonize, Delete a take:** same frame, same field sizes, same button order. History names what changed and has Restore on each row.
5. **Shortcuts** (F1): grouped as in the app's screens, searchable, with the new names.
6. **Settings** is a page behind the navigation's Settings, and opens as a window of the same content from inside a song.

| Section           | Holds                                                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Look              | Theme, how songs open, string colours, fretboard, lowest string at the top, less motion, demo songs, tips                      |
| Sound             | Sounds, master, click and reverb volume, compressor, muted guitar sound                                                        |
| Practice          | Count-in when looping, ask after each pass, stop returns to where you started, daily goal, trainer defaults                    |
| Recording         | Input, timing test, latency, export folder and format                                                                          |
| Shortcuts         | The list, change, reset all                                                                                                    |
| Account and plan  | Sign in, plan, subscription, restore purchase, devices, download data, delete account                                          |
| Bands             | Your name and colour, shared songs, open invite links                                                                          |
| Backup            | Cloud backup, back up all songs, restore, storage                                                                              |
| Claude            | Connection, default tuning, review edits                                                                                       |
| About and updates | Version, updates, licences, report a problem                                                                                   |
| Advanced          | Tab editor, hear notes, key hints, Harmonize, writing takes as tab, new audio engine, amp sim, sync server, tokens, test songs |

7. Help in the navigation opens the guide, the shortcut list and "Report a problem".

## Must still be there

Every setting above, tested one by one. Links from other places to a certain section. The sentence that tells where an update puts files, what a crash report contains, and what deleting an account removes. Focus goes into a window and comes back out.

## Checks

- `a11y` (every settings section and window), `plans`, `upgrade`, `band-start`, `band-welcome`, `share`, `export`, `backup`, `cloud-backup`, `account-data`, `soundoffer`, `theme`.
- Offline, signed out, expired plan, read-only band: each window says what is wrong and what to do.

## Done when

- No window scrolls at 1440 × 900 except Shortcuts and Licences.
- Nobody has to know what `.fretline` means to send a song to a friend.
