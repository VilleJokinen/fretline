// The band against a real server on this machine: `wrangler dev` (workerd, Durable Object
// SQLite) started here, on 127.0.0.1 only, with its state in a temporary folder.

import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from './net.ts';
import type { Meter, Stored } from './stored.ts';

export interface WranglerServer extends Server {
  url: string;
  inspect(): Promise<Stored & { meter: Meter }>;
  /** Resident memory of the workerd process now and at its highest, in bytes (Linux; else null). */
  memory(): { now: number; peak: number } | null;
  http: number;
  stop(): void;
}

/** The workerd processes under `parent` (Linux /proc). */
function workerd(parent: number): number[] {
  try {
    const procs = readdirSync('/proc')
      .filter((d) => /^\d+$/.test(d))
      .flatMap((d) => {
        try {
          const stat = readFileSync(`/proc/${d}/stat`, 'utf8');
          const name = stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')'));
          return [{ pid: Number(d), ppid: Number(stat.slice(stat.lastIndexOf(')') + 4).split(' ')[0]), name }];
        } catch {
          return [];
        }
      });
    const under = new Set([parent]);
    for (let i = 0; i < 5; i++) for (const p of procs) if (under.has(p.ppid)) under.add(p.pid);
    return procs.filter((p) => under.has(p.pid) && p.name.startsWith('workerd')).map((p) => p.pid);
  } catch {
    return [];
  }
}

export async function wranglerServer(port = 8799): Promise<WranglerServer> {
  const state = mkdtempSync(join(tmpdir(), 'band-wrangler-'));
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(
    'bunx',
    [
      ...['wrangler@4.173.1', 'dev', '-c', 'test/band-wrangler.jsonc', '--ip', '127.0.0.1', '--port', String(port)],
      ...['--persist-to', state, '--show-interactive-dev-session=false'],
    ],
    {
      cwd: join(import.meta.dirname, '../../../sync'),
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    },
  );
  let log = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d: Buffer) => (log = (log + d).slice(-20_000)));
  const stop = () => {
    // Its own process group: wrangler and the workerd it started.
    try {
      process.kill(-child.pid!, 'SIGTERM');
    } catch {
      /* gone already */
    }
    rmSync(state, { recursive: true, force: true });
  };
  const realFetch = globalThis.fetch;
  for (let i = 0; ; i++) {
    try {
      if ((await realFetch(`${url}/api/health`)).status < 600) break;
    } catch {
      if (i > 120 || child.exitCode !== null) {
        stop();
        throw new Error(`wrangler dev didn't start:\n${log}`);
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  let room = '';
  const server: WranglerServer = {
    url,
    http: 0,
    fetch: (async (input: string, init?: RequestInit) => {
      server.http++;
      const res = await realFetch(input, init);
      if (input.endsWith('/api/rooms')) room = ((await res.clone().json()) as { room: string }).room;
      return res;
    }) as typeof fetch,
    open(to, on) {
      const ws = new WebSocket(to);
      const early: string[] = [];
      ws.onopen = () => {
        for (const d of early.splice(0)) ws.send(d);
        on.open();
      };
      ws.onmessage = (e) => on.message(String(e.data));
      ws.onclose = () => on.close();
      return {
        send: (data) => (ws.readyState === WebSocket.CONNECTING ? early.push(data) : ws.send(data)),
        close: () => ws.close(),
      };
    },
    inspect: async () => (await (await realFetch(`${url}/__band/${room}`)).json()) as Stored & { meter: Meter },
    memory() {
      let now = 0;
      let peak = 0;
      for (const pid of workerd(child.pid!)) {
        const status = readFileSync(`/proc/${pid}/status`, 'utf8');
        now += Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? 0) * 1024;
        peak += Number(/VmHWM:\s+(\d+)/.exec(status)?.[1] ?? 0) * 1024;
      }
      return now ? { now, peak } : null;
    },
    stop,
  };
  return server;
}
