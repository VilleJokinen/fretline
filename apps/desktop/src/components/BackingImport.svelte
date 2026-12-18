<script lang="ts">
  /** The Backing tracks view's cards: add a first clip, import progress, and import errors (docs/26). */
  import type { App } from '../app.svelte.ts';
  import type { BackingSession, ImportStep } from '../backing/session.svelte.ts';
  import { formatDuration, MAX_BACKING_BYTES, MAX_BACKING_MS, formatBytes } from '../backing/clips.ts';

  let { app, backing, onChoose }: { app: App; backing: BackingSession; onChoose: () => void } = $props();

  const imp = $derived(backing.importing);
  const STEPS: { step: ImportStep; label: string }[] = [
    { step: 'copy', label: "Copy into this song's folder" },
    { step: 'decode', label: 'Check the file and draw its waveform' },
    { step: 'load', label: 'Load it for playback' },
  ];
  const order = (s: ImportStep) => STEPS.findIndex((x) => x.step === s);
</script>

{#if imp?.error}
  <div class="card error" role="alertdialog" aria-labelledby="bt-err-title">
    <h2 id="bt-err-title">{imp.error.title}</h2>
    <p>{imp.error.body}</p>
    <div class="actions">
      <button onclick={() => backing.closeImport()}>Close</button>
      {#if imp.error.canKeepPartial && imp.error.keepMs}
        <button onclick={() => void backing.keepPartial()}>Keep the first {formatDuration(imp.error.keepMs)}</button>
      {/if}
      <button
        class="primary"
        onclick={() => {
          backing.closeImport();
          onChoose();
        }}>Choose another file…</button
      >
    </div>
  </div>
{:else if imp}
  <div class="card" role="status" aria-live="polite">
    <h2>Importing “{imp.name}”</h2>
    <ol class="steps">
      {#each STEPS as s (s.step)}
        {@const done = order(s.step) < order(imp.step)}
        {@const now = s.step === imp.step}
        <li class:done class:now>
          <span class="mark" aria-hidden="true">{done ? '✓' : now ? '•' : ''}</span>
          {s.label}{#if now && imp.progress > 0 && imp.progress < 1}&nbsp;<span class="dim">{Math.round(imp.progress * 100)} %</span>{/if}
        </li>
      {/each}
    </ol>
    <div class="actions"><button onclick={() => backing.closeImport()}>Cancel</button></div>
  </div>
{:else if backing.available}
  <div class="card empty">
    <h2>Add a backing track</h2>
    <p>Import a song, a stem or a loop you own, then line it up with this tab. It stays on your computer and plays with the tab, your takes and the metronome.</p>
    <div class="formats" aria-label="Formats">
      {#each ['MP3', 'WAV', 'FLAC', 'OGG', 'M4A'] as f (f)}<span>{f}</span>{/each}
    </div>
    <div class="actions"><button class="primary" onclick={onChoose}>Choose file…</button></div>
    <p class="dim small">
      Drag a file here · up to {MAX_BACKING_MS / 60_000} min and {formatBytes(MAX_BACKING_BYTES).replace('.0', '')} per file. Next you line it up with the beat.
    </p>
  </div>
{:else}
  <div class="card empty">
    <h2>Backing tracks</h2>
    <p>{app.current?.source === 'builtin' ? 'Example songs can’t have backing tracks. Open a song from your library.' : 'Open a song from your library to add a backing track.'}</p>
  </div>
{/if}

<style>
  .card {
    width: min(480px, calc(100vw - 48px));
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 18px 20px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
  }
  .card.error {
    border-color: var(--danger);
  }
  h2 {
    margin: 0 0 8px;
    font-size: 16px;
  }
  p {
    margin: 0 0 10px;
    color: var(--text);
  }
  .dim {
    color: var(--text-dim);
  }
  .small {
    font-size: 12px;
    margin: 10px 0 0;
  }
  .formats {
    display: flex;
    gap: 6px;
    margin-bottom: 12px;
  }
  .formats span {
    font-size: 11px;
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 1px 6px;
    color: var(--text-dim);
  }
  .actions {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
    flex-wrap: wrap;
  }
  .empty .actions {
    justify-content: flex-start;
  }
  .primary {
    background: var(--accent);
    color: var(--accent-text);
    border-color: var(--accent);
    font-weight: 600;
  }
  .steps {
    list-style: none;
    padding: 0;
    margin: 0 0 12px;
    display: grid;
    gap: 4px;
  }
  .steps li {
    color: var(--text-dim);
    display: flex;
    gap: 8px;
  }
  .steps li.done,
  .steps li.now {
    color: var(--text);
  }
  .mark {
    width: 14px;
    color: var(--good);
  }
  .now .mark {
    color: var(--accent);
  }
</style>
