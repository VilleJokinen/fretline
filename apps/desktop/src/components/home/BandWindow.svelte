<!-- What the band's page asks for: a song to add, a name for the band on this device, or whether to leave it and what that costs. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import { searchLibrary, type SongEntry } from '../../library/library.ts';
  import type { Band } from '../../shared/shared.svelte.ts';
  import Button from '../../ui/Button.svelte';
  import Field from '../../ui/Field.svelte';
  import Window from '../../ui/Window.svelte';

  let { app, band, asked, onclose: close }: { app: App; band: Band; asked: 'add' | 'rename' | 'leave' | null; onclose: () => void } = $props();

  const sh = $derived(app.shared);
  const songs = $derived(band.base ? sh.list.filter((x) => x.room === band.room).length : 0);
  const count = $derived(songs === 1 ? '1 song' : `${songs} songs`);

  // A song to add: one of the user's own that Fretline can edit.
  const SHOWN = 50;
  let query = $state('');
  let picked = $state<string | null>(null);
  const own = $derived(asked === 'add' ? app.listed.filter((e) => e.source === 'imported') : []);
  const can = $derived(own.filter((e) => e.format === 'json'));
  const found = $derived(searchLibrary(can, query));
  const song = $derived<SongEntry | undefined>(found.find((e) => e.id === picked));
  const others = $derived(own.length - can.length);

  let name = $state('');
  let deleting = $state(false);
  let busy = $state(false);
  // Only when another window is asked for: the band itself is new with every change to its songs.
  const shown = $derived(asked);
  $effect.pre(() => {
    void shown;
    untrack(() => {
      query = '';
      picked = null;
      name = band.base.called ?? '';
      deleting = false;
      sh.error = null;
    });
  });

  async function add() {
    if (!song || sh.busy) return;
    await sh.shareSong(song, band.room);
    if (!sh.error) close();
  }
  function rename() {
    sh.rename(band.room, name);
    close();
  }
  async function leave() {
    busy = true;
    if (band.own) await sh.deleteBand(band.room);
    else await sh.leave(band.base.id);
    busy = false;
    close();
  }
</script>

<Window title="Add a song to {band.name}" open={asked === 'add'} width={460} onclose={close}>
  <p>The song moves to the band’s songs. Everyone in the band can play it and change it.</p>
  {#if can.length}
    {#if can.length > 8}<Field type="search" placeholder="Find a song" aria-label="Find a song to add" bind:value={query} />{/if}
    <div class="list" role="radiogroup" aria-label="Your songs">
      {#each found.slice(0, SHOWN) as e (e.id)}
        <label class:on={picked === e.id}>
          <input type="radio" name="band-song" value={e.id} bind:group={picked} />
          <span class="title">{e.title}</span>
          <span class="artist">{e.artist ?? ''}</span>
        </label>
      {:else}
        <p>No matches.</p>
      {/each}
    </div>
    {#if found.length > SHOWN}<p>{found.length - SHOWN} more: type a part of the name.</p>{/if}
  {:else}
    <p>There is no song of your own to add yet. Write one, or import a tab and edit it once.</p>
  {/if}
  {#if others}<p>{others === 1 ? '1 imported tab isn’t' : `${others} imported tabs aren’t`} listed: edit {others === 1 ? 'it' : 'them'} once first.</p>{/if}
  {#if sh.error}<p class="err" role="alert">{sh.error}</p>{/if}
  {#snippet buttons()}
    <Button data-moves kind="plain" onclick={close}>Cancel</Button>
    <Button kind="main" disabled={!song} busy={sh.busy} busyWord="Adding" onclick={() => void add()}>Add the song</Button>
  {/snippet}
</Window>

<Window title="Rename the band" open={asked === 'rename'} width={420} onclose={close}>
  <!-- svelte-ignore a11y_autofocus -->
  <Field
    label="The band’s name"
    hint="Only you see this name, on this device."
    maxlength={40}
    autocomplete="off"
    autofocus
    placeholder={band.own ? 'Your band' : undefined}
    bind:value={name}
    onkeydown={(e) => {
      if (e.key !== 'Enter') return;
      // The focus goes back to the button that opened this: the same press must not click it.
      e.preventDefault();
      rename();
    }}
  />
  {#snippet buttons()}
    <Button data-moves kind="plain" onclick={close}>Cancel</Button>
    <Button kind="main" onclick={rename}>Rename</Button>
  {/snippet}
</Window>

<Window title={band.own ? (deleting ? `Delete ${band.name} for everyone?` : `Leave ${band.name}?`) : `Leave ${band.name}?`} open={asked === 'leave'} width={460} onclose={close}>
  {#if !band.own}
    <p>
      {songs === 1 ? 'Its song goes' : `Its ${songs} songs go`} from this device, takes included. What you wrote and recorded stays with the band. To get back in you need a new
      invite link.
    </p>
    <p>To keep a song, make a copy of it first: ⋯ in its row.</p>
  {:else if deleting}
    <p>
      {count}, with {songs === 1 ? 'its' : 'their'} takes, notes and history, {songs === 1 ? 'is' : 'are'} deleted from the band for good. Your bandmates keep the last copy they have as songs of their
      own. You don’t: make copies of what you want to keep first.
    </p>
  {:else}
    <p>You own this band, so you can’t just leave it. Make someone else the owner under Members and links, then leave. Or delete it for everyone.</p>
  {/if}
  {#snippet buttons()}
    <Button data-moves kind="plain" onclick={close}>Cancel</Button>
    {#if !band.own || deleting}
      <Button kind="danger" {busy} busyWord={band.own ? 'Deleting' : 'Leaving'} disabled={!app.online} onclick={() => void leave()}>{band.own ? 'Delete the band' : 'Leave the band'}</Button>
    {:else}
      <Button kind="danger" onclick={() => (deleting = true)}>Delete it for everyone</Button>
      <Button kind="main" onclick={() => (close(), sh.manage(band.base.id))}>Members and links</Button>
    {/if}
  {/snippet}
</Window>

<style>
  p {
    margin: 0;
    color: var(--dim);
    font-size: 13.5px;
  }
  p + p {
    margin-top: 12px;
  }
  p + :global(.field) {
    margin-top: 12px;
  }
  .list {
    display: grid;
    max-height: 320px;
    margin: 8px -8px 12px;
    overflow-y: auto;
  }
  label {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 36px;
    padding: 0 8px;
    border-radius: 9px;
  }
  label:hover {
    background: var(--key);
  }
  .on {
    background: var(--key2);
  }
  .title {
    min-width: 0;
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .artist {
    flex: 1 0 0;
    min-width: 0;
    overflow: hidden;
    color: var(--dim);
    font-size: 13.5px;
    text-align: right;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .on .artist {
    color: var(--ink);
  }
  .err {
    color: var(--danger);
  }
</style>
