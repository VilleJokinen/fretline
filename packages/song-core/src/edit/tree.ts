// Immutable path updates for Song JSON. Only the containers along the path are copied,
// so an edit on a 300-bar song copies a handful of objects and undo can keep whole snapshots.

type Container = Record<string, unknown> | unknown[];

/** "/sections/0/bars/2" → ["sections", "0", "bars", "2"]. Pointers here never hold "~" or "/" in keys. */
export const pathKeys = (ptr: string): string[] => (ptr === '' ? [] : ptr.slice(1).split('/'));

export function getIn(doc: unknown, ptr: string): unknown {
  let cur = doc;
  for (const k of pathKeys(ptr)) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

const shallow = (c: Container): Container => (Array.isArray(c) ? [...c] : { ...c });

/** Return a copy of `doc` where the value at `ptr` is `fn(old)`. Missing objects on the way are created. */
export function updateIn<T>(doc: T, ptr: string, fn: (old: unknown) => unknown): T {
  const keys = pathKeys(ptr);
  const rec = (node: unknown, i: number): unknown => {
    if (i === keys.length) return fn(node);
    const k = keys[i]!;
    const base: Container = node !== null && typeof node === 'object' ? shallow(node as Container) : {};
    (base as Record<string, unknown>)[k] = rec((node as Record<string, unknown> | undefined)?.[k], i + 1);
    return base;
  };
  return rec(doc, 0) as T;
}

export const setIn = <T>(doc: T, ptr: string, value: unknown): T => updateIn(doc, ptr, () => value);
