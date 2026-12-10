import { expect, mock, test } from 'bun:test';

// Files double-clicked in the OS reach the UI through TauriRuntime.onOpenFiles (docs/09#song-bundles).
const queue: string[][] = [['C:\\Users\\me\\Song A.fretline'], ['/home/me/b.fretline', '/gone.fretline']];
let fire: () => void = () => {};
mock.module('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  invoke: async (cmd: string, args?: { path: string; start?: number; end?: number }) => {
    if (cmd === 'open_files_take') return queue.shift() ?? [];
    const bytes = () => new TextEncoder().encode(`PK ${args!.path}`);
    if (cmd === 'open_file_size') {
      if (args!.path === '/gone.fretline') throw new Error('not found');
      return bytes().length;
    }
    if (cmd === 'open_file_read') return bytes().slice(args!.start, args!.end).buffer;
    throw new Error(`unexpected ${cmd}`);
  },
}));
mock.module('@tauri-apps/api/event', () => ({
  listen: async (_: string, fn: () => void) => {
    fire = fn;
    return () => {};
  },
}));

test('takes files opened at launch and later, by name, skipping unreadable ones', async () => {
  const { TauriRuntime } = await import('../src/platform/tauri.ts');
  const got: { name: string; text: string }[][] = [];
  new TauriRuntime().onOpenFiles(
    (files) =>
      void Promise.all(files.map(async (f) => ({ name: f.name, text: new TextDecoder().decode(await f.read(0, f.size)) }))).then((x) =>
        got.push(x),
      ),
  );
  await new Promise((r) => setTimeout(r, 20));
  fire();
  await new Promise((r) => setTimeout(r, 20));
  expect(got).toEqual([
    [{ name: 'Song A.fretline', text: 'PK C:\\Users\\me\\Song A.fretline' }],
    [{ name: 'b.fretline', text: 'PK /home/me/b.fretline' }],
  ]);
});
