import { expect, test } from 'bun:test';
import { claudeCodeCommand, claudeDesktopSnippet, serverState, type ConnectInfo } from '../src/runtime/connect.ts';

const exe = String.raw`C:\Users\me\AppData\Local\fi.villejokinen.fretline\mcp\fretline-mcp.exe`;
const info: ConnectInfo = {
  serverPath: exe,
  installedVersion: '0.2.0',
  appVersion: '0.2.0',
  releaseUrl: 'https://github.com/VilleJokinen/fretline/releases/tag/v0.2.0',
  dataDir: 'D',
  fretlineHome: null,
};

test('Claude Desktop snippet', () => {
  expect(JSON.parse(claudeDesktopSnippet(info))).toEqual({ mcpServers: { fretline: { command: exe, args: [] } } });
  const withHome = JSON.parse(claudeDesktopSnippet({ ...info, fretlineHome: String.raw`X:\lib` }));
  expect(withHome.mcpServers.fretline.env).toEqual({ FRETLINE_HOME: String.raw`X:\lib` });
});

test('Claude Code command', () => {
  expect(claudeCodeCommand(info)).toBe(`claude mcp add fretline -- "${exe}"`);
  expect(claudeCodeCommand({ ...info, fretlineHome: String.raw`X:\my lib` })).toBe(
    String.raw`claude mcp add fretline -e FRETLINE_HOME="X:\my lib" -- ` + `"${exe}"`,
  );
  // A trailing backslash would escape the closing quote in Windows argument parsing.
  expect(claudeCodeCommand({ ...info, fretlineHome: String.raw`X:\lib\\` })).toContain(String.raw`FRETLINE_HOME="X:\lib" --`);
});

test('server state', () => {
  expect(serverState(info)).toBe('current');
  expect(serverState({ ...info, installedVersion: '0.1.0' })).toBe('outdated');
  expect(serverState({ ...info, installedVersion: null })).toBe('missing');
});
