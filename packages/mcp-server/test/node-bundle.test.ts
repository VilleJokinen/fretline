// The .mcpb ships the server as plain JS that Claude Desktop runs with its own Node, so the bundle must not
// use Bun-only APIs. Build it for Node and drive it over stdio with the real `node`.

import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { fixture, tempRoot } from './helpers.ts';

const node = Bun.which('node');

test.skipIf(!node)(
  'node bundle answers over stdio like the Bun build',
  async () => {
    const { root, cleanup } = tempRoot();
    try {
      const build = await Bun.build({
        entrypoints: [join(import.meta.dir, '../src/index.ts')],
        target: 'node',
        outdir: join(root, 'out'),
        naming: 'index.mjs',
      });
      expect(build.success).toBe(true);

      const song = fixture('valid/claude-m0-riff.json');
      const msgs = [
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } },
        },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'validate_song', arguments: { song } } },
      ];
      const proc = Bun.spawn([node!, join(root, 'out/index.mjs')], {
        env: { ...process.env, FRETLINE_HOME: join(root, 'home') },
        stdin: 'pipe',
        stdout: 'pipe',
        stderr: 'pipe',
      });
      proc.stdin.write(msgs.map((m) => JSON.stringify(m)).join('\n') + '\n');
      await proc.stdin.flush();

      const replies = new Map<number, any>();
      const decoder = new TextDecoder();
      let buf = '';
      for await (const chunk of proc.stdout) {
        buf += decoder.decode(chunk);
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const msg = JSON.parse(buf.slice(0, nl));
          buf = buf.slice(nl + 1);
          if (msg.id) replies.set(msg.id, msg);
        }
        if (replies.size === 3) break;
      }
      proc.kill();

      expect(replies.get(1).result.serverInfo.name).toBe('fretline');
      expect(replies.get(2).result.tools.map((t: any) => t.name)).toContain('create_song');
      expect(replies.get(3).result.structuredContent.ok).toBe(true);
    } finally {
      cleanup();
    }
  },
  30_000,
);
