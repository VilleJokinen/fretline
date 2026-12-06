Shared contract for the runtime files in docs/09: `open-command.json` and `audio-command.json` are what the MCP server writes to
`runtime/commands/`, `heartbeat.json` is what the app writes to `runtime/app.json`. Both sides test
against these files (`packages/mcp-server/test/contract.test.ts`, `apps/desktop/test/runtime.test.ts`,
and `runtime.rs`), so a format change on one side fails the other side's tests.
