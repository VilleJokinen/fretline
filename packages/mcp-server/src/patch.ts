// RFC 6902 JSON Patch, enough for small song edits. Applies to a deep copy; throws E_PATCH.

import { ToolError } from './errors.ts';

export interface PatchOp {
  op: 'add' | 'remove' | 'replace' | 'move' | 'copy' | 'test';
  path: string;
  value?: unknown;
  from?: string;
}

type Container = Record<string, unknown> | unknown[];

function parsePointer(p: string): string[] {
  if (p === '') return [];
  if (!p.startsWith('/')) throw new ToolError('E_PATCH', `"${p}" is not a JSON pointer; it must start with "/".`);
  return p
    .slice(1)
    .split('/')
    .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
}

function parentOf(doc: unknown, path: string): { parent: Container; key: string } {
  const parts = parsePointer(path);
  if (!parts.length) throw new ToolError('E_PATCH', 'Patching the whole document is not supported; use update_song.');
  let cur: unknown = doc;
  for (const k of parts.slice(0, -1)) {
    cur = child(cur, k, path);
  }
  if (typeof cur !== 'object' || cur === null) throw new ToolError('E_PATCH', `Parent of ${path} is not an object or array.`);
  return { parent: cur as Container, key: parts.at(-1)! };
}

function child(cur: unknown, k: string, path: string): unknown {
  if (Array.isArray(cur)) {
    const i = index(k, cur.length - 1, path);
    return cur[i];
  }
  if (typeof cur === 'object' && cur !== null && Object.hasOwn(cur, k)) return (cur as Record<string, unknown>)[k];
  throw new ToolError('E_PATCH', `${path}: "${k}" does not exist.`);
}

function index(k: string, max: number, path: string): number {
  if (!/^(0|[1-9]\d*)$/.test(k) || Number(k) > max)
    throw new ToolError('E_PATCH', `${path}: "${k}" is not a valid array index (0–${max}).`);
  return Number(k);
}

function get(doc: unknown, path: string): unknown {
  let cur = doc;
  for (const k of parsePointer(path)) cur = child(cur, k, path);
  return cur;
}

function add(doc: unknown, path: string, value: unknown) {
  const { parent, key } = parentOf(doc, path);
  if (Array.isArray(parent)) {
    if (key === '-') parent.push(value);
    else parent.splice(index(key, parent.length, path), 0, value);
  } else parent[key] = value;
}

function remove(doc: unknown, path: string): unknown {
  const { parent, key } = parentOf(doc, path);
  if (Array.isArray(parent)) return parent.splice(index(key, parent.length - 1, path), 1)[0];
  if (!Object.hasOwn(parent, key)) throw new ToolError('E_PATCH', `${path} does not exist.`);
  const v = parent[key];
  delete parent[key];
  return v;
}

/** RFC 6902 equality: same JSON value, object key order ignored. */
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => equal(x, b[i]));
  }
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.hasOwn(b, k) && equal((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

export function applyPatch<T>(doc: T, ops: PatchOp[]): T {
  const out = structuredClone(doc);
  ops.forEach((op, i) => {
    try {
      switch (op.op) {
        case 'add':
          add(out, op.path, structuredClone(op.value));
          break;
        case 'remove':
          remove(out, op.path);
          break;
        case 'replace':
          get(out, op.path);
          remove(out, op.path);
          add(out, op.path, structuredClone(op.value));
          break;
        case 'move': {
          if (op.from === undefined) throw new ToolError('E_PATCH', '"move" needs "from".');
          add(out, op.path, remove(out, op.from));
          break;
        }
        case 'copy':
          if (op.from === undefined) throw new ToolError('E_PATCH', '"copy" needs "from".');
          add(out, op.path, structuredClone(get(out, op.from)));
          break;
        case 'test': {
          const actual = get(out, op.path);
          if (!equal(actual, op.value)) {
            const shown = JSON.stringify(actual);
            throw new ToolError('E_PATCH', `test failed at ${op.path}: it is ${shown.length > 300 ? `${shown.slice(0, 300)}…` : shown}.`);
          }
          break;
        }
        default:
          throw new ToolError('E_PATCH', `Unknown op "${(op as { op: string }).op}".`);
      }
    } catch (e) {
      if (e instanceof ToolError) throw new ToolError('E_PATCH', `ops[${i}]: ${e.message}`, { op: i });
      throw e;
    }
  });
  return out;
}
