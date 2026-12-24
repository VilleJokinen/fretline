# Fretline documentation

| # | Doc | What it covers |
|---|---|---|
| 01 | [Vision & scope](01-vision.md) | Problem, goals, non-goals, principles, success criteria |
| 02 | [Architecture](02-architecture.md) | Components, processes, data flow, IPC, tech stack |
| 03 | [Song format](03-song-format.md) | Fretline Song JSON v1, the canonical file format |
| 04 | [Validation](04-validation.md) | Rules, error codes, error message contract |
| 05 | [MCP server](05-mcp-server.md) | Tools, resources, prompts, install, security |
| 06 | [Playback & audio](06-playback-and-audio.md) | Synth, SoundFonts, timing, latency, looping |
| 07 | [Rendering & UI](07-rendering-and-ui.md) | Views, layout, visual rules, shortcuts, perf budgets |
| 08 | [Practice features](08-practice-features.md) | Speed trainer, sessions, stats, the feedback loop |
| 09 | [Storage](09-storage.md) | Data directory, file layout, atomic writes, migrations |
| 10 | [Roadmap](10-roadmap.md) | Milestones M0–M6, tab editor milestones, release history |
| 11 | [Testing](11-testing.md) | Unit, golden, perf, MCP and manual tests |
| 12 | [Dev setup](12-dev-setup.md) | Prerequisites, commands, CI, releases |
| 13 | [Authoring guide (for Claude)](13-authoring-guide.md) | How an LLM should write Fretline songs |
| 14 | [Glossary & open questions](14-glossary-and-open-questions.md) | Terms, unresolved decisions |
| 15 | [Audio input & transcription (plan)](15-audio-input-and-transcription.md) | Recording, tuner, tab transcription, play-along scoring, stems: feasibility and phases |
| 16 | [Recording & export](16-recording.md) | Recording takes over a song, punch-in, latency offset, WAV export |
| 17 | [Recording: later plans](17-recording-later-plans.md) | Latency calibration, MP3/FLAC export, automatic timing fix (not scheduled) |
| 18 | [Transcription accuracy research](18-transcription-accuracy-research.md) | Ranked plan to make Transcribe to tab work on real distorted takes |
| 19 | [Audio-to-tab pipeline (plan)](19-transcription-pipeline.md) | Stage-by-stage transcription design, licences, what can ship, eval plan and roadmap |
| 20 | [Tab editor usability review](20-tab-editor-usability.md) | How intuitive the editor is vs Guitar Pro, MuseScore, Soundslice, Songsterr; ranked fixes and mockups |
| 21 | [Automatic harmony writing (research)](21-harmony-writing.md) | Harmony lines vs backing parts, what's deterministic vs Claude, inputs needed, other tools, ranked plan |
| 22 | [Shared projects (plan)](22-shared-projects.md) | A band (and Claude) editing the same songs Google-Docs style: keyed song model, server-ordered ops, Cloudflare sync server, undo/history, costs, privacy, milestones L0–L5 |
| 23 | [Context menus (proposal)](23-context-menus.md) | Right-click menus per area (library, score/bars, sections, tracks, takes), existing commands they map to, keyboard/touch/a11y rules, web parity, slices CM0–CM6 |
| 25 | [Licensing audit](25-licensing.md) | Can Fretline be sold: own licence, every dependency, assets, ML models, alphaTab/SpessaSynth, paid-distribution options, what to fix |
| 26 | [Backing tracks](26-backing-tracks.md) | Importing your own audio and lining it up with the tab: model, milestones B0–B7, decode route (B0 spike results) |
| 27 | [Play, Edit and Tracks](27-play-edit-tracks.md) | Plan: separate Play / Edit / Tracks modes, Edit track dropdown, takes and backing audio in one Tracks view (not built) |
| 28 | [Accounts (design)](28-accounts.md) | Optional email-code accounts for Pro and Bands: data model, D1 in the sync Worker, mail provider, offline signed entitlement, replacing CREATE_TOKEN, security and GDPR |
| 29 | [Band rooms on accounts (D3 design)](29-band-rooms.md) | Rooms need Bands, members are accounts: invites, new devices, old rooms' grace period, remove and transfer, read-only when Bands lapses, rate limits |
| 30 | [Crash reports, Report a problem, Send feedback](30-crash-reports.md) | What the app keeps about crashes, scrubbing, the report and feedback the user reads and sends, how to set the support address |
| 31 | [Pro features](31-pro.md) | Which features need Pro, the launch switch, the upgrade prompt, never locking out songs or takes |
| 32 | [The browser version](32-browser-version.md) | Where browser songs live, backups and restore, persistent storage, what the browser can't do, install/offline, Safari audit and Mac test checklist |
| 33 | [Microsoft Store (MSIX)](33-microsoft-store.md) | Building the MSIX package, sideload testing, how the packaged app differs, test results, Partner Center submission steps |
| 34 | [Review Claude's edits](34-review-claude-edits.md) | Claude's edits to a shared song as a local draft you accept or discard before the band gets it |
| 35 | [The pilot](35-pilot.md) | Guide for the first bands using shared songs (start, invite, record, feedback, what isn't finished), and reading the weekly counts |
| 36 | [Incidents](36-incidents.md) | What to do when the sync server fails, data is lost or a secret leaks; personal data breaches and the 72-hour notice; templates |
| 37 | [Renaming the product](37-renaming.md) | One setting for the display name, which identifiers stay and why, what an installed copy needs, step-by-step checklist |
| 38 | [Design](38-design.md) | How the app looks: colours, the colour of each song part, type, sizes, buttons, menus, names, what done means. The steps that build it are in [design/](design/) |
| – | [Setup guide](setup-guide.md) | Step-by-step: Claude Desktop, MCP extension, better sounds |
| – | [Help pages](help/) | For users, ready for the website: audio interfaces tried so far, exporting songs, recording troubleshooting |
| — | [ADRs](adr/) | Architecture decision records |

## Conventions

- **MUST / SHOULD / MAY** follow RFC 2119.
- "Verify" marks a detail that depends on the pinned alphaTab or SDK version. Confirm it with a golden test before relying on it.
- Diagrams use Mermaid, which GitHub renders natively.
