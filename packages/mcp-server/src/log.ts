// logs/mcp.log, rotated 5 × 1 MB (docs/05#security). Never stdout: on stdio that is the protocol.

import { appendFileSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MAX_BYTES = 1_048_576;
const KEEP = 5;

export interface Logger {
  info(msg: string, data?: unknown): void;
  error(msg: string, data?: unknown): void;
}

export function fileLogger(root: string): Logger {
  const dir = join(root, 'logs');
  const file = join(dir, 'mcp.log');
  const write = (level: string, msg: string, data?: unknown) => {
    try {
      mkdirSync(dir, { recursive: true });
      if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > MAX_BYTES) rotate(file);
      const extra = data === undefined ? '' : ` ${data instanceof Error ? (data.stack ?? data.message) : JSON.stringify(data)}`;
      appendFileSync(file, `${new Date().toISOString()} ${level} ${msg}${extra}\n`);
    } catch {
      // Logging must never break a tool call.
    }
  };
  return { info: (m, d) => write('INFO', m, d), error: (m, d) => write('ERROR', m, d) };
}

function rotate(file: string) {
  rmSync(`${file}.${KEEP - 1}`, { force: true });
  for (let i = KEEP - 2; i >= 1; i--) {
    try {
      renameSync(`${file}.${i}`, `${file}.${i + 1}`);
    } catch {
      // Missing generation.
    }
  }
  renameSync(file, `${file}.1`);
}

export const nullLogger: Logger = { info() {}, error() {} };
