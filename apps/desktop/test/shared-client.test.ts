// SharedConnection (src/shared/client.ts) against a fake socket: what the client does when the
// server's batches skip a number (a gap) and it has to start over.

import { describe, expect, test } from 'bun:test';
import { shareKeys, type Song } from '@fretline/song-core';
import { SharedConnection, Unsent, type SharedSong } from '../src/shared/client.ts';

class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readyState = FakeSocket.CONNECTING;
  sent: { t: string }[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {}
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  /** The browser starts the closing handshake; the socket closes once the server answers. */
  close() {
    if (this.readyState < FakeSocket.CLOSING) this.readyState = FakeSocket.CLOSING;
  }
  /** The server answered the close (or the connection dropped). */
  closed() {
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.();
  }
  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }
  receive(m: unknown) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}
// The client checks `readyState !== WebSocket.OPEN`.
(globalThis as { WebSocket?: unknown }).WebSocket ??= FakeSocket;

const song: Song = {
  format: 'fretline.song',
  version: 1,
  meta: { title: 'T' },
  tempo: 120,
  timeSignature: [4, 4],
  tracks: [{ id: 'gtr', name: 'Guitar', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] }],
  sections: [{ id: 'a', name: 'A', bars: [{ tracks: { gtr: { beats: [{ d: 1, rest: true }] } } }] }],
};
const shared: SharedSong = {
  id: 'shared-r-s',
  server: 'http://sync.test',
  room: 'r',
  song: 's',
  key: 'k',
  title: 'T',
  role: 'editor',
  addedAt: 0,
};
const me = { id: 'me', name: 'Me', color: '#f00', role: 'editor' as const };

function connect() {
  const sockets: FakeSocket[] = [];
  const states: string[] = [];
  const notices: string[] = [];
  const conn = new SharedConnection(
    shared,
    { id: 'me', name: 'Me', color: '#f00' } as never,
    { song: () => {}, state: (s) => states.push(s), members: () => {}, presence: () => {}, notice: (m) => notices.push(m) },
    (url) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s as unknown as WebSocket;
    },
  );
  /** Open the latest socket and bring the song in at `seq`. */
  const online = (seq: number) => {
    const ws = sockets.at(-1)!;
    ws.open();
    ws.receive({ t: 'welcome', you: me, members: [me], online: ['me'], songs: [{ id: 's', seq }], canEdit: true });
    ws.receive({ t: 'snapshot', song: 's', seq, keys: Object.fromEntries(shareKeys(song)) });
  };
  return { conn, sockets, states, notices, online };
}

describe('shared connection: leaving a song with edits still unsent', () => {
  const change = (conn: SharedConnection) => conn.edit({ ...conn.doc!.song, tempo: 90 });
  const ops = (s: FakeSocket) => s.sent.filter((m) => m.t === 'ops') as unknown as { batch: { id: string; ops: unknown[] } }[];
  /** A song edited while the server hasn't confirmed, then the connection lost. */
  const leftOffline = () => {
    const c = connect();
    c.online(1);
    change(c.conn);
    c.sockets[0]!.readyState = FakeSocket.CLOSED;
    c.sockets[0]!.onclose?.();
    const unsent = new Unsent();
    unsent.release(c.conn);
    return { ...c, unsent };
  };

  test('keeps the connection until the server has them', async () => {
    const { conn, sockets, online, unsent } = leftOffline();
    // Counted while on their way: an update waits for them.
    expect(unsent.count).toBe(1);
    await Bun.sleep(1100);
    expect(sockets).toHaveLength(2);
    online(1);
    await Bun.sleep(0);
    const [sent] = ops(sockets[1]!);
    expect(sent!.batch.ops).toHaveLength(1);
    expect(sockets[1]!.readyState).toBe(FakeSocket.OPEN);
    sockets[1]!.receive({ t: 'batch', song: 's', b: { ...sent!.batch, seq: 2, at: 0, author: { user: 'me' } } });
    expect(sockets[1]!.readyState).toBe(FakeSocket.CLOSING);
    expect(conn.unsent).toEqual([]);
    expect(unsent.count).toBe(0);
  });

  test('reopening the song takes them over', async () => {
    const { unsent } = leftOffline();
    const batches = unsent.take('shared-r-s');
    expect(batches).toHaveLength(1);
    const sockets: FakeSocket[] = [];
    const nothing = () => {};
    const conn = new SharedConnection(
      shared,
      { id: 'me', name: 'Me', color: '#f00' } as never,
      { song: nothing, state: nothing, members: nothing, presence: nothing, notice: nothing },
      (url) => (sockets.push(new FakeSocket(url)), sockets.at(-1) as unknown as WebSocket),
      batches,
    );
    // Still counted as unsent before the song is here (the offline banner).
    expect(conn.unsent).toHaveLength(1);
    sockets[0]!.open();
    sockets[0]!.receive({ t: 'welcome', you: me, members: [me], online: ['me'], songs: [{ id: 's', seq: 1 }], canEdit: true });
    sockets[0]!.receive({ t: 'snapshot', song: 's', seq: 1, keys: Object.fromEntries(shareKeys(song)) });
    expect(ops(sockets[0]!).map((m) => m.batch.id)).toEqual([batches[0]!.id]);
    expect(conn.doc?.song.tempo).toBe(90);
    conn.close();
  });

  test('says so when the server refuses one, or the song is gone', async () => {
    const refused = leftOffline();
    await Bun.sleep(1100);
    refused.online(1);
    await Bun.sleep(0);
    const [sent] = ops(refused.sockets[1]!);
    refused.sockets[1]!.receive({ t: 'reject', song: 's', id: sent!.batch.id, reason: 'Viewers cannot edit.' });
    expect(refused.notices).toEqual(['“T”: An edit didn’t go through: Viewers cannot edit.']);
    expect(refused.sockets[1]!.readyState).toBe(FakeSocket.CLOSING);

    const gone = leftOffline();
    await Bun.sleep(1100);
    gone.sockets[1]!.open();
    gone.sockets[1]!.receive({ t: 'error', code: 'gone', message: 'This song is no longer shared.' });
    expect(gone.notices).toEqual(['“T”: Your last edits couldn’t be sent. This song is no longer shared.']);
    expect(gone.unsent.count).toBe(0);
    // Nothing left to hand to a later connection.
    expect(gone.unsent.take('shared-r-s')).toEqual([]);
  });
});

describe('shared connection: a gap in the batches', () => {
  test('goes offline at once and reconnects, without waiting for the old socket to close', async () => {
    const { conn, sockets, states, online } = connect();
    online(1);
    expect(conn.state).toBe('online');
    expect(conn.editable).toBe(true);
    // Batch 3 arrives but 2 never did.
    sockets[0]!.receive({ t: 'batch', song: 's', b: { seq: 3, at: 0, id: 'x.1', author: { user: 'other' }, ops: [] } });
    // The old socket is closing; the server may take a long time to answer, so the client doesn't
    // wait for it: it is offline at once (edits aren't taken and left unsent meanwhile) and
    // connects again after the usual first retry delay (a second).
    expect(sockets[0]!.readyState).toBe(FakeSocket.CLOSING);
    expect(conn.state).toBe('offline');
    expect(conn.editable).toBe(false);
    await Bun.sleep(1100);
    expect(sockets).toHaveLength(2);
    expect(states.at(-1)).toBe('connecting');
    // The new socket asks for what came after the last batch it has.
    sockets[1]!.open();
    expect(sockets[1]!.sent[0]).toMatchObject({ t: 'hello', have: { s: 1 } });
    // When the old socket finally closes, nothing else happens.
    sockets[0]!.closed();
    expect(sockets).toHaveLength(2);
    expect(states.at(-1)).toBe('connecting');
    conn.close();
  });

  test('carries on normally on the new socket', async () => {
    const { conn, sockets, online } = connect();
    online(1);
    sockets[0]!.receive({ t: 'batch', song: 's', b: { seq: 3, at: 0, id: 'x.1', author: { user: 'other' }, ops: [] } });
    await Bun.sleep(1100);
    expect(sockets).toHaveLength(2);
    online(3);
    expect(conn.state).toBe('online');
    expect(conn.doc?.seq).toBe(3);
    conn.close();
  });

  test('a batch in order is just applied', () => {
    const { conn, sockets, online } = connect();
    online(1);
    sockets[0]!.receive({ t: 'batch', song: 's', b: { seq: 2, at: 0, id: 'x.1', author: { user: 'other' }, ops: [] } });
    expect(sockets).toHaveLength(1);
    expect(conn.state).toBe('online');
    expect(conn.doc?.seq).toBe(2);
    conn.close();
  });
});

describe('shared connection: the network goes and comes back', () => {
  test('offline at once, though the socket still looks open and its close hangs', () => {
    const { conn, sockets, online } = connect();
    online(1);
    expect(sockets[0]!.readyState).toBe(FakeSocket.OPEN);
    conn.networkLost();
    expect(conn.state).toBe('offline');
    expect(conn.editable).toBe(false);
    expect(conn.retryAt).not.toBeNull();
    // Back: connected at once, and the old socket's late close changes nothing.
    conn.reconnectNow();
    online(1);
    sockets[0]!.closed();
    expect(sockets).toHaveLength(2);
    expect(conn.state).toBe('online');
    conn.close();
  });

  test('a try that hangs since before the network was back is replaced', () => {
    const { conn, sockets, states, online } = connect();
    expect(conn.state).toBe('connecting');
    conn.reconnectNow();
    expect(sockets).toHaveLength(2);
    // The first one ending late doesn't put us offline.
    sockets[0]!.closed();
    expect(states).not.toContain('offline');
    online(1);
    expect(conn.state).toBe('online');
    // Online already: nothing to do.
    conn.reconnectNow();
    expect(sockets).toHaveLength(2);
    conn.close();
  });

  test('left alone once the song is closed', () => {
    const { conn, sockets, online } = connect();
    online(1);
    conn.close();
    conn.networkLost();
    conn.reconnectNow();
    expect(sockets).toHaveLength(1);
  });

  test('edits of a song that was left go as soon as the network is back', () => {
    const { conn, sockets, online } = connect();
    online(1);
    conn.edit({ ...conn.doc!.song, tempo: 90 });
    const unsent = new Unsent();
    unsent.release(conn);
    unsent.networkLost();
    expect(conn.state).toBe('offline');
    unsent.reconnectNow();
    expect(sockets).toHaveLength(2);
    expect(unsent.count).toBe(1);
    conn.close();
  });
});

describe('shared connection: a socket that died without a word', () => {
  /** Waits for it, up to a second. */
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 100 && !done(); i++) await Bun.sleep(10);
  };
  const beat = async (run: () => Promise<void>) => {
    const was = SharedConnection.heartbeat;
    SharedConnection.heartbeat = { everyMs: 40, maxMs: 200 };
    try {
      await run();
    } finally {
      SharedConnection.heartbeat = was;
    }
  };

  test('is replaced when a ping goes unanswered, so a stale song is not shown as online', () =>
    beat(async () => {
      const { conn, sockets, online } = connect();
      online(1);
      await until(() => conn.state === 'offline');
      // Nothing closed it: the app noticed by itself.
      expect(sockets[0]!.sent).toContainEqual({ t: 'ping' });
      expect(conn.state).toBe('offline');
      await Bun.sleep(1100);
      expect(sockets).toHaveLength(2);
      conn.close();
    }));

  test('is replaced when it began to close and never finished', () =>
    beat(async () => {
      const { conn, sockets, online } = connect();
      online(1);
      sockets[0]!.readyState = FakeSocket.CLOSING;
      await Bun.sleep(100);
      expect(conn.state).toBe('offline');
      conn.close();
    }));

  test('is kept while the server answers', () =>
    beat(async () => {
      const { conn, sockets, online } = connect();
      online(1);
      const answer = setInterval(() => sockets[0]!.receive({ t: 'pong' }), 10);
      await Bun.sleep(200);
      clearInterval(answer);
      expect(conn.state).toBe('online');
      expect(sockets).toHaveLength(1);
      conn.close();
    }));
});
