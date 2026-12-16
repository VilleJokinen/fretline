<!-- Edit one song's tags (right-click a library row → Edit tags…). Comma-separated; existing tags are suggested. -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { parseTagInput, type SongEntry } from '../library/library.ts';

  let { app, entry = $bindable() }: { app: App; entry: SongEntry | null } = $props();

  let dialog: HTMLDialogElement;
  let text = $state('');

  $effect(() => {
    if (entry && !dialog.open) {
      text = entry.tags.join(', ');
      dialog.showModal();
    }
    if (!entry && dialog.open) dialog.close();
  });

  const suggestions = $derived(app.tags.map((t) => t.tag));

  function save(e: SubmitEvent) {
    e.preventDefault();
    const target = entry;
    entry = null;
    if (target) void app.setSongTags(target, parseTagInput(text));
  }
</script>

<dialog bind:this={dialog} aria-labelledby="tags-title" oncancel={() => (entry = null)}>
  <form onsubmit={save}>
    <h2 id="tags-title">Tags for {entry?.title ?? ''}</h2>
    <label>
      Tags, separated by commas
      <!-- svelte-ignore a11y_autofocus -->
      <input bind:value={text} list="known-tags" placeholder="riff, drop C#" autofocus />
    </label>
    <datalist id="known-tags">
      {#each suggestions as s (s)}<option value={s}></option>{/each}
    </datalist>
    <div class="buttons">
      <button type="button" onclick={() => (entry = null)}>Cancel</button>
      <button type="submit" class="primary">Save</button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    width: min(420px, 94vw);
    padding: 20px 24px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--surface);
    color: var(--text);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  h2 {
    margin: 0;
    font-size: 17px;
    overflow-wrap: anywhere;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 13px;
    color: var(--text-dim);
  }
  input {
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 5px 8px;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
