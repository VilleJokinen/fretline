<!-- Edit one song's tags (right-click a library row → Edit tags…). Comma-separated; existing tags are suggested. -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { parseTagInput, type SongEntry } from '../library/library.ts';
  import Button from '../ui/Button.svelte';
  import Window from '../ui/Window.svelte';

  let { app, entry, onClose }: { app: App; entry: SongEntry | null; onClose: () => void } = $props();

  let text = $state('');

  $effect.pre(() => {
    if (entry) text = entry.tags.join(', ');
  });

  const suggestions = $derived(app.tags.map((t) => t.tag));

  function save(e: SubmitEvent) {
    e.preventDefault();
    const target = entry;
    onClose();
    if (target) void app.setSongTags(target, parseTagInput(text));
  }
</script>

<Window title="Tags for {entry?.title ?? ''}" open={!!entry} width={420} onclose={onClose}>
  <form id="tags" onsubmit={save}>
    <label>
      Tags, separated by commas
      <!-- svelte-ignore a11y_autofocus -->
      <input bind:value={text} list="known-tags" placeholder="riff, drop C#" autofocus />
    </label>
    <datalist id="known-tags">
      {#each suggestions as s (s)}<option value={s}></option>{/each}
    </datalist>
  </form>
  {#snippet buttons()}
    <Button kind="plain" onclick={onClose}>Cancel</Button>
    <Button kind="main" type="submit" form="tags">Save</Button>
  {/snippet}
</Window>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 13px;
    color: var(--dim);
  }
</style>
