# Installing the Claude connection

Which way to install depends on the Claude app. The app's Settings → Claude shows the same choices.

| Claude app | Install | Updates |
|---|---|---|
| **Claude Code** (terminal, IDE, desktop app's Code tab) | The directory plugin: from the directory, or `claude plugin marketplace add {{PLUGIN_REPO}}` then `claude plugin install {{PRODUCT_SLUG}}@{{PRODUCT_SLUG}}`. Needs Node.js 20+ on `PATH` | `claude plugin update {{PRODUCT_SLUG}}@{{PRODUCT_SLUG}}` |
| **Cowork** on your computer | The directory plugin, as above | As above |
| **Claude Desktop chat** | Settings → Claude → **Install in Claude Desktop** (the `.mcpb` extension). Plugins' local servers don't run in chat | Install it again from Settings after an app update. `get_app_status` says when it is outdated |
| **Claude Code without Node** | Settings → Claude → **Download server**, then the `claude mcp add` command Settings shows (docs/05) | The app replaces the server when it updates |
| **claude.ai on the web, mobile** | Not available: the connection is a local server and needs the app on the same computer | — |

Use only one of the plugin, the `.mcpb` and the downloaded server in the same Claude app, or Claude sees every tool twice.

After installing, restart the Claude app and ask "Is {{PRODUCT_NAME}} running?".

If the library is somewhere other than the default folder (`FRETLINE_HOME`), only the downloaded server and the plugin pick that up. The Claude Desktop extension always uses the default folder.
