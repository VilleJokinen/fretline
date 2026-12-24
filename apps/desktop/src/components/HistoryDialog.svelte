<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import Button from '../ui/Button.svelte';
  import Window from '../ui/Window.svelte';

  let { app }: { app: App } = $props();

  // Made on first use: creating a date formatter costs tens of ms, and the dialog is mounted at startup.
  let fmt: Intl.DateTimeFormat | undefined;
  function when(iso: string | undefined): string {
    if (!iso) return '';
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    const min = Math.round((Date.now() - t) / 60_000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min} min ago`;
    return (fmt ??= new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })).format(t);
  }
  const who = (by: string | undefined) => (by === 'claude' ? 'Claude' : by === 'user' ? 'You' : '');
</script>

<Window title="History: {app.current?.title ?? ''}" open={app.historyOpen} width={460} onclose={() => (app.historyOpen = false)}>
  {#if app.current?.source === 'shared'}
    <p class="sub">
      Who changed what, in editing sessions. Restoring brings the song back to how it was after that session, for everyone; you can restore away from it
      again.
    </p>
    <ul>
      {#each app.shared.sessions as x, i (x.to)}
        <li class="shared">
          <span class="dot" style:background={x.color}></span>
          <span class="name">{x.name}</span>
          <span class="when">{when(new Date(x.end).toISOString())}</span>
          <span class="when">{x.batches === 1 ? '1 edit' : `${x.batches} edits`}</span>
          {#if i === 0}
            <span class="now">Current</span>
          {:else}
            <button onclick={() => void app.shared.restore(x.to)} aria-label="Restore to after {x.name}’s session">Restore</button>
          {/if}
        </li>
      {:else}
        <li class="sub">No edits yet.</li>
      {/each}
      {#if app.shared.sessions.length}
        <li class="shared">
          <span class="dot"></span>
          <span class="name">As it was shared</span>
          <span class="when"></span>
          <span class="when"></span>
          <button onclick={() => void app.shared.restore(0)} aria-label="Restore to how it was shared">Restore</button>
        </li>
      {/if}
    </ul>
  {:else}
    <p class="sub">The last 20 versions. Restoring one saves it as the newest version, so you can undo that too.</p>
    <ul>
      {#each app.revisions as r (r.revision)}
        <li>
          <span class="rev">#{r.revision}</span>
          <span class="who" class:claude={r.updatedBy === 'claude'}>{who(r.updatedBy)}</span>
          <span class="when">{when(r.updatedAt)}</span>
          {#if r.current}
            <span class="now">Current</span>
          {:else}
            <button onclick={() => void app.restoreRevision(r.revision)} aria-label="Restore version {r.revision}">Restore</button>
          {/if}
        </li>
      {:else}
        <li class="sub">No earlier versions yet.</li>
      {/each}
    </ul>
  {/if}
  {#snippet buttons()}<Button onclick={() => (app.historyOpen = false)}>Close</Button>{/snippet}
</Window>

<style>
  .sub {
    margin: 0;
    color: var(--dim);
    font-size: 13px;
  }
  ul {
    list-style: none;
    margin: 14px 0 0;
    padding: 0;
  }
  li {
    display: grid;
    grid-template-columns: 3em 5em 1fr auto;
    align-items: center;
    gap: 8px;
    padding: 6px 0;
    border-top: 1px solid var(--line);
    font-variant-numeric: tabular-nums;
  }
  li.shared {
    grid-template-columns: 10px 1fr auto auto auto;
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--key2);
  }
  .rev,
  .when {
    color: var(--dim);
  }
  .claude {
    color: var(--ink);
  }
  .now {
    color: var(--dim);
    font-size: 12px;
    padding: 0 10px;
  }
</style>
