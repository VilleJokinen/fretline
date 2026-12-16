# 24 — Porting Fretline to Rust: feasibility study

- **Status:** research, no code changes
- **Date:** 2026-12-16
- **Question:** could all of Fretline, or almost all of it, be written in Rust instead of TypeScript/Svelte?

## TL;DR

**Not worth it. Keep the current split.** A *full* port is not realistic because the
score renderer, alphaTab, is a large TypeScript-only library with no Rust equivalent;
replacing it means writing a notation and tab engraver from scratch. An *almost full*
port is possible (Rust core, Rust-to-WASM UI running in the same webview) but it would
still call alphaTab, SpessaSynth, WebAudio and onnxruntime-web through JS glue, costs
roughly 5 to 8 months of feature freeze, and fixes no problem the app has today. The one
hybrid that is defensible (song-core in Rust, shared to the UI via WASM) adds a
language boundary on the hottest code path for gains that are mostly about taste.

Rust already owns the parts where native code pays off: file system, library index,
recording (cpal), FLAC export, transcription inference (tract), sharing, updater. Keep
adding Rust there, case by case, when a measured problem calls for it.

If the real motivation is learning or using Rust, there are two contained, useful
projects listed at the end that do that without stalling the app.

## 1. Inventory (main, 2026-12-16)

Non-test source lines, counted with `wc -l` (tests listed separately).

| Package | Language | Source lines | Test lines | What it is |
|---|---|---:|---:|---|
| `packages/song-core` | TypeScript | 10,454 | 5,187 | Song JSON schema (zod), validation, alphaTex conversion, expand, edit ops, harmony, transcription post-processing, live-edit doc/protocol, stats, GP/MusicXML import |
| `packages/mcp-server` | TypeScript | 4,296 | 1,439 | stdio MCP server (`@modelcontextprotocol/server`), tools, prompts, critique, harmony, takes |
| `apps/desktop/src` (UI) | TS 17,768 + Svelte 9,487 | 27,255 | 6,974 | Svelte 5 UI, alphaTab player wrapper, SpessaSynth engine, WebAudio amp/reverb/pan, WebGL highway, fretboard, editor, recording (web), library, shared songs client |
| `apps/desktop/src-tauri` | **Rust** | 5,990 | (inline) | Tauri 2 shell: 59 commands, library, store, stats, cpal recorder, FLAC, tract CRNN/Basic Pitch, share bundles, updater, MCP download |
| `apps/sync` | TypeScript | 1,212 | 726 | Cloudflare Worker + Durable Objects for shared songs |
| `packages/fixtures`, `bench`, `spike` | TS/JSON | small | | fixtures, perf gate, old spikes |

Totals: about **43,200 lines of TS/Svelte** (plus ~14,300 lines of TS tests and
Playwright e2e) versus **6,000 lines of Rust**. Rust is ~12% of the code today.

Third-party JS the app depends on at runtime, none of which has a Rust drop-in:

- **alphaTab 1.9** (MPL-2.0): score and tab engraving, cursor, alphaTex/GP/MusicXML
  importers, MIDI generation, built-in synth. Written in TypeScript and transpiled to
  C# and Kotlin by its author. No Rust target.
- **SpessaSynth 4.4** (opt-in engine, ADR-0008): SF2 synth in an AudioWorklet with
  per-channel outputs that feed the amp sim and reverb.
- **onnxruntime-web** (web transcription; desktop already uses tract in Rust).
- **zod** (schema plus the JSON Schema the MCP server publishes).
- **@modelcontextprotocol/server** (MCP SDK).

## 2. Feasibility per area

### song-core (10.5k lines): feasible, but only pays off if something else needs it in Rust

About 90% is pure data logic and ports cleanly: serde types for the schema, `schemars`
for JSON Schema, hand-written validation with the same diagnostics, alphaTex emitter,
edit ops, harmony, stats, live-doc flattening. Two files are tied to alphaTab and
cannot move:

- `roundtrip.ts` parses the generated alphaTex with alphaTab's own `AlphaTexImporter` to
  prove that what we emit is what alphaTab will play. In Rust you either drop this check,
  write and maintain an alphaTex parser that tracks alphaTab releases, or embed a JS
  engine (QuickJS/Boa) to run alphaTab, which defeats the purpose.
- `import-score.ts` converts alphaTab's `Score` model (GP 3 to 8, MusicXML) to Song JSON.
  Rust has partial Guitar Pro parsers (e.g. `guitarpro`, the one used by `ruxguitar`)
  but nothing that covers GP 3 to 8 plus MusicXML with alphaTab's fidelity.

The real cost is not the port itself, it is the boundary. 36 UI files import song-core
and call it synchronously, many times per edit (selection, locate, edit ops, history).
Once song-core is Rust, the UI reaches it either:

- through **Tauri `invoke`**: every call becomes async IPC with JSON serialization. The
  editor would need restructuring around async, and the web build has no Tauri at all; or
- through **WASM** (`wasm-bindgen`): calls stay synchronous, but every call crossing the
  boundary serializes the Song (or you keep the Song inside WASM and expose a handle API,
  which means Svelte can no longer react to the plain object). Adds a wasm-pack step to
  Vite, ~0.3 to 1 MB to the bundle, and source-level debugging across two languages.

Estimate: **3 to 5 weeks** for the port plus test port, then **1 to 3 weeks** rewiring
the UI and editor to the WASM API. Risk: medium; the golden tests (`golden.test.ts`) and
runtime fixtures make parity checkable, which helps a lot.

### MCP server (4.3k lines): feasible, modest gain

The official Rust SDK, `rmcp` (3.12 as of December 2026), covers stdio servers, tools,
prompts and resources. `.mcpb` bundles support a `binary` server type, so Claude Desktop
would no longer need the bundled Node path. Gains: one small native binary instead of
Bun-compiled executables and a Node bundle; faster cold start.

But: it needs song-core in Rust first, it loses the alphaTab round-trip check (see above),
and the distribution problem it would solve was already solved in PR 7 (release
downloads instead of a 57 MB sidecar). The eval harness (`packages/mcp-server/eval`) can
stay TS regardless.

Estimate: **1 to 2 weeks** after song-core. Risk: low.

### Desktop shell: already Rust

Nothing to do. 59 Tauri commands and the native audio input path are Rust today.

### UI (27k lines of TS + Svelte): the expensive part

Three ways to "port" it, none good:

1. **Rust web UI framework in the Tauri webview** (Leptos, Dioxus web, Yew). Still the
   DOM, still the webview, still alphaTab, SpessaSynth, WebAudio, WebGL and
   onnxruntime-web, now reached through `wasm-bindgen`/`web-sys` bindings you write and
   maintain yourself (alphaTab's API surface is large and evented). The app's hot paths
   (cursor, highway, fretboard) are already outside Svelte by design (ADR-0006), so the
   framework swap buys no speed. Costs: much slower edit-compile loop than Vite HMR,
   frameworks that still ship breaking releases, a smaller component ecosystem, and
   Claude writes Svelte/TS more reliably than Leptos/Dioxus, which matters for how this
   project is built. Estimate: **3 to 5 months** to parity, plus re-establishing the
   Playwright + axe suite against the new DOM.
2. **Native Rust GUI** (egui, iced, Slint, Dioxus native). Removes the webview, which
   removes alphaTab, WebAudio and WebGL along with it. You would need your own notation
   and tab renderer (see below), a native audio graph, and a wgpu highway. egui/iced
   accessibility (AccessKit) is behind what M5 shipped for screen readers and high
   contrast. Estimate: **a year or more** solo, and the score would look worse for most
   of that time.
3. **Keep Svelte**. Not a port, but the honest answer for the UI.

### Audio / synth: feasible on desktop, duplicates work on web

`rustysynth` (MIT, MeltySynth port, compiles to WASM) or `oxisynth` (FluidSynth port)
plus `cpal` could replace alphaTab's synth and SpessaSynth on desktop. alphaTab already
runs in external-media mode with SpessaSynth (ADR-0008), so it can follow an external
clock; a Rust engine would drive it over IPC. Amp sim, reverb sends and pan (PR 177)
would need re-implementing in Rust DSP.

Real gains: lower and more predictable output latency, and playback and recording on the
same native audio clock (helps take alignment and latency calibration). Costs: the web
build still needs a JS/WASM engine, so either two engines or rustysynth in an
AudioWorklet via WASM, plus a tone/feature re-test against the SoundFonts Ville already
signed off on. Estimate: **4 to 8 weeks**. Only do this if recording sync or latency is a
measured problem.

### alphaTab rendering: the blocker

There is no Rust library close to alphaTab. What exists: small tab generators
(`guitar-tab-generator`), a GP parser, and `ruxguitar`, a GP player with a simple tab
view built on iced. None does standard notation plus tab with SMuFL (Bravura) glyphs,
beaming, effects, multi-track layout, cursor and beat lookup, MIDI generation and
GP/MusicXML import. alphaTab has over ten years of work in it. Rewriting that is a
different project from Fretline, and Fretline's value (playing tabs Claude wrote, editing
them, practising against them) depends on it every second.

Verovio (C++, LGPL, has WASM builds and some tablature support) is the only other mature
engraver; it is not Rust, its tab support is thinner than alphaTab's, and it has no
player integration. Swapping to it would be a rewrite of the player for no gain.

### Web build: forces WASM for anything Rust

The web build (fretline.villejokinen.fi) is the same app without Tauri. Any Rust that
runs there must be WASM. Native-GUI options would run as a canvas app in the browser:
no native text selection or find-in-page, weaker screen-reader support, larger download.
Leptos/Dioxus web keep the DOM but still need the JS libraries above.

### Sync worker (1.2k lines): feasible, no gain

`workers-rs` supports Durable Objects. It would work and change nothing users notice.

## 3. Options

| | A. Full native Rust | B. Rust everywhere, UI in WASM | C. Hybrid: Rust core via WASM, Svelte UI | D. Status quo, Rust where measured |
|---|---|---|---|---|
| Rust share of code | ~100% | ~85 to 90% (JS glue remains) | ~45% | ~12%, grows case by case |
| alphaTab | Replaced by own engraver | Kept, via bindings | Kept | Kept |
| Web build | Canvas app, a11y regresses | Works, bigger bundle | Works | Works |
| Effort (one dev with Claude doing most typing) | 12+ months, parity unlikely | 5 to 8 months | 5 to 10 weeks | 0 |
| Feature freeze | Yes, long | Yes | Partial | No |
| User-visible gain | None for a long time, then a worse score view | None | None | n/a |
| Main risk | Never reaching parity | Interop bugs, slower iteration | Boundary cost on editor path, two toolchains | None new |

**What you would gain** with B or C: one language for core logic and the backend; a
small native MCP binary; Rust's stronger type system for the Song model; some personal
satisfaction. **What you would lose**: months of feature work (the repo has shipped
~180 PRs in under two weeks, all of which would pause or be done twice), the alphaTab
round-trip safety check, Vite HMR speed, the simplicity of one language in the webview,
and a lot of tested code (≈14k lines of tests to port or rewrite).

**Performance is not a reason.** Validation runs in milliseconds (ADR-0003). Measured on
2026-12-04: opening a 200-bar song is ~80 ms and almost all of it is alphaTab's own
parse and MIDI generation; playback uses ~3.5% CPU with no long tasks. Rust core code
would not touch either number.

## 4. Recommendation

**Choose D.** Do not port. Keep TypeScript for song-core, the MCP server, the sync
worker and the UI; keep Rust for the native shell and anything that needs native audio,
files or inference. This matches ADR-0003, and nothing found here overturns its
reasoning; the one new fact since then (MCP server size) was fixed by shipping it as a
release download.

Revisit only if one of these becomes true:

1. **alphaTab stops being viable** (licence change, abandoned, a blocking bug upstream
   won't fix). Then the question becomes "which renderer", and the language follows.
2. **Recording or playback sync is measurably wrong** in a way WebAudio can't fix. Then
   build a native Rust audio engine (rustysynth + cpal) for desktop only.
3. **The MCP server's runtime becomes a distribution problem again** (Node/Bun issues on
   users' machines). Then port the MCP server, with a minimal Rust song-core that covers
   schema and validation only, and keep the TS version as the reference until golden
   tests agree.

## 5. If the goal is to write more Rust

Two contained projects that are useful on their own and don't stall the app:

- **Native desktop audio engine spike** (rustysynth + cpal, behind the same
  Settings > Audio > Experimental switch SpessaSynth used). Measure output latency and
  recording alignment against today's engine. 2 to 3 weeks for a spike.
- **Rust MCP server prototype** with `rmcp` and a serde Song model plus validator, checked
  against the existing golden fixtures. Keep it out of releases until it matches the TS
  server's diagnostics on every fixture. 2 to 4 weeks.

Either one gives a real Rust code base in Fretline without betting the app on it.

## Sources

- alphaTab (TypeScript, transpiled to C#/Kotlin): https://github.com/CoderLine/alphaTab
- rmcp, official Rust MCP SDK: https://docs.rs/crate/rmcp/3.12.1
- rustysynth: https://github.com/sinshu/rustysynth
- oxisynth: https://docs.rs/crate/oxisynth/0.1.0
- Rust tab/notation crates surveyed: https://lib.rs/crates/ruxguitar, https://docs.rs/crate/guitarpro/0.3.0, https://docs.rs/crate/guitar-tab-generator/2.0.0
- Rust UI frameworks: https://slint.dev/blog/making-slint-desktop-ready, https://reintech.io/blog/leptos-vs-yew-vs-dioxus-rust-frontend-framework-comparison-2026
- Internal: ADR-0003, ADR-0006, ADR-0008; perf notes from PR 20
