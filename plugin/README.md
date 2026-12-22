# Claude directory plugin

Everything the Claude directory listing needs, kept here until the main repository goes private. Then the built folder becomes a small **public** repository of its own: the directory installs plugins from public GitHub repositories, and it now lists local MCP servers only inside a plugin (desktop extension, `.mcpb`, listings are deprecated).

| File | What it is |
|---|---|
| [`template/`](template/) | The plugin as it will be published, with `{{PLACEHOLDERS}}` for the product name, URLs and licence |
| [`build.ts`](build.ts) | Fills the placeholders, bundles the MCP server, writes the tool and prompt tables from the live server, adds the licence, notices and icon, and runs the checks below |
| [`product.example.json`](product.example.json) | Placeholder values. Copy to `product.json` (git-ignored) and fill in the real ones |
| [`SUBMISSION.md`](SUBMISSION.md) | The directory's rules as they apply to us: what could block approval, what to fix first, the answers for the submission form, and reviewer test instructions |
| [`SCREENSHOTS.md`](SCREENSHOTS.md) | The screenshots and short clips to make for the listing and the website |
| [`INSTALL.md`](INSTALL.md) | Install and update steps for users, per Claude app |

The product name is a placeholder everywhere on purpose. It comes from `product-name.ts` at the repository root once the final name is set there ([docs/37](../docs/37-renaming.md)); until then, from `product.json`, which is not committed.

## Build

```bash
cp plugin/product.example.json plugin/product.json   # then edit it
bun run plugin:build                                  # → plugin/dist/<slug>/
```

The output is the whole public repository:

```
<slug>/
  .claude-plugin/plugin.json        manifest: name, version (the server's), listing URLs, licence, network: no hosts
  .claude-plugin/marketplace.json   lets users install it before (or without) the directory listing
  .mcp.json                         node ${CLAUDE_PLUGIN_ROOT}/server/index.mjs
  server/index.mjs                  the MCP server, one readable Node file (not minified)
  README.md                         description, requirements, install, examples, tools, privacy policy, troubleshooting
  LICENSE, THIRD_PARTY_NOTICES.txt, icon.png
```

`build.ts` exits 1 when something would block a submission (`--allow-blockers` to write it anyway). It checks:

- the plugin name (kebab-case, no `claude-` / `anthropic-` prefix, no reserved word), https URLs, no `{{PLACEHOLDER}}` left;
- every tool has a title and a `readOnlyHint`, and every write tool a `destructiveHint`;
- file sizes (over 5 MiB blocks; over 256 KiB, other than images, is held for a reviewer), file count, OS junk files, a README of 40+ words;
- that `node` starts the bundle and it lists its tools;
- `claude plugin validate --profile directory`, when Claude Code is installed.

`plugin/build.test.ts` builds it with the placeholders in `bun test`.

## Publishing

1. Fill in `product.json`, build, and fix what the build reports.
2. Create the public repository named in `PLUGIN_REPO` and push the contents of `plugin/dist/<slug>/` to it. Tag each release `v<version>`.
3. Submit it at claude.ai → Directory → Manage → Submit new → Plugin bundle (a paid plan is needed). Use the answers in [SUBMISSION.md](SUBMISSION.md).
4. On each app release, rebuild and push: the plugin's `version` is the server's, and a plugin stays pinned until its version changes.
