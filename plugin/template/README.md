# {{PRODUCT_NAME}} for Claude

Connects Claude to [{{PRODUCT_NAME}}]({{WEBSITE}}), a guitar practice app for Windows. Claude can write songs, riffs, backing tracks and technique exercises straight into your {{PRODUCT_NAME}} library, edit and critique the songs you already have, add bass, keys or harmony parts, build exercises from the bars your practice stats say you miss, and open a song in the app at the right section, speed and loop. In a band room, Claude can work on the shared song you have open and leave notes on bars for your bandmates.

The connection is free with every {{PRODUCT_NAME}} plan.

## What you need

- **{{PRODUCT_NAME}} for Windows**, free from [{{DOWNLOAD_URL}}]({{DOWNLOAD_URL}}). Writing and editing songs works without the app running; opening, playing and mixing songs needs it open.
- **Node.js 20 or newer** on your `PATH` ([nodejs.org](https://nodejs.org)). The server is a single JavaScript file run by `node`.
- **Claude Code**, or **Cowork** running on your own computer. Plugins' local servers don't run in Claude Desktop's chat or on claude.ai: for those, use **Install in Claude Desktop** in the app's Settings → Claude instead.

## Install

From the Claude directory, or from a terminal:

```bash
claude plugin marketplace add {{PLUGIN_REPO}}
claude plugin install {{PRODUCT_SLUG}}@{{PRODUCT_SLUG}}
```

Then restart Claude Code and ask: _"Is {{PRODUCT_NAME}} running?"_ Claude calls `get_app_status` and tells you what it sees.

If your library is in a non-default folder, set the `FRETLINE_HOME` environment variable to it before starting Claude Code (the app uses the same variable).

## Try it

- _"Write me a mid-tempo groove metal riff in Drop C with bass and drums, about 16 bars."_
- _"Make me an exercise from my weakest bars."_ (uses your practice stats)
- _"Add a walking bass line to the song I have open, then loop the chorus at 80 %."_
- _"Arrange a beginner keys part for my bandmate Sam in our shared song, and leave them a note."_
- _"Write a new song in the style of 'Low Tide Chug', but faster."_
- _"Critique the song I have open and fix the three things that would help it most."_

## Prompts

Clients that show MCP prompts (slash commands in Claude Code) offer these ready-made flows:

{{PROMPTS}}

## Tools

{{TOOLS}}

Every tool is annotated: read-only tools are marked `readOnlyHint`, and tools that overwrite or delete are marked `destructiveHint`, so Claude asks before using them where your settings say so.

## How it works

The server runs on your computer over stdio, started by Claude when it needs it. It reads and writes the same library folder as the app (`%APPDATA%\fi.villejokinen.fretline` by default, or `FRETLINE_HOME`) and nothing outside it:

- Songs are checked against the song format before they are saved. Invalid songs are refused with the exact problems, so Claude can fix them.
- Every saved song has a revision. An edit made from an older revision is refused (`E_CONFLICT`), so Claude never overwrites a change you made in the app in the meantime. Deleted songs go to the trash for 30 days.
- To open or play a song, the server leaves a small command file that the running app picks up. The app writes its status (open song, playback position, mixer) to a file the server reads.
- Shared songs in band rooms are sent through the app, never by the server itself. With review turned on (the default), Claude's edits to a shared song wait as a draft in your app until you accept them.

The server makes **no network connections** and sends no telemetry.

## Privacy policy

The full policy is at [{{PRIVACY_URL}}]({{PRIVACY_URL}}). In short:

- **What it reads and writes:** your song library, practice stats, recorded-take metadata (not the audio), the app's settings and status files, all in the library folder on your computer. It keeps a log of its own errors in `logs/mcp.log` there (5 files of 1 MB, rotated), and records which Claude app last connected (name and version) so the app can warn when the server is outdated.
- **What leaves your computer:** nothing, from this server. What a tool returns goes into your Claude conversation, which Anthropic handles under your own agreement with Anthropic. Edits to a shared song that you accept are sent by the {{PRODUCT_NAME}} app to your band room, as the app's privacy policy describes.
- **Sharing with third parties:** none. **Retention:** your files stay until you delete them; the trash is emptied after 30 days; logs are overwritten as they rotate.
- **Contact:** {{SUPPORT_EMAIL}}.

## Troubleshooting

| What you see | What to do |
|---|---|
| "{{PRODUCT_NAME}} is not running" | Start the app. Songs are still saved; open them from the library later. |
| `node` not found / the server doesn't start | Install Node.js 20 or newer and restart Claude Code. |
| "the app is newer than this server" | Update the plugin (`claude plugin update {{PRODUCT_SLUG}}@{{PRODUCT_SLUG}}`), then restart Claude Code. |
| `E_CONFLICT` or `E_EDITING` | The song changed in the app. Claude reads it again and re-applies its change; if you are mid-edit, let the autosave land. |
| A shared song can't be edited | Open it in the app (under Songs, among its band’s songs) and stay online. |

Problems or questions: [{{SUPPORT_URL}}]({{SUPPORT_URL}}) or {{SUPPORT_EMAIL}}.

## License

{{LICENSE_TEXT}}
