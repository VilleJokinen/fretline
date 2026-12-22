# Submitting to the Claude directory

Read on 2026-12-22 from the directory's public pages:

- [Anthropic Software Directory Policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy) (cited as _Policy_ below)
- [Publishing to the directory](https://claude.com/docs/directory/publish)
- [Submitting a plugin](https://claude.com/docs/plugins/submit)
- [Pre-submission checklist](https://claude.com/docs/plugins/pre-submission-checklist)
- [Platform support](https://claude.com/docs/plugins/platform-support)
- [Connector review criteria](https://claude.com/docs/connectors/building/review-criteria)
- [Plugins reference](https://code.claude.com/docs/en/plugins-reference)

These pages change. Read them again before submitting.

## The one thing to know first

**A directory plugin's local MCP server runs only in Claude Code and in Cowork on the user's own computer.** The platform-support table marks a local server as _Ignored_ in Chat, which means claude.ai on the web, the Claude desktop app's chat and the mobile apps. So the directory listing reaches Claude Code and Cowork users. Most players who just chat with Claude in Claude Desktop still need the **Install in Claude Desktop** `.mcpb` from the app's Settings → Claude. Keep that path working. The directory no longer _lists_ `.mcpb` desktop extensions, but users can still install them by hand.

The listing is still worth having: it is a store page, it makes the connection discoverable, and it serves Claude Code users.

## What could block or delay approval

Ordered by how likely each one is to cause trouble. Items marked **fix** need a change before submitting.

| # | Issue | Rule | Status |
|---|---|---|---|
| 1 | **The server bundle is 3.3 MB.** Any file other than an image or font over 256 KiB is _held for a reviewer_. 2.2 MB of it is alphaTab, used for the stage-8 round-trip check in `validate_song` / `create_song`, plus 0.6 MB of MCP SDK. Minified code is held too, so the build leaves it unminified (3.3 MB minified would still be over the limit). | Checklist: files in the plugin folder | Held, not blocked: expect a slower human review. Shrinking it means dropping the alphaTab round-trip from the plugin build. Not worth it unless review stalls |
| 2 | **`add_note` has no annotations.** Every tool needs a `title` and the applicable `readOnlyHint` / `destructiveHint`. | Policy 5E; review criteria | **Fix** in the server (tool-quality PR, after #214). `build.ts` reports it as a blocker until then. Also review whether `update_song` (full replace) and `patch_song` should be `destructiveHint: true` |
| 3 | **Upsell text in a tool result.** `get_practice_stats` on a locked install says _"Tell the user they can get Pro in the app under Settings → Account"_. The review criteria reject tool descriptions that "promote products and services" or tell Claude how to behave, and Policy 4C covers software that is a promotional vehicle. This is a result, not a description, but a reviewer will read it the same way. | Policy 2, 4C; review criteria (prompt injection) | **Fix:** state the fact neutrally ("Practice stats need Pro, which isn't active in this app"), with no instruction to sell |
| 4 | **It needs the separately installed Windows app.** No rule forbids this, but reviewers must be able to test every tool (Policy 3D: "a standard testing account with sample data"). Most tools work without the app running: the library, validation, harmony, critique and editing all work against the data folder, on any OS. Opening, playback, mixer and app status need the app. | Policy 3D | Give reviewers a free download link and the test steps below. The Claude connection is free in every plan, so no paid account is needed |
| 5 | **Node.js must be on `PATH`.** The pages don't say whether Claude Code or Cowork provide `node`. Claude Code's native installer doesn't need Node, so some users won't have it. | (not stated) | Documented in the plugin README. A compiled binary would avoid it, but it is ~40 MB (over the 5 MiB per-file limit) and executables are held |
| 6 | **The product name in the server.** Tool descriptions, the server's `instructions`, its MCP name (`fretline`), the `FRETLINE_HOME` variable and the data folder `fi.villejokinen.fretline` all carry the current name. The listing will show the new one. | Policy 2 (descriptions must match the software) | Rename the user-visible text with the product rename. Keep the data folder and variable, which are internal, and mention them in the README as today |
| 7 | **Licence and source.** The server is GPL-3.0-or-later. Shipping the bundle in a public repo while the main repo is private needs a source offer (GPLv3 §6). An unminified bundle is arguably not the "preferred form for modification". As sole copyright holder, Ville can instead license the plugin repo differently. | Checklist: LICENSE (blocks if missing); GPLv3 | **Decide** before publishing: keep GPL and link the server's source (e.g. a public mirror of `packages/mcp-server` + `packages/song-core` at the release tag), or pick another licence for the plugin. `THIRD_PARTY_NOTICES.txt` covers the bundled packages either way (alphaTab is MPL-2.0: its notice and source link are in it) |
| 8 | **Dependencies must be "reasonably current".** `@modelcontextprotocol/server` is pinned at 2.4.0; 2.6.0 is out. | Policy 5G | **Fix:** bump the SDK (and client) before submitting, and run the MCP tests |
| 9 | **Privacy policy URL.** Missing or incomplete privacy policies are rejected immediately. The plugin README has a privacy section, and the manifest needs `privacyPolicyUrl`. | Submission page (local servers); Policy 1D–1G | `legal/privacy.md` must be published on the website before submitting, and should get a short paragraph on the Claude connection matching the README's (what the server reads and writes, nothing sent, client name recorded, logs) |
| 10 | **Name rules.** The plugin `name` can't start with `claude-` or `anthropic-`, can't be a reserved word, and "claude" as a whole word elsewhere is a warning. Not confusable with other listings or brands. | Plugins reference; checklist | `build.ts` checks the slug. Don't call it "…-for-claude"; the display name can be "{{PRODUCT_NAME}}" alone |
| 11 | **Tool results that instruct Claude.** `critique_song` returns a brief that asks Claude to apply changes, and `create_song` returns a "next step". These are the tools' documented purpose and point only at this server's own tools, which the policy allows. Shared-song results tell Claude what to tell the user. | Policy 2A–2G | Fine as is, but keep them about this server's own tools and the user's request. Never point to other software |
| 12 | **Token frugality.** The policy asks for frugal tool lists and results. The tool list has a size budget test (`server.test.ts`), and long songs come back whole from `get_song`. | Policy 5B | Covered by the reliability work (large songs) |
| 13 | **Error messages.** Generic errors fail review. Ours return a code, a message and a hint; `E_INTERNAL` is the only generic one (unexpected exceptions). | Policy 5A; review criteria | Fine; the tool-quality PR tightens the hints |

Not a problem: the server makes no network connections (`network.hosts` is empty in the manifest), stores no conversation content, doesn't read Claude's memory or chats (Policy 1G), handles no money, and generates no audio with AI (Policy 4B: songs are notes played by a SoundFont synth).

## Submission form answers

**Source:** the public plugin repo, branch `main`, plugin path `/` (empty).

**Listing details**

- Name: `{{PRODUCT_NAME}}`
- One-liner: _Write, edit and practise guitar tabs, backing tracks and exercises in {{PRODUCT_NAME}}._
- Description: the first two paragraphs of the plugin README.
- Category: Music / Education (whichever the portal offers).
- Example prompts (at least three, Policy 3E):
  1. "Write me a mid-tempo groove metal riff in Drop C with bass and drums, about 16 bars."
  2. "Make me an exercise from my weakest bars."
  3. "Add a walking bass line to the song I have open, then loop the chorus at 80 %."
  4. "Critique the song I have open and fix the three things that would help it most."
- Support: `{{SUPPORT_URL}}`, `{{SUPPORT_EMAIL}}` (Policy 3B: verified contact, answer issues in reasonable time).

**Data handling**

- Stores personal data? Only on the user's computer: their song library, practice stats and the app's settings, which the app already keeps. The server adds an error log and the name and version of the connected Claude app.
- Sends data to services other than declared connectors? No. The server makes no network requests. (Edits to a shared song are handed to the user's own app, which syncs them to the band room the user joined. The server doesn't send them.)
- Retention: until the user deletes them; trash 30 days; logs rotate at 5 × 1 MB.
- Intended for under-18s? Not specifically; check the app's own age terms (`legal/terms.md`).

**Compliance:** contact email, plus the acknowledgements the portal lists.

## Reviewer test instructions

Paste into the submission's testing notes:

> 1. Install {{PRODUCT_NAME}} for Windows from {{DOWNLOAD_URL}} (free; the Claude connection needs no account or paid plan). Start it once, then open Library → Open a demo song.
> 2. Make sure Node.js 20+ is installed, install the plugin in Claude Code, and restart Claude Code.
> 3. Ask: "Is {{PRODUCT_NAME}} running?" (`get_app_status`), then "List my songs" (`list_songs`).
> 4. Ask: "Write a 16-bar blues shuffle in A with bass and drums." Claude calls `get_format_spec`, `create_song` (the song opens in the app) and `critique_song`.
> 5. Ask: "Add a keys part to it", then "Loop bars 5–8 at 75 % with the metronome on" (`patch_song`, `control_playback`, `get_app_status`).
> 6. Ask: "Delete that song." `delete_song` moves it to the trash; it is recoverable in the app for 30 days.
>
> Without Windows: the server also runs on macOS and Linux against an empty library (set `FRETLINE_HOME` to any folder). Steps 3–4 and 6 work there; opening and playing songs needs the app.

## Before each submission

- [ ] `product.json` has the real name, URLs, contact and licence; `bun run plugin:build` reports no blockers
- [ ] Items marked **fix** above are done
- [ ] The privacy policy and download page are live at the URLs in `product.json`
- [ ] The build output is pushed to the public repo and tagged `v<version>`
- [ ] Installed from the public repo in Claude Code on a clean Windows machine with Node, and the reviewer steps pass
