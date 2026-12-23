// The real Worker and Durable Object with a meter around the room's SQLite, for the band run
// against `wrangler dev` (apps/desktop/test/band). Never deployed: it lets anyone read a room.

import app, { RoomObject as Base, type Env } from '../src/worker.ts';
import { inspectSql, type Meter, type Stored } from '../../desktop/test/band/stored.ts';

const meters = new Map<string, Meter>();

export class RoomObject extends Base {
  private readonly db: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    const id = ctx.id.toString();
    const meter = meters.get(id) ?? { statements: 0, rowsRead: 0, rowsWritten: 0 };
    meters.set(id, meter);
    const sql = ctx.storage.sql;
    const exec = sql.exec.bind(sql);
    Object.defineProperty(sql, 'exec', {
      configurable: true,
      value: (query: string, ...bindings: unknown[]) => {
        const cursor = exec(query, ...bindings);
        const toArray = cursor.toArray.bind(cursor);
        cursor.toArray = () => {
          const rows = toArray();
          meter.statements++;
          meter.rowsRead += cursor.rowsRead;
          meter.rowsWritten += cursor.rowsWritten;
          return rows;
        };
        return cursor;
      },
    });
    super(ctx, env);
    this.db = sql;
  }

  async inspect(): Promise<Stored & { meter: Meter }> {
    const id = this.ctx.id.toString();
    const meter = { ...meters.get(id)! };
    const stored = inspectSql({ exec: (q, ...b) => [...this.db.exec(q, ...b)] as never, tx: (fn) => fn() }, () => this.db.databaseSize);
    return { ...stored, meter };
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const m = /^\/__band\/([0-9a-f]{64})$/.exec(new URL(req.url).pathname);
    if (m) {
      const room = env.ROOMS.get(env.ROOMS.idFromString(m[1]!)) as unknown as RoomObject;
      return Response.json(await room.inspect());
    }
    return app.fetch(req, env);
  },
};
