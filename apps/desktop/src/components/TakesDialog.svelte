<!-- A phone's takes: there is no Tracks view there, so the open song's recordings are listened to and
     deleted here. The rules are the Tracks view's: the session decides who may delete, and how. -->
<script lang="ts">
  import { tick } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { msToTick } from '../player/timeline.ts';
  import type { Take } from '../recording/takes.ts';
  import DeleteTake from './DeleteTake.svelte';
  import { isProblem } from '../recording/messages.ts';
  import Window from '../ui/Window.svelte';

  let { app }: { app: App } = $props();

  let list: HTMLElement | undefined = $state();

  const rec = $derived(app.rec);
  const rows = $derived(
    app.mixer.flatMap((track) => [...(rec?.takesOf(track.index) ?? [])].reverse().map((take) => ({ track, take }))),
  );
  const busy = $derived(!!rec && rec.status !== 'idle');
  /** The take Listen last started. */
  let listening = $state<string | null>(null);
  const sounding = (id: string) => app.playing && listening === id;

  const length = (ms: number) => {
    const s = Math.round(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const who = (id: string | undefined) => app.shared.members.find((m) => m.id === id)?.name ?? 'a bandmate';

  async function listen(index: number, take: Take) {
    if (sounding(take.id)) return app.playPause();
    if (app.playing) app.playPause();
    await rec!.choose(index, take.id);
    const timeline = app.timeline;
    if (timeline) app.seekTick(msToTick(timeline, Math.max(0, take.startMs + take.offsetMs)));
    listening = take.id;
    app.playPause();
  }

  async function remove(index: number, take: Take) {
    if (sounding(take.id)) app.playPause();
    await rec!.remove(index, take.id);
    // The button that had the focus went with the take.
    await tick();
    list?.closest('dialog')?.querySelector('button')?.focus();
  }
</script>

<Window title="Takes" look="sheet" open={app.takesOpen} onclose={() => (app.takesOpen = false)}>
  <div class="sheet" bind:this={list}>
    {#if app.speed !== 1}
      <p class="note">Takes play at 100 % speed only. At {Math.round(app.speed * 100)} % you hear the synth part.</p>
    {/if}
    {#if rec?.message && isProblem(rec.message)}<p class="note" role="status">{rec.message}</p>{/if}

    <!-- Built anew at each opening, so a question left open is not there the next time. -->
    {#if !app.takesOpen}
      <ul></ul>
    {:else if rows.length}
      <ul>
        {#each rows as { track, take } (take.id)}
          {@const active = rec!.activeOf(track.index)?.id === take.id}
          <li>
            <div class="about">
              <strong>{take.name}</strong>
              <span class="dim">{track.name} · {length(take.durationMs)}</span>
              {#if take.shared}
                <span class="dim">
                  Shared with the band{take.by ? ` · recorded by ${take.by === app.shared.myId ? 'you' : who(take.by)}` : ''}.
                  {rec!.mayChange(take) ? 'Deleting removes it for everyone, with no undo.' : 'Only they or the song’s owner can delete it.'}
                </span>
              {/if}
            </div>
            <div class="buttons">
              <button disabled={busy} onclick={() => void listen(track.index, take)} aria-label="{sounding(take.id) ? 'Pause' : 'Listen to'} {take.name}, {track.name}">
                {sounding(take.id) ? 'Pause' : 'Listen'}
              </button>
              {#if active}
                <button disabled={busy} onclick={() => void rec!.choose(track.index, null)} aria-label="Play the synth instead of {take.name}, {track.name}">Use synth</button>
              {/if}
              {#if rec!.mayChange(take)}
                <DeleteTake
                  name={take.name}
                  label="Delete {take.name}, {track.name}"
                  everyone={rec!.deletesForEveryone(take)}
                  disabled={busy}
                  onDelete={() => void remove(track.index, take)}
                  text="Delete"
                  class="danger"
                />
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="note">This song has no takes. Record one from the ⋮ menu.</p>
    {/if}

    <!-- The message with Undo is behind this sheet, out of reach: it is repeated here. -->
    {#if app.toast && app.toastAction?.label === 'Undo'}
      <div class="undo" role="status">
        <span>{app.toast}</span>
        <button onclick={() => app.runToastAction()}>Undo</button>
      </div>
    {/if}
  </div>
</Window>

<style>
  .sheet {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .undo {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 0;
    border-top: 1px solid var(--line);
  }
  .about {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .dim,
  .note {
    color: var(--dim);
    font-size: 13.5px;
  }
  .note {
    margin: 0;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  button,
  .buttons :global(button) {
    min-height: 44px;
    min-width: 44px;
  }
  .buttons :global(button) {
    flex: 1 1 auto;
  }
  .buttons :global(.ask) {
    flex: 1 1 100%;
  }
</style>
