/** Settings → Claude: install state and config snippets for the MCP server (docs/05#installing). */

export interface ConnectInfo {
  /** Where the standalone server is, or will be once downloaded. */
  serverPath: string;
  /** Null when the standalone server is not installed. */
  installedVersion: string | null;
  /** The release the server and the Claude Desktop extension are downloaded from. */
  appVersion: string;
  releaseUrl: string;
  dataDir: string;
  /** Set when the app runs with FRETLINE_HOME; the server needs the same value. */
  fretlineHome: string | null;
}

/** Claude-related actions the desktop shell offers; absent in the browser build. */
export interface ClaudeBridge {
  connectInfo(): Promise<ConnectInfo>;
  /** Download and install the standalone server for this app version. */
  installServer(): Promise<ConnectInfo>;
  /** Download the Claude Desktop extension (.mcpb) and open it, which shows Claude Desktop's install dialog. */
  openClaudeExtension(): Promise<void>;
}

export type ServerState = 'missing' | 'outdated' | 'current';

export function serverState(info: ConnectInfo): ServerState {
  if (!info.installedVersion) return 'missing';
  return info.installedVersion === info.appVersion ? 'current' : 'outdated';
}

/** The `mcpServers.fretline` entry for claude_desktop_config.json, as a pasteable fragment. */
export function claudeDesktopSnippet(info: ConnectInfo): string {
  const entry: Record<string, unknown> = { command: info.serverPath, args: [] };
  if (info.fretlineHome) entry.env = { FRETLINE_HOME: info.fretlineHome };
  return JSON.stringify({ mcpServers: { fretline: entry } }, null, 2);
}

/** Windows paths can't contain `"`; a trailing separator would escape the closing quote, so drop it. */
const quote = (s: string) => `"${s.replace(/[\\/]+$/, '')}"`;

/** One line for a terminal. */
export function claudeCodeCommand(info: ConnectInfo): string {
  const env = info.fretlineHome ? ` -e FRETLINE_HOME=${quote(info.fretlineHome)}` : '';
  return `claude mcp add fretline${env} -- ${quote(info.serverPath)}`;
}
