// SharedConnection (src/shared/client.ts) against a fake socket: what the client does when the
// server's batches skip a number (a gap) and it has to start over.

import { describe, expect, test } from 'bun:test';
import { shareKeys, type Song } from '@fretline/song-core';
import { SharedConnection, type SharedSong } from '../src/shared/client.ts';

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
  const conn = new SharedConnection(
    shared,
    { id: 'me', name: 'Me', color: '#f00' } as never,
    { song: () => {}, state: (s) => states.push(s), members: () => {}, presence: () => {}, notice: () => {} },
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
  return { conn, sockets, states, online };
}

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

describe('shared connection: a socket that died without a word', () => {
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
      await Bun.sleep(100);
      // Nothing closed it: the app noticed by itself.
      expect(sockets[0]!.sent).toContainEqual({ t: 'ping' });
      expect(conn.state).toBe('offline');
      await Bun.sleep(1100);
      expect(sockets).toHaveLength(2);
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
