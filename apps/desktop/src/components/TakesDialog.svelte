<!-- A phone's takes: there is no Tracks view there, so the open song's recordings are listened to and
     deleted here. The rules are the Tracks view's: the session decides who may delete, and how. -->
<script lang="ts">
  import { tick } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { msToTick } from '../player/timeline.ts';
  import type { Take } from '../recording/takes.ts';
  import DeleteTake from './DeleteTake.svelte';
  import { isProblem } from '../recording/messages.ts';
  import X from '../ui/icons/X.svelte';

  let { app }: { app: App } = $props();

  let dialog: HTMLDialogElement;
  let closeButton: HTMLButtonElement;

  $effect(() => {
    if (app.takesOpen && !dialog.open) dialog.showModal();
    if (!app.takesOpen && dialog.open) dialog.close();
  });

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
    closeButton.focus();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions: a backdrop tap closes; Esc is the keyboard way. -->
<dialog bind:this={dialog} onclose={() => (app.takesOpen = false)} onclick={(e) => e.target === dialog && (app.takesOpen = false)} aria-labelledby="takes-title">
  <div class="sheet">
    <header>
      <h2 id="takes-title">Takes</h2>
      <button bind:this={closeButton} class="ghost close" onclick={() => (app.takesOpen = false)} aria-label="Close"><X size={16} /></button>
    </header>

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
</dialog>

<style>
  dialog {
    width: min(480px, 100vw);
    max-width: 100vw;
    max-height: calc(100dvh - 24px);
    margin: auto auto 0;
    padding: 0;
    border: 1px solid var(--field);
    border-bottom: 0;
    border-radius: 12px 12px 0 0;
    background: var(--page);
    color: var(--ink);
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  .sheet {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px 12px max(14px, env(safe-area-inset-bottom));
  }
  header,
  .undo {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  h2 {
    margin: 0;
    font-size: 16px;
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
    font-size: 13px;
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
    flex: 1;
  }
  .buttons :global(.ask) {
    flex: 1 1 100%;
  }
</style>
