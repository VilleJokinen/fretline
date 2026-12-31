// The account server's HTTP API (docs/28 §9). It is the same server as shared songs.

export class AccountApiError extends Error {
  constructor(
    message: string,
    /** HTTP status; 0 when the server couldn't be reached. */
    readonly status: number,
    /** Seconds the server asked to wait before trying again (429). */
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

export interface AccountInfo {
  id: string;
  email: string;
  created: number;
  pro: boolean;
  bandsUntil: number | null;
}

export interface SessionInfo {
  id: string;
  label: string;
  created: number;
  lastUsed: number;
  current: boolean;
}

export interface AccountApi {
  key(): Promise<{ kid: string; publicKey: string }>;
  /** `limited`: the server's mail for new addresses is used up; only known ones were mailed. */
  start(email: string, purpose: 'signin' | 'delete', token?: string): Promise<{ limited?: boolean } | void>;
  verify(email: string, code: string, label: string): Promise<{ token: string; account: AccountInfo; cert: string }>;
  signOut(token: string, all: boolean): Promise<void>;
  me(token: string): Promise<{ account: AccountInfo; sessions: SessionInfo[] }>;
  cert(token: string): Promise<string>;
  exportData(token: string): Promise<unknown>;
  deleteAccount(token: string, code: string): Promise<void>;
}

/** Words for an error the server didn't explain (no JSON `error`): a proxy, an outage or the wrong address. */
export function statusMessage(status: number): string {
  if (status === 404 || status === 405)
    return 'This server doesn’t offer accounts. Check the sync server address in Settings → Advanced, or update the server.';
  if (status === 429) return 'Too many tries. Wait a few minutes and try again.';
  if (status >= 500) return `The server has a problem right now (${status}). Try again in a few minutes; Pro keeps working meanwhile.`;
  return `The server refused the request (${status}).`;
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export function httpAccountApi(base: string, fetcher: Fetcher = (url, init) => fetch(url, init), timeoutMs = 20_000): AccountApi {
  async function call<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
    let res: Response;
    try {
      res = await fetcher(`${base}${path}`, {
        method,
        headers: {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        // A hung server mustn't leave Send code or Restore purchase busy for good.
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new AccountApiError('Can’t reach the server. Check your connection.', 0);
    }
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new AccountApiError(json.error ?? statusMessage(res.status), res.status);
    return json as T;
  }
  return {
    key: () => call('GET', '/api/auth/key'),
    start: (email, purpose, token) => call('POST', '/api/auth/start', { email, purpose }, token),
    verify: (email, code, label) => call('POST', '/api/auth/verify', { email, code, device: { label } }),
    signOut: async (token, all) => {
      await call('POST', '/api/auth/signout', { all }, token);
    },
    me: (token) => call('GET', '/api/account', undefined, token),
    cert: async (token) => (await call<{ cert: string }>('POST', '/api/account/cert', {}, token)).cert,
    exportData: (token) => call('GET', '/api/account/export', undefined, token),
    deleteAccount: async (token, code) => {
      await call('DELETE', '/api/account', { code }, token);
    },
  };
}
