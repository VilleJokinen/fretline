# Setup guide: Claude Desktop and better sounds

Takes about 10 minutes. Written for Windows, the only platform with a desktop app for now.

## 1. Install Fretline

1. Download `Fretline_<version>_x64-setup.exe` from the [latest release](https://github.com/VilleJokinen/fretline/releases/latest) and run it.
2. Windows says "Windows protected your PC" because the app is not code-signed yet. Click **More info**, then **Run anyway**.
3. Start Fretline. On first launch a **Welcome** window lets you open a demo song or import a file. It also offers both steps below (Claude Desktop extension and better sounds) as buttons; you can use those, or follow sections 3 and 4 later. The built-in example songs play right away.

On macOS or Linux, use the [browser version](../README.md#install). It can't connect to Claude, so the rest of this guide doesn't apply.

## 2. Install Claude Desktop

1. Download Claude Desktop from <https://claude.ai/download> and install it.
2. Open it and sign in.

If you use Claude Code, skip to [Claude Code](#claude-code-instead-of-claude-desktop).

## 3. Connect Fretline to Claude Desktop

Start Claude Desktop and sign in first. A Claude Desktop that has never been started, or is still on its sign-in screen, can drop the extension without showing anything.

1. In Fretline, click the **gear icon** in the top bar to open **Settings**.
2. Click **Claude** in the sidebar, then **Install in Claude Desktop**. Fretline saves the Fretline extension (`fretline.mcpb`, under 1 MB) to your **Downloads** folder and hands it to Claude Desktop.
3. Claude Desktop shows an install dialog for the extension. Confirm it. Nothing else needs installing; Claude Desktop runs the extension with its own Node.js.
4. If no dialog appears, install the file by hand: in Fretline click **Show in folder** to find `fretline.mcpb`, then in Claude Desktop open **Settings → Extensions** (newer versions: **Settings → Desktop app**, **Manage** next to Extensions), click **Advanced settings**, then **Install Extension…** and pick the file.

### Check that it works

In a new Claude Desktop chat, ask:

> Check Fretline's app status.

Claude should call the Fretline tool `get_app_status` and report the app version. If it does not see any Fretline tools, fully quit Claude Desktop (tray icon, **Quit**), start it again, and make sure the Fretline extension is enabled in Claude Desktop's extension settings.

Then try a real request:

> Write me a Drop C# palm-mute exercise that starts at 120 BPM and open it in Fretline.

The song appears in the Fretline library and opens in the player.

### Claude Code instead of Claude Desktop

In Settings → Claude, click **Download server** (about 55 MB, it carries its own runtime), then run the command shown below the button in a terminal. It looks like:

```bash
claude mcp add fretline -- "C:\Users\<you>\AppData\Local\fi.villejokinen.fretline\mcp\fretline-mcp.exe"
```

More options and manual config: [05-mcp-server.md](05-mcp-server.md#installing).

## 4. Download the better sounds

The built-in sounds are small (1.3 MB) and thin. The optional sound pack is GeneralUser GS by S. Christian Collins, 31 MB, with fuller guitars, basses and drums.

1. Open **Settings** (gear icon) and click **Audio** in the sidebar.
2. Under **Sounds**, click **Download better sounds**. Wait for the percentage to reach 100. The app verifies the file before using it and selects it in the **Sounds** list automatically.
3. Press play on any song. Sounds load for a few seconds the first time.

The button needs an internet connection and disappears once the pack is installed. You can switch back any time by picking another entry under **Sounds**.

### Use your own SoundFont instead

Click **Add a SoundFont…** in the same section and pick any General MIDI `.sf2` or `.sf3` file. It is copied into Fretline's data folder and shows up in the **Sounds** list; its **Remove** button deletes it. Large files use a lot of memory; files over 512 MB are refused.

### Optional: reverb

The **Default reverb** slider in the same section is off to start with. Raise it to add room sound to songs that don't set their own reverb.

### Per-track sounds

Each track also has its own instrument (for example nylon guitar or slap bass) in the **Mix** popover (**X**) while a song is open. You can also ask Claude, for example: "Switch the bass to fretless and turn the reverb up a little."

## Troubleshooting

| Problem                                                       | Fix                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude doesn't see Fretline tools                             | Quit Claude Desktop completely and restart it. Check the extension is enabled.                                                                                                                                                                                                                                                                                                |
| "Install in Claude Desktop" shows no dialog in Claude Desktop | Fretline says under the button what it found. Make sure Claude Desktop is installed, started and signed in, then click **Install** again. Still nothing: click **Show in folder** and install `fretline.mcpb` by hand from Claude Desktop's **Settings → Extensions → Advanced settings → Install Extension…** (step 4 above). Update Claude Desktop if that menu is missing. |
| Install Extension closes or does nothing in Claude Desktop    | That is on Claude Desktop's side; update it to the latest version. On a work (Team or Enterprise) account an admin policy may block custom extensions: use the [Claude Code](#claude-code-instead-of-claude-desktop) route or the manual config in Settings → Claude instead.                                                                                                 |
| Sound download fails                                          | Check your connection and try again; if it keeps failing, download the `.sf2` yourself and use **Add a SoundFont…**.                                                                                                                                                                                                                                                          |
| Songs sound the same after downloading                        | In **Settings → Audio**, check that GeneralUser GS is the one picked under **Sounds**, not the built-in sounds.                                                                                                                                                                                                                                                               |
