// A member's network between the app's SharedConnection and a server: latency, order kept per
// direction (it is one TCP stream), drops, and sockets that die without telling the app.

import type { Clock } from './clock.ts';

/** The server's end of one socket, as `open` gives it. */
export interface Wire {
  send(data: string): void;
  close(): void;
}

export interface Server {
  /** Where it listens; a server in this process has none. */
  url?: string;
  /** Calls to /api/rooms…, as `fetch`. */
  fetch: typeof fetch;
  /** A new socket to a room. */
  open(url: string, on: { open(): void; message(data: string): unknown; close(): void }): Wire;
}

export interface Traffic {
  /** Messages and bytes the app sent, and those it was sent. */
  up: number;
  upBytes: number;
  down: number;
  downBytes: number;
  connects: number;
}

/**
 * How long a browser takes to give up on a dead socket that has unacknowledged data (TCP
 * retransmission; about 15 minutes on Linux's defaults). An assumption of the model: with nothing
 * to send, the browser never notices at all.
 */
export const TCP_GIVE_UP_MS = 15 * 60_000;

export class Network {
  /** One-way delay; each message gets up to half as much again. */
  latency = 40;
  /** No network at all: new sockets fail. */
  down = false;
  private socket: Socket | null = null;

  constructor(
    readonly clock: Clock,
    private readonly server: Server,
    private readonly random: () => number,
    readonly traffic: Traffic,
  ) {}

  delay(): number {
    return this.latency * (1 + this.random() / 2);
  }

  /** What `new WebSocket(url)` gives the app. */
  connect = (url: string): WebSocket => {
    const s = new Socket(this, this.server, url);
    this.socket = s;
    return s as unknown as WebSocket;
  };

  /** The connection breaks and both ends hear about it. */
  drop(): void {
    this.socket?.break();
  }

  /**
   * The server's end goes away and the app isn't told (a laptop asleep for an hour, a router that
   * forgot the connection).
   */
  vanish(): void {
    this.socket?.vanish();
  }
}

class Socket {
  readyState: number = WebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  private wire: Wire | null = null;
  private dead = false;
  private gaveUp = false;
  private upAt = 0;
  private downAt = 0;

  constructor(
    private readonly net: Network,
    server: Server,
    url: string,
  ) {
    net.clock.after(net.delay(), () => {
      if (this.readyState !== WebSocket.CONNECTING) return;
      if (net.down) return this.closed();
      net.traffic.connects++;
      this.wire = server.open(url, {
        open: () => this.toClient(() => ((this.readyState = WebSocket.OPEN), this.onopen?.())),
        message: (data) =>
          this.toClient(() => {
            net.traffic.down++;
            net.traffic.downBytes += data.length;
            return this.onmessage?.({ data });
          }),
        close: () => this.toClient(() => this.closed()),
      });
    });
  }

  /** Deliver in order after the delay. */
  private toClient(fn: () => unknown): void {
    this.downAt = Math.max(this.downAt, this.net.clock.now() + this.net.delay());
    this.net.clock.after(this.downAt - this.net.clock.now(), () => (this.dead ? undefined : fn()));
  }

  send(data: string): void {
    this.net.traffic.up++;
    this.net.traffic.upBytes += data.length;
    if (this.dead) {
      if (!this.gaveUp) {
        this.gaveUp = true;
        this.net.clock.after(TCP_GIVE_UP_MS, () => this.closed());
      }
      return;
    }
    this.upAt = Math.max(this.upAt, this.net.clock.now() + this.net.delay());
    this.net.clock.after(this.upAt - this.net.clock.now(), () => (this.dead ? undefined : this.wire?.send(data)));
  }

  close(): void {
    if (this.readyState === WebSocket.CLOSED) return;
    this.readyState = WebSocket.CLOSING;
    const wire = this.wire;
    // As a browser does: what was sent goes out before the close.
    this.upAt = Math.max(this.upAt, this.net.clock.now() + this.net.delay());
    this.net.clock.after(this.upAt - this.net.clock.now(), () => {
      wire?.close();
      this.closed();
    });
  }

  break(): void {
    if (this.readyState === WebSocket.CLOSED) return;
    this.dead = true;
    this.wire?.close();
    this.net.clock.after(this.net.delay(), () => this.closed());
  }

  vanish(): void {
    if (this.readyState !== WebSocket.OPEN) return this.break();
    this.dead = true;
    this.wire?.close();
  }

  private closed(): void {
    if (this.readyState === WebSocket.CLOSED) return;
    this.readyState = WebSocket.CLOSED;
    this.onclose?.();
  }
}
