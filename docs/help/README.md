# Help pages

User-facing help, written so the website can publish these files as they are. Everything else in `docs/` is for people working on Fretline; these pages are for people using it.

| Page                                                      | For                                                                                 |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| [Audio interfaces](audio-interfaces.md)                   | Which interfaces have been tried, what to pick in Fretline, and how to report yours |
| [Exporting your songs](exporting-songs.md)                | Which files a song can be saved as, and what each one keeps                         |
| [Recording troubleshooting](recording-troubleshooting.md) | Every recording message Fretline shows, what it means, and what to do               |

## Rules for these pages

- Each file starts with front matter (`title`, `description`) and one `#` heading, so a static site generator can use it unchanged.
- Plain language, second person, Windows first (the desktop app); browser differences in their own short section.
- Quote the app's messages exactly as `src/recording/faults.ts`, `inputTest.ts` and `calibrate.ts` say them, so a user can search for what they see. When a message changes, change it here too.
- Links only to other help pages, never into the developer docs (the website won't have them).
- Never claim an interface was tested unless someone recorded with it in Fretline: say what was checked and when.
