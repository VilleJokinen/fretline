import { expect, test } from 'bun:test';
import { claudeCodeCommand, claudeDesktopSnippet } from '../src/runtime/connect.ts';

const exe = String.raw`C:\Program Files\Fretline\fretline-mcp.exe`;
const info = { serverPath: exe, serverExists: true, dataDir: 'D', fretlineHome: null };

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
});
