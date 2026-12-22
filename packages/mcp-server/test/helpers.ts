import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Library } from '../src/library.ts';
import { nullLogger } from '../src/log.ts';
import { createServer } from '../src/server.ts';

export const FIXTURES = join(import.meta.dir, '../../fixtures');

export function fixture(name: string): any {
  // Invalid fixtures carry their expected codes in `$expect`; strip it so only the real fault remains.
  const song = JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'));
  delete song.$expect;
  return song;
}

export function tempRoot(): { root: string; cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), 'fretline-mcp-'));
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

export async function connect(root: string, now: () => Date = () => new Date(), options: { sharedEditWaitMs?: number } = {}) {
  const lib = new Library(root, { now, ...options });
  const server = createServer({ root, lib, log: nullLogger, now });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(a);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as any;
    return { isError: !!r.isError, data: r.structuredContent as any, text: r.content?.[0]?.text as string };
  };
  return { client, call, lib, close: () => client.close() };
}
