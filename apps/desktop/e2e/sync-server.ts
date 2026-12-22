// Starts the local sync server for the co-op e2e tests (see sync.ts). Run by playwright.config.ts.
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, rmSync } from 'node:fs';
import { SYNC_APP, SYNC_DIR, SYNC_LOG, SYNC_PORT, SYNC_STATE, WRANGLER } from './sync.ts';

const origin = `http://localhost:${process.env.E2E_PORT ?? 4179}`;
rmSync(SYNC_DIR, { recursive: true, force: true });
mkdirSync(SYNC_STATE, { recursive: true });
const log = createWriteStream(SYNC_LOG);

const child = spawn(
  'bunx',
  [
    ...WRANGLER,
    'dev',
    '--ip',
    '127.0.0.1',
    '--port',
    String(SYNC_PORT),
    '--persist-to',
    SYNC_STATE,
    '--var',
    'JURISDICTION:none',
    '--var',
    'DEV:1',
    '--var',
    'MAIL_TRANSPORT:dev',
    '--var',
    `ALLOWED_ORIGINS:${origin}`,
    '--show-interactive-dev-session=false',
  ],
  { cwd: SYNC_APP, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] },
);
for (const s of [child.stdout, child.stderr]) {
  s.on('data', (d: Buffer) => {
    log.write(d);
    process.stdout.write(d);
  });
}
child.on('exit', (code) => process.exit(code ?? 1));
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => child.kill(sig));
