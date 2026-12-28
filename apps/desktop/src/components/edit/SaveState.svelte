<!-- Whether the song is saved, in the top bar. What stands in its way comes first: a save that failed, then what is wrong in the song. -->
<script lang="ts">
  import type { Diagnostic } from '@fretline/song-core';
  import type { App } from '../../app.svelte.ts';
  import { focusScore } from '../../platform/focus.ts';
  import Button from '../../ui/Button.svelte';
  import CaretDown from '../../ui/icons/CaretDown.svelte';
  import Check from '../../ui/icons/Check.svelte';
  import Popup from '../../ui/Popup.svelte';

  let { app }: { app: App } = $props();

  const band = $derived(app.current?.source === 'shared');
  const failed = $derived(!band && app.saveStatus === 'failed');
  const offline = $derived(band && app.shared.state !== 'online');
  const wrong = $derived(app.editing ? app.editDiagnostics : []);
  const things = $derived(`${wrong.length} thing${wrong.length === 1 ? '' : 's'} to fix`);

  let button = $state<HTMLButtonElement>();
  // The last one fixed takes the list with it, and so does what stands before it here.
  $effect(() => {
    if (!wrong.length || failed || offline) app.diagnosticsOpen = false;
  });

  function where(d: Diagnostic): string {
    const l = d.location;
    if (!l?.section) return d.code;
    const song = app.editSong;
    const name = song?.sections.find((s) => s.id === l.section)?.name ?? l.section;
    const track = l.track && (song?.tracks.find((t) => t.id === l.track)?.name ?? l.track);
    return `${name}${l.bar ? `, bar ${l.bar}` : ''}${track ? ` · ${track}` : ''}`;
  }
  function go(d: Diagnostic) {
    app.goToDiagnostic(d);
    // Where it is fixed.
    focusScore();
  }
</script>

{#if failed}
  <span class="state failed">Not saved</span>
  <Button size="small" class="again" onclick={() => void app.flushSave()}>Try again</Button>
{:else if offline}
  <span class="state">Offline</span>
{:else if wrong.length}
  <button class="ghost fix" bind:this={button} aria-haspopup="dialog" aria-expanded={app.diagnosticsOpen} onmousedown={(e) => e.preventDefault()} onclick={() => (app.diagnosticsOpen = !app.diagnosticsOpen)}
    >{things}<CaretDown size={10} /></button
  >
  {#if app.diagnosticsOpen}
    <Popup title={things} opener={button} width={400} onclose={() => (app.diagnosticsOpen = false)}>
      <ul>
        {#each wrong as d, i (i)}
          <li>
            <button class="ghost" onclick={() => go(d)} disabled={!d.location?.section}>
              <span class="where">{where(d)}</span>
              <span>{d.message}</span>
              {#if d.hint}<span class="where">{d.hint}</span>{/if}
            </button>
          </li>
        {/each}
      </ul>
    </Popup>
  {/if}
{:else if band}
  <span class="state quiet">Live</span>
{:else if app.saveStatus !== 'saved'}
  <span class="state quiet">Saving</span>
{:else}
  <span class="state quiet"><Check size={15} />Saved</span>
{/if}

<style>
  .state {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-right: 6px;
    color: var(--dim);
    white-space: nowrap;
  }
  .failed {
    margin-right: 0;
    color: var(--danger);
  }
  .fix {
    display: flex;
    align-items: center;
    gap: 7px;
    height: 36px;
    padding: 0 10px;
    color: var(--ink);
    white-space: nowrap;
  }
  ul {
    margin: 0 -8px -8px;
    padding: 0;
    list-style: none;
  }
  li button {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    width: 100%;
    height: auto;
    padding: 8px;
    color: var(--ink);
    font-weight: 500;
    text-align: left;
    white-space: normal;
  }
  .where {
    color: var(--dim);
    font-size: 12.5px;
  }
  /* That all is well gives way to the song's name. */
  @media (max-width: 767px) {
    .quiet {
      display: none;
    }
  }
</style>
