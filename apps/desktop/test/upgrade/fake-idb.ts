/**
 * Just enough of IndexedDB for the browser library: databases by name, one keyPath store each,
 * and requests that answer in order, after the call that made them returned.
 */
export function fakeIndexedDB() {
  const stores = new Map<string, Map<string, unknown>>();
  const clone = <T>(v: T): T => structuredClone(v);
  const open = (dbName: string) => {
    const db = {
      createObjectStore(store: string) {
        stores.set(`${dbName}/${store}`, new Map());
      },
      transaction(store: string) {
        const data = stores.get(`${dbName}/${store}`)!;
        const queued: (() => void)[] = [];
        const inTx = <T>(run: () => T) => {
          const req: { result?: T; onsuccess?: () => void } = {};
          queued.push(() => {
            req.result = run();
            req.onsuccess?.();
          });
          return req;
        };
        let aborted = false;
        const tx = {
          error: null,
          oncomplete: undefined as (() => void) | undefined,
          onabort: undefined as (() => void) | undefined,
          abort: () => void (aborted = true),
          objectStore: () => ({
            openCursor: () => {
              const req: { result?: unknown; onsuccess?: () => void } = {};
              const keys = [...data.keys()].sort();
              const step = () =>
                queued.push(() => {
                  const key = keys.shift();
                  req.result = key === undefined ? null : { value: clone(data.get(key)), continue: step };
                  req.onsuccess?.();
                });
              step();
              return req;
            },
            getAll: () => inTx(() => [...data.values()].map(clone)),
            get: (id: string) => inTx(() => (data.has(id) ? clone(data.get(id)) : undefined)),
            put: (v: { id: string }) => inTx(() => void data.set(v.id, clone(v))),
            delete: (id: string) => inTx(() => void data.delete(id)),
          }),
        };
        setTimeout(() => {
          const before = new Map(data);
          for (let r = queued.shift(); r && !aborted; r = queued.shift()) r();
          if (!aborted) return tx.oncomplete?.();
          data.clear();
          for (const [k, v] of before) data.set(k, v);
          tx.onabort?.();
        }, 0);
        return tx;
      },
      close() {},
    };
    const req = { result: db, onsuccess: undefined as (() => void) | undefined, onupgradeneeded: undefined as (() => void) | undefined };
    setTimeout(() => {
      if (![...stores.keys()].some((k) => k.startsWith(`${dbName}/`))) req.onupgradeneeded?.();
      req.onsuccess?.();
    }, 0);
    return req;
  };
  return { indexedDB: { open } as unknown as IDBFactory, stores };
}
