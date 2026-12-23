// The long band run (apps/sync/README.md, "A band under load").
//
//   bun apps/desktop/test/band/run.ts                 # 2, 5 and 10 members, 4 rough hours each
//   bun apps/desktop/test/band/run.ts --calm          # quiet one-hour rehearsals, for the numbers
//   bun apps/desktop/test/band/run.ts --wrangler      # against `wrangler dev` started here
//   options: --members 5  --minutes 60  --seed 1

import { playBand, type BandResult } from './band.ts';
import { RealClock, VirtualClock } from './clock.ts';
import { localServer } from './local.ts';
import { wranglerServer } from './wrangler.ts';

const arg = (name: string): number | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : Number(process.argv[i + 1]);
};
const flag = (name: string) => process.argv.includes(`--${name}`);
const real = flag('wrangler');
const calm = flag('calm');
const seed = arg('seed') ?? 1;
const sizes = arg('members') ? [arg('members')!] : [2, 5, 10];
// Against wrangler the clock is real: a few minutes, with everyone eight times as busy.
const minutes = arg('minutes') ?? (real ? 3 : calm ? 60 : 240);

const mb = (n: number) => `${(n / 1e6).toFixed(2)} MB`;
let failed = false;

for (const members of sizes) {
  const server = real ? await wranglerServer() : null;
  const clock = server ? new RealClock() : new VirtualClock(seed);
  const local = server ? null : localServer(() => clock.now());
  const idle = server?.memory();
  const started = performance.now();
  let r: BandResult;
  // What the hour of playing itself cost, without making the band and the checks afterwards.
  const marks: { batches: number; rowsRead: number; rowsWritten: number }[] = [];
  const mark = async () => {
    if (!server) return;
    const s = await server.inspect();
    marks.push({ batches: s.log.length, rowsRead: s.meter.rowsRead, rowsWritten: s.meter.rowsWritten });
  };
  try {
    r = await playBand(server ?? local!, clock, {
      members,
      minutes,
      seed,
      calm,
      mark,
      ...(real ? { pace: 0.5, sleepMinutes: 0.25, settle: 0.05 } : {}),
    });
    const wall = (performance.now() - started) / 1000;
    const t = r.traffic;
    const http = (server ?? local!).http;
    console.log(
      `\n${members} members, ${minutes} min, seed ${seed}${calm ? ', calm' : ''}${real ? ', wrangler dev' : ''} (${wall.toFixed(1)} s)`,
    );
    console.log(' did:', JSON.stringify(r.did));
    console.log(` batches ${r.batches}, ops ${r.ops}`);
    console.log(` app→server ${t.up} messages, ${mb(t.upBytes)}; server→app ${t.down} messages, ${mb(t.downBytes)}`);
    console.log(` connections ${t.connects}, HTTP calls ${http}, billed requests ${Math.ceil(http + t.connects + t.up / 20)}`);
    console.log(` stored rows ${JSON.stringify(r.stored.rows)}, database ${mb(r.stored.bytes)}`);
    if (server) {
      const [a, b] = marks;
      if (a && b && b.batches > a.batches) {
        const per = (n: number) => (n / (b.batches - a.batches)).toFixed(1);
        console.log(
          ` while playing: ${b.batches - a.batches} batches, ${per(b.rowsWritten - a.rowsWritten)} rows written and ${per(b.rowsRead - a.rowsRead)} rows read per batch`,
        );
      }
      const mem = server.memory();
      if (mem)
        console.log(` workerd memory (the whole local runtime) ${mb(idle?.now ?? 0)} before, ${mb(mem.now)} after, peak ${mb(mem.peak)}`);
    }
    console.log(` edits never sent ${JSON.stringify(r.lost)}, undo over a bandmate ${r.undoOverwrites}, stale but "online" ${r.stale}`);
    console.log(` problems: ${r.problems.length ? r.problems.join('; ') : 'none'}`);
    failed ||= r.problems.length > 0;
  } finally {
    clock.restore();
    server?.stop();
  }
}
process.exit(failed ? 1 : 0);
