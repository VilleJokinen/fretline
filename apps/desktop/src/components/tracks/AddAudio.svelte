<!-- The window for an audio file that is added (docs/26): what can be, how far it is, and what went wrong. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { formatBytes, formatDuration, MAX_BACKING_BYTES, MAX_BACKING_MS } from '../../backing/clips.ts';
  import type { ImportStep } from '../../backing/session.svelte.ts';
  import Button from '../../ui/Button.svelte';
  import Check from '../../ui/icons/Check.svelte';
  import Window from '../../ui/Window.svelte';
  import type { TracksView } from './tracks.svelte.ts';

  let { view }: { view: TracksView } = $props();
  const app = $derived(view.app);
  const backing = $derived(view.backing);
  const imp = $derived(backing.importing);

  const STEPS: { step: ImportStep; label: string }[] = [
    { step: 'copy', label: 'Copy into this song’s folder' },
    { step: 'decode', label: 'Check the file and draw its waveform' },
    { step: 'load', label: 'Load it for playback' },
  ];
  const at = $derived(STEPS.findIndex((x) => x.step === imp?.step));

  // Most files are there at once: a window that only flashes by says nothing.
  let slow = $state(false);
  const running = $derived(!!imp && !imp.error);
  $effect(() => {
    if (!running) return;
    // Nothing more to choose.
    view.adding = false;
    const timer = setTimeout(() => (slow = true), 300);
    return () => {
      clearTimeout(timer);
      slow = false;
    };
  });
  const open = $derived(imp ? !!imp.error || slow : view.adding);
  // It keeps its words while it closes.
  const title = $derived(imp?.error ? imp.error.title : imp ? `Adding “${imp.name}”` : 'Add a backing track');

  // Cancel goes when the import fails, and the focus with it: on to the buttons that are there now.
  let text = $state<HTMLElement>();
  $effect(() => {
    if (!imp?.error) return;
    void tick().then(() => {
      const dialog = text?.closest('dialog');
      if (dialog?.open && !dialog.contains(document.activeElement)) dialog.querySelector('button')?.focus();
    });
  });

  function close() {
    view.adding = false;
    if (backing.importing) backing.closeImport();
  }
  function again() {
    close();
    view.chooseFile();
  }
</script>

<Window {title} {open} width={460} onclose={close} role={imp?.error ? 'alertdialog' : undefined} buttons={!imp && !backing.available ? undefined : buttons}>
  {#if imp?.error}
    <p bind:this={text}>{imp.error.body}</p>
  {:else if imp}
    <ol role="status">
      {#each STEPS as s, i (s.step)}
        <li class:done={i <= at}>
          <span class="mark" aria-hidden="true">{#if i < at}<Check size={13} />{:else if i === at}•{/if}</span>
          {s.label}{#if i === at && imp.progress > 0 && imp.progress < 1}<span class="dim">{Math.round(imp.progress * 100)} %</span>{/if}
        </li>
      {/each}
    </ol>
  {:else if backing.available}
    <p>A song, a stem or a loop you own. You line it up with this tab, and it plays with the tab, your takes and the click. It stays on your computer.</p>
    <p>
      MP3, WAV, FLAC, OGG or M4A, up to {MAX_BACKING_MS / 60_000} min and {formatBytes(MAX_BACKING_BYTES).replace('.0', '')} a file. You can also drag a file
      into the window.
    </p>
  {:else}
    <p>{app.current?.source === 'builtin' ? 'Demo songs can’t have backing tracks. Open a song from your library.' : 'Open a song from your library to add a backing track.'}</p>
  {/if}
</Window>

{#snippet buttons()}
  {#if imp?.error}
    <Button data-moves kind="plain" onclick={close}>Close</Button>
    {#if imp.error.canKeepPartial && imp.error.keepMs}
      <Button onclick={() => void backing.keepPartial()}>Keep the first {formatDuration(imp.error.keepMs)}</Button>
    {/if}
    <Button kind="main" onclick={again}>Choose another file</Button>
  {:else if imp}
    <Button data-moves kind="plain" onclick={close}>Cancel</Button>
  {:else}
    <Button data-moves kind="plain" onclick={close}>Cancel</Button>
    <Button kind="main" onclick={() => ((view.adding = false), view.chooseFile())}>Choose a file</Button>
  {/if}
{/snippet}

<style>
  p {
    margin: 0;
    color: var(--dim);
    font-size: 13.5px;
  }
  p + p {
    margin-top: 10px;
  }
  .dim {
    color: var(--dim);
  }
  ol {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    gap: 8px;
    color: var(--dim);
  }
  .done {
    color: var(--ink);
  }
  .mark {
    width: 14px;
  }
</style>
