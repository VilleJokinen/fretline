#!/usr/bin/env bun
// fretline-mcp: local stdio MCP server (docs/05). stdout is the protocol channel; logs go to logs/mcp.log.

import { resolveServerDataDir } from '@fretline/song-core/data-dir';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { sweepTmp } from './fs.ts';
import { Library } from './library.ts';
import { fileLogger } from './log.ts';
import { createServer, SERVER_VERSION } from './server.ts';

const root = resolveServerDataDir();
for (const dir of ['library', 'stats', 'runtime/commands', 'trash', 'logs']) await mkdir(join(root, dir), { recursive: true });
const log = fileLogger(root);
const lib = new Library(root);
log.info(`fretline-mcp ${SERVER_VERSION} starting, data dir ${root}`);
await sweepTmp(join(root, 'library'), 2).catch((e) => log.error('tmp sweep failed', e));
await sweepTmp(join(root, 'runtime'), 1).catch((e) => log.error('tmp sweep failed', e));
await lib.purgeTrash().catch((e) => log.error('trash purge failed', e));

process.on('uncaughtException', (e) => log.error('uncaught exception', e));
process.on('unhandledRejection', (e) => log.error('unhandled rejection', e));

serveStdio(() => createServer({ root, lib, log, now: () => new Date() }), { onerror: (e) => log.error('transport error', e) });
