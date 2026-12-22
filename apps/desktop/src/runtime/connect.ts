import { PRODUCT_NAME } from '../product.ts';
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
  /** Claude apps that connected to a Fretline MCP server (runtime/mcp/, written by servers from 0.11.0 on). */
  clients?: McpClient[];
}

/** A Claude app and the Fretline MCP server version it last connected with. */
export interface McpClient {
  /** MCP client name: `claude-ai` is Claude Desktop, `claude-code` is Claude Code. */
  client: string;
  server: string;
  connectedAt: string;
}

/** Claude-related actions the desktop shell offers; absent in the browser build. */
export interface ClaudeBridge {
  connectInfo(): Promise<ConnectInfo>;
  /** Download and install the standalone server for this app version. */
  installServer(): Promise<ConnectInfo>;
  /** Download the Claude Desktop extension (.mcpb) and open it, which shows Claude Desktop's install dialog. */
  openClaudeExtension(): Promise<ExtensionResult>;
  /** Show the downloaded .mcpb in the file manager, for a manual install. */
  revealClaudeExtension(): Promise<void>;
}

/** `notFound` is best-effort: Fretline may miss an unusual install. */
export type ClaudeDesktopState = 'ready' | 'neverStarted' | 'notFound' | 'unknown';

export interface ExtensionResult {
  /** Where fretline.mcpb was saved. */
  path: string;
  /** The OS accepted the open request; Claude Desktop may still not show its dialog. */
  opened: boolean;
  claude: ClaudeDesktopState;
  /** Why it was not opened. */
  problem: string | null;
}

/** The manual route, which works whatever went wrong with opening the file. */
export const MANUAL_INSTALL =
  'In Claude Desktop open Settings → Extensions (newer versions: Settings → Desktop app → Extensions → Manage), click Advanced settings, then Install Extension…, and pick fretline.mcpb.';

/**
 * What to tell the user after "Install in Claude Desktop". `tone` picks the colour.
 * Detection is only a hint (it can miss an install), so it never overrides a successful open.
 */
export function extensionAdvice(r: ExtensionResult): { tone: 'ok' | 'warn'; text: string } {
  const hint =
    r.claude === 'notFound'
      ? ` ${PRODUCT_NAME} could not find Claude Desktop: if you have not installed it, get it from claude.ai/download, start it and sign in, then click Install again.`
      : r.claude === 'neverStarted'
        ? ' Claude Desktop looks like it has not been started yet: start it and sign in, then click Install again.'
        : '';
  if (!r.opened) return { tone: 'warn', text: `${r.problem ?? 'Could not open the extension.'}${hint} ${MANUAL_INSTALL}` };
  return {
    tone: 'ok',
    text: `Claude Desktop should now show an install dialog: confirm it.${hint || ' No dialog? Make sure Claude Desktop is open and signed in, then click Install again.'}`,
  };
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

/** Compare dotted versions (`0.10.0` > `0.9.0`); missing or non-numeric parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map(Number);
  const pb = b.split(/[.-]/).map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

export function clientLabel(client: string): string {
  if (client === 'claude-ai') return 'Claude Desktop';
  if (client === 'claude-code') return 'Claude Code';
  return client;
}

/**
 * Claude apps running a Fretline MCP server older than this app. The Claude Desktop extension
 * doesn't update with the app, so a new app feature (like editing shared songs) is missing there
 * until the user installs it again.
 */
export function outdatedClients(info: ConnectInfo): McpClient[] {
  return (info.clients ?? []).filter((c) => compareVersions(c.server, info.appVersion) < 0);
}

export function outdatedAdvice(c: McpClient, appVersion: string): string {
  const fix = c.client === 'claude-code' ? 'Update server' : 'Install in Claude Desktop';
  return `${clientLabel(c.client)} uses ${PRODUCT_NAME}’s Claude connection ${c.server}, older than this app (${appVersion}), so Claude misses newer features. Click ${fix} in Settings → Claude, then restart ${clientLabel(c.client)}.`;
}
