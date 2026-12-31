<!-- Edit one song's tags (Tags in its menu). Comma-separated; those other songs have are one press away. -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { parseTagInput, type SongEntry } from '../library/library.ts';
  import Button from '../ui/Button.svelte';
  import Field from '../ui/Field.svelte';
  import Window from '../ui/Window.svelte';

  let { app, entry, onClose }: { app: App; entry: SongEntry | null; onClose: () => void } = $props();

  let text = $state('');

  $effect.pre(() => {
    if (entry) text = entry.tags.join(', ');
  });

  const chosen = $derived(parseTagInput(text));
  const has = (tag: string) => chosen.some((t) => t.toLowerCase() === tag.toLowerCase());
  /** The tags of all songs, in their usual order. Those this song has stay in their places, so that a press takes them off. */
  const known = $derived(app.tags.map((t) => t.tag).slice(0, 24));
  function toggle(tag: string) {
    text = (has(tag) ? chosen.filter((t) => t.toLowerCase() !== tag.toLowerCase()) : [...chosen, tag]).join(', ');
  }

  function save(e: SubmitEvent) {
    e.preventDefault();
    const target = entry;
    onClose();
    if (target) void app.setSongTags(target, parseTagInput(text));
  }
</script>

<Window title="Tags for {entry?.title ?? ''}" open={!!entry} width={460} onclose={onClose}>
  <form id="tags" onsubmit={save}>
    <!-- svelte-ignore a11y_autofocus -->
    <Field label="Tags" hint="With commas between them. Tags in All songs filters by them." bind:value={text} placeholder="riff, drop C#" autocomplete="off" autofocus />
    {#if known.length}
      <div class="known" role="group" aria-label="Tags of your songs">
        {#each known as tag (tag)}<Button size="small" on={has(tag)} onclick={() => toggle(tag)}>{tag}</Button>{/each}
      </div>
    {/if}
  </form>
  {#snippet buttons()}
    <Button data-moves kind="plain" onclick={onClose}>Cancel</Button>
    <Button kind="main" type="submit" form="tags">Save</Button>
  {/snippet}
</Window>

<style>
  .known {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 14px;
  }
</style>
