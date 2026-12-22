<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { PRODUCT_NAME } from '../product.ts';

  let { app }: { app: App } = $props();
  let dialog: HTMLDialogElement;

  $effect(() => {
    if (app.shareEntry && !dialog.open) dialog.showModal();
    if (!app.shareEntry && dialog.open) dialog.close();
  });

  const sum = $derived(app.shareSummary);
  const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);
  const dur = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
</script>

<dialog bind:this={dialog} aria-labelledby="share-title" oncancel={() => (app.shareEntry = null)}>
  <h2 id="share-title">Share {app.shareEntry?.title}</h2>
  <p class="sub">
    Saves one <code>.fretline</code> file to your export folder. Anyone with {PRODUCT_NAME} can import it like any other song file.
    {#if app.library.saveExport}
      For other programs,
      <button
        class="link"
        onclick={() => {
          const e = app.shareEntry;
          app.shareEntry = null;
          app.openExport(e);
        }}>export it as Guitar Pro or MIDI</button
      >.
    {/if}
  </p>
  {#if sum.total > 0}
    <div class="pick">
      <span class="label">Recorded takes</span>
      <span class="quick">
        <button class="link" onclick={() => app.shareSelect('active')}>Active only</button>
        <button class="link" onclick={() => app.shareSelect('all')}>All</button>
        <button class="link" onclick={() => app.shareSelect('none')}>None</button>
      </span>
    </div>
    <div class="takes">
      {#each app.shareTakes as track (track.key)}
        <div class="track">{track.name}</div>
        {#each track.takes as k (k.take.id)}
          <label class="check">
            <input type="checkbox" checked={app.shareChosen.has(k.take.id)} onchange={(e) => app.shareToggle(k.take.id, e.currentTarget.checked)} />
            <span class="tname">{k.take.name}{track.active === k.take.id ? ' (active)' : ''}</span>
            <span class="dim">{dur(k.take.durationMs)} · {mb(k.bytes)}</span>
          </label>
        {/each}
      {/each}
    </div>
    <p class="sub size">
      {sum.count === 0 ? 'No takes' : `${sum.count} of ${sum.total} takes`}: about {mb(sum.bytes)} of audio. Every take adds its full size, so leave out the ones you don't need.
    </p>
  {:else}
    <p class="sub none">This song has no recorded takes.</p>
  {/if}
  {#if app.shareBacking}
    {@const b = app.shareBacking}
    <label class="check backing">
      <input type="checkbox" bind:checked={app.shareWithBacking} />
      <span class="tname">Include backing audio</span>
      <span class="dim">{b.clips.clips.length === 1 ? '1 clip' : `${b.clips.clips.length} clips`} · {mb(b.bytes)}</span>
    </label>
  {/if}
  <div class="actions">
    <button onclick={() => (app.shareEntry = null)}>Cancel</button>
    <button class="primary" disabled={app.shareBusy} onclick={() => void app.shareSong()}>{app.shareBusy ? 'Saving…' : 'Share'}</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(440px, 94vw);
    padding: 20px 24px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--surface);
    color: var(--text);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
  h2 {
    margin: 0 0 6px;
    font-size: 17px;
    overflow-wrap: anywhere;
  }
  .sub {
    margin: 0;
    color: var(--text-dim);
    font-size: 13px;
  }
  .none {
    margin-top: 12px;
  }
  .check.backing {
    margin-top: 12px;
  }
  .pick {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin-top: 14px;
  }
  .label {
    font-weight: 600;
    font-size: 13px;
  }
  .quick {
    display: flex;
    gap: 10px;
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--accent);
    font-size: 12px;
    cursor: pointer;
  }
  .sub .link {
    font-size: inherit;
    text-decoration: underline;
  }
  .takes {
    margin-top: 6px;
    max-height: 240px;
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 4px 10px 8px;
  }
  .track {
    margin-top: 8px;
    font-size: 12px;
    color: var(--text-dim);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .check {
    display: flex;
    gap: 8px;
    align-items: center;
    margin-top: 4px;
    font-size: 13px;
  }
  .tname {
    flex: 1;
    overflow-wrap: anywhere;
  }
  .dim {
    color: var(--text-dim);
    font-size: 12px;
    white-space: nowrap;
  }
  .size {
    margin-top: 10px;
  }
  .actions {
    margin-top: 18px;
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
    font-weight: 600;
  }
</style>
