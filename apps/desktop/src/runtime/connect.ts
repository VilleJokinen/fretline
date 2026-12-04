/** Settings → Connect to Claude: config snippets for the bundled MCP server (docs/05#installing). */

export interface ConnectInfo {
  serverPath: string;
  serverExists: boolean;
  dataDir: string;
  /** Set when the app runs with FRETLINE_HOME; the server needs the same value. */
  fretlineHome: string | null;
}

/** The `mcpServers.fretline` entry for claude_desktop_config.json, as a pasteable fragment. */
export function claudeDesktopSnippet(info: ConnectInfo): string {
  const entry: Record<string, unknown> = { command: info.serverPath, args: [] };
  if (info.fretlineHome) entry.env = { FRETLINE_HOME: info.fretlineHome };
  return JSON.stringify({ mcpServers: { fretline: entry } }, null, 2);
}

const quote = (s: string) => `"${s.replace(/"/g, '\\"')}"`;

/** One line for a terminal. */
export function claudeCodeCommand(info: ConnectInfo): string {
  const env = info.fretlineHome ? ` -e FRETLINE_HOME=${quote(info.fretlineHome)}` : '';
  return `claude mcp add fretline${env} -- ${quote(info.serverPath)}`;
}
