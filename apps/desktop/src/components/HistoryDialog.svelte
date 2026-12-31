<!--
  A song's versions, each with what it changed and a button that brings it back. A song of one's own has its last saved
  versions, a band's has the editing sessions of the people in it. What changed comes from comparing a version with the one
  before (library/changes.ts), for the rows that have been on the screen.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import type { Song } from '@fretline/song-core';
  import type { App } from '../app.svelte.ts';
  import { changeWords, songChanges } from '../library/changes.ts';
  import Avatar from '../ui/Avatar.svelte';
  import Button from '../ui/Button.svelte';
  import Window from '../ui/Window.svelte';

  let { app }: { app: App } = $props();

  interface Row {
    /** The same row as before, after a restore put others above it. */
    key: string;
    what: string;
    who: string;
    color?: string;
    when: string;
    note: string;
    current: boolean;
    /** The button's whole name. */
    restores: string;
    restore: () => Promise<boolean>;
  }

  let fmt: Intl.DateTimeFormat | undefined;
  function when(t: number): string {
    if (!Number.isFinite(t)) return '';
    const min = Math.round((Date.now() - t) / 60_000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min} min ago`;
    return (fmt ??= new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })).format(t);
  }

  const shared = $derived(app.current?.source === 'shared');
  const id = $derived(app.current?.id ?? '');
  /** What each version changed, by the row's key. A version never changes, so this is worked out once. */
  let words = $state<Record<string, string>>({});
  const asked = new Set<string>();
  // Two rows beside each other need the same version.
  let songs = new Map<string, Promise<Song | undefined>>();
  // The newest version can still be written to while the window is closed.
  $effect.pre(() => {
    if (!app.historyOpen) return;
    words = {};
    asked.clear();
    songs.clear();
  });
  function song(key: string, read: () => Promise<Song | undefined>): Promise<Song | undefined> {
    const known = songs.get(key);
    if (known) return known;
    if (songs.size > 24) songs = new Map([...songs].slice(-12));
    const reading = read();
    songs.set(key, reading);
    return reading;
  }

  // One after another: a long song takes a moment to read.
  let queue: Promise<void> = Promise.resolve();
  function find(key: string) {
    if (key in words || asked.has(key)) return;
    asked.add(key);
    queue = queue.then(async () => {
      if (!app.historyOpen) return void asked.delete(key);
      try {
        words[key] = await compare(key);
      } catch {
        // Too old for the server, or no connection now: who and when still stand.
        words[key] = '';
      }
      await new Promise((done) => setTimeout(done));
    });
  }
  async function compare(key: string): Promise<string> {
    let before: Song | undefined;
    let after: Song | undefined;
    if (shared) {
      const x = app.shared.sessions.find((s) => sessionKey(s) === key)!;
      const at = (seq: number) => song(`${id}@${seq}`, () => app.shared.songAt(seq));
      [before, after] = [await at(x.from - 1), await at(x.to)];
    } else {
      const i = app.revisions.findIndex((r) => versionKey(r.revision) === key);
      const [now, was] = [app.revisions[i]!, app.revisions[i + 1]];
      if (!was) return now.revision === 1 ? 'The first version' : 'The oldest version that is kept';
      const at = (r: typeof now) => song(`${id}#${r.revision}`, () => app.songAtRevision(r));
      [before, after] = [await at(was), await at(now)];
    }
    return before && after ? changeWords(songChanges(before, after)) : '';
  }
  const sessionKey = (x: { from: number; to: number }) => `${id}:${x.from}-${x.to}`;
  const versionKey = (revision: number) => `${id}:${revision}`;

  const rows = $derived.by((): Row[] => {
    if (!shared)
      return app.revisions.map((r) => ({
        key: versionKey(r.revision),
        what: words[versionKey(r.revision)] ?? '',
        who: r.updatedBy === 'claude' ? 'Claude' : r.updatedBy === 'user' ? 'You' : '',
        when: r.updatedAt ? when(Date.parse(r.updatedAt)) : '',
        note: `version ${r.revision}`,
        current: r.current,
        restores: `Restore version ${r.revision}`,
        restore: () => app.restoreRevision(r.revision),
      }));
    const list = app.shared.sessions.map((x, i): Row => ({
      key: sessionKey(x),
      what: words[sessionKey(x)] ?? '',
      who: x.name,
      color: x.color,
      when: when(x.end),
      // Someone else's edits lie between this one's: they can't be told apart.
      note: `${x.batches === 1 ? '1 edit' : `${x.batches} edits`}${x.to - x.from + 1 > x.batches ? ', while others edited too' : ''}`,
      current: i === 0,
      restores: `Restore to after ${x.name}’s session`,
      restore: () => app.shared.restore(x.to),
    }));
    if (list.length)
      list.push({
        key: `${id}:0`,
        what: 'As it was shared',
        who: '',
        when: '',
        note: '',
        current: false,
        restores: 'Restore to how it was shared',
        restore: () => app.shared.restore(0),
      });
    return list;
  });

  const online = $derived(!shared || app.shared.state === 'online');
  const blocked = $derived(shared ? app.shared.blocker : null);

  // What was there before the last restore, one press away. The message with Undo would be behind this window.
  let back = $state.raw<Row['restore'] | null>(null);
  let list = $state<HTMLElement>();
  let failed = $state('');
  let busy = $state(false);
  async function restore(to: Row['restore'], undo: boolean) {
    if (busy) return;
    const was = rows.find((r) => r.current);
    busy = true;
    failed = '';
    if (await to()) back = undo ? null : (was?.restore ?? null);
    else failed = app.toast ?? 'It couldn’t be restored. Try again.';
    busy = false;
    await tick();
    if (failed) return;
    // To Done, where the next Enter restores nothing. Left first: it may have been put there while this took long, only to wait.
    (document.activeElement as HTMLElement | null)?.blur();
    list?.closest('dialog')?.querySelector<HTMLElement>('footer [data-moves]')?.focus();
  }
  $effect(() => {
    void id;
    if (app.historyOpen) return;
    back = null;
    failed = '';
  });

  /** The row has come into view. */
  const seen = (key: string, what: string) => (el: HTMLElement) => {
    if (what) return;
    const eye = new IntersectionObserver((all) => all.some((x) => x.isIntersecting) && (eye.disconnect(), find(key)));
    eye.observe(el);
    return () => eye.disconnect();
  };
</script>

<Window title="History: {app.current?.title ?? ''}" open={app.historyOpen} width={560} onclose={() => (app.historyOpen = false)}>
  <p>
    {#if shared}
      Who changed what, one line for each time somebody edited. Restore brings the song back to how it was after that, for everyone.
    {:else}
      The last 20 versions. Restoring one makes it the newest version, so you can undo that too.
    {/if}
  </p>
  {#if blocked}
    <p class="blocked" role="status">{online ? blocked : 'There is no connection to the band. You can restore again when it is back.'}</p>
  {/if}
  {#if failed}<p class="err" role="alert">{failed}</p>{/if}
  {#if back}
    <div class="restored" role="status">
      <span>Restored. It is the newest version now.</span>
      <Button size="small" disabled={busy || !!blocked} onclick={() => void restore(back!, true)}>Undo</Button>
    </div>
  {/if}
  {#if rows.length}
    <ul bind:this={list}>
      {#each rows as r (r.key)}
        <li {@attach seen(r.key, r.what)}>
          {#if shared}
            <span class="face">{#if r.color}<Avatar name={r.who} color={r.color} said />{/if}</span>
          {/if}
          <span class="about">
            {#if r.what}<span class="what">{r.what}</span>
            {:else if words[r.key] === undefined}<span class="shape" aria-hidden="true"></span>{/if}
            {#if r.who || r.when || r.note}<span class="dim">{#if r.who}<span>{r.who}</span>{' · '}{/if}{[r.when, r.note].filter(Boolean).join(' · ')}</span>{/if}
          </span>
          {#if r.current}
            <span class="now">Current</span>
          {:else}
            <Button size="small" disabled={busy || !!blocked} aria-label={r.restores} onclick={() => void restore(r.restore, false)}>Restore</Button>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <p class="empty">{shared ? 'Nobody has edited it since it was shared. Every edit will be here.' : 'No versions yet. Each time you edit the song, the one before is kept here.'}</p>
  {/if}
  {#snippet buttons()}<Button data-moves kind="main" onclick={() => (app.historyOpen = false)}>Done</Button>{/snippet}
</Window>

<style>
  p {
    margin: 0;
    color: var(--dim);
    font-size: 13.5px;
  }
  .blocked,
  .empty {
    margin-top: 12px;
    color: var(--ink);
  }
  .err {
    margin-top: 12px;
    color: var(--danger);
  }
  .restored {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-top: 12px;
    padding: 7px 7px 7px 14px;
    border-radius: 12px;
    background: var(--key);
  }
  .restored > :global(button.part) {
    background: var(--key2);
  }
  ul {
    margin: 8px 0 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 54px;
    padding: 7px 0;
    border-bottom: 1px solid var(--line);
  }
  li:last-child {
    border-bottom: 0;
  }
  .face {
    flex: none;
    width: 28px;
  }
  .about {
    display: grid;
    flex: 1;
    gap: 1px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .what {
    font-weight: 600;
    line-height: 1.35;
  }
  .shape {
    width: 60%;
    height: 14px;
    margin: 2px 0 3px;
    border-radius: 6px;
    background: var(--key);
  }
  .dim,
  .now {
    color: var(--dim);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }
  .now {
    padding: 0 9px;
  }
</style>
