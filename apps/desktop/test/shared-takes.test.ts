// Shared songs' takes (docs/22#takes): the server's list merged with this device's take choice.
import { describe, expect, test } from 'bun:test';
import { mergeRemoteTakes, type RemoteTake, type Take, type TakesFile } from '../src/recording/takes.ts';

const local = (t: Partial<Take> & { id: string }): Take => ({
  name: t.id,
  file: `${t.id}.wav`,
  createdAt: '',
  startMs: 0,
  offsetMs: 0,
  durationMs: 1000,
  ...t,
});
const remote = (t: Partial<RemoteTake> & { id: string }): RemoteTake => ({
  track: 'gtr',
  by: 'ville00000000000',
  name: t.id,
  startMs: 0,
  offsetMs: 0,
  durationMs: 1000,
  bytes: 100,
  at: 0,
  ...t,
});

describe('mergeRemoteTakes', () => {
  test('bandmates’ takes appear, our unshared ones stay and upload, deleted shared ones go', () => {
    const file: TakesFile = {
      version: 1,
      tracks: {
        gtr: { active: 'gone', takes: [local({ id: 'mine' }), local({ id: 'gone', shared: true })] },
      },
    };
    const { file: out, upload } = mergeRemoteTakes(file, [remote({ id: 'theirs', track: 'bass', name: 'Bass 1' })]);
    expect(upload.map((t) => t.id)).toEqual(['mine']);
    expect(out.tracks.gtr!.takes.map((t) => t.id)).toEqual(['mine']);
    expect(out.tracks.gtr!.active).toBeNull(); // the active take was deleted
    expect(out.tracks.bass!.takes[0]).toMatchObject({
      id: 'theirs',
      name: 'Bass 1',
      shared: true,
      by: 'ville00000000000',
      file: 'theirs.wav',
    });
  });

  test('the server’s name and offset win; the choice of take stays ours', () => {
    const file: TakesFile = {
      version: 1,
      tracks: { gtr: { active: 't1', takes: [local({ id: 't1', shared: true, name: 'old', device: 'mic' })] } },
    };
    const { file: out, upload } = mergeRemoteTakes(file, [remote({ id: 't1', name: 'Solo', offsetMs: -12 }), remote({ id: 't2' })]);
    expect(upload).toEqual([]);
    expect(out.tracks.gtr!.active).toBe('t1');
    expect(out.tracks.gtr!.takes[0]).toMatchObject({ name: 'Solo', offsetMs: -12, device: 'mic' });
    expect(out.tracks.gtr!.takes).toHaveLength(2);
  });
});
