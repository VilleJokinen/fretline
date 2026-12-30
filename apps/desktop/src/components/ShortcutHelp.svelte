<!-- The keys, behind F1 (components/ShortcutList.svelte). In Edit it starts with the editor's. -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { DEFAULT_SHORTCUTS } from '../shortcuts/shortcuts.ts';
  import Button from '../ui/Button.svelte';
  import Window from '../ui/Window.svelte';
  import ShortcutList from './ShortcutList.svelte';

  let { app }: { app: App } = $props();
  let win: Window;
  let keys = $state<'play' | 'edit'>('play');

  $effect.pre(() => {
    if (app.helpOpen) keys = app.editing && app.place === 'song' ? 'edit' : 'play';
  });

  function onKey(e: KeyboardEvent) {
    // The same key that opened it closes it. A question mark may also be searched for.
    const typing = e.target instanceof HTMLInputElement && e.key.length === 1;
    if ((e.key === '?' && !typing) || (e.code === (app.settings.shortcuts.help ?? DEFAULT_SHORTCUTS.help) && !typing)) {
      e.preventDefault();
      app.helpOpen = false;
    }
  }
  function change() {
    // The focus is back where it was before Settings takes it.
    win.close();
    app.helpOpen = false;
    app.openSettings('shortcuts');
  }
</script>

{#snippet aside()}<Button kind="plain" onclick={change}>Change them</Button>{/snippet}
<Window
  bind:this={win}
  title={keys === 'edit' ? 'Editor keys' : 'Keyboard shortcuts'}
  open={app.helpOpen}
  width={820}
  {aside}
  onkeydown={onKey}
  onclose={() => (app.helpOpen = false)}
>
  {#if app.helpOpen}
    <ShortcutList {app} bind:keys />
    <p>
      {#if keys === 'edit'}Everything the editor can do, also what has no key, is in the search (Ctrl+K) while you edit.{:else}To loop a part, drag
        across its bars in the tab.{/if}
    </p>
  {/if}
</Window>

<style>
  p {
    margin: 12px 0 0;
    color: var(--dim);
    font-size: 13.5px;
  }
</style>
