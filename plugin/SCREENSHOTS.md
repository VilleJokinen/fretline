# Screenshots and clips

The plugin submission form asks for no media, and the directory pages state no screenshot rules for plugin bundles. The connector rules (PNG, at least 1000 px wide, 3–5 images, no video or GIF, prompts given separately) are the best guide if the portal asks, and the same shots serve the website and the plugin README. Use original demo songs only, never a copyrighted tab.

Take them at 2× (2560 × 1600 or larger), crop to the window, and show Claude and the app side by side where it helps. Put the prompt in the caption, not baked into the image.

| # | Shot | Prompt / caption | Shows |
|---|---|---|---|
| 1 | Claude Code on the left, the app on the right with a new song open in Play mode, tab and notation visible | "Write me a mid-tempo groove metal riff in Drop C with bass and drums, about 16 bars." | Writing straight into the library, opened in the app |
| 2 | Claude's critique and revision summary next to the revised song | "Critique it and fix the three things that would help it most." | `critique_song` → `patch_song` |
| 3 | Practice stats panel with a red hotspot, and the generated exercise open with its A/B/C sections and speed trainer | "Make me an exercise from my weakest bars." | `from_practice_stats` prompt, stats → exercise |
| 4 | The open song with a new bass track in the mixer, the chorus looped at 80 %, metronome on | "Add a walking bass line, then loop the chorus at 80 %." | `add_part`, `control_playback`, `set_mixer` |
| 5 | A shared song in a band room: the draft strip with Claude's changed bars outlined, and a note on a bar for a bandmate | "Arrange a beginner keys part for Sam and leave them a note." | `arrange_for_bandmate`, drafts and notes |
| 6 | (optional) Claude Code's `/mcp` list or the plugin page showing the tools | — | That it is a local server with no network access |

Short clips for the website (not the directory): 1 → 4 as one 30-second screen recording, and 5 with two app windows.
