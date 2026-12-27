<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { ACTION_GROUPS, ACTION_LABELS, bindingLabel, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';
  import { EDIT_HELP } from '../editor/help.ts';
  import { EDIT_PASSTHROUGH } from '../app.svelte.ts';
  import Button from '../ui/Button.svelte';
  import Window from '../ui/Window.svelte';

  let { app }: { app: App } = $props();
  /** In Edit mode the sheet shows the editor's keys; this flips to the player's. */
  let playerKeys = $state(false);
  const inEditor = $derived(app.editing && app.place === 'song');
  const editorSheet = $derived(inEditor && !playerKeys);
  const passthrough = [...EDIT_PASSTHROUGH].filter((a) => ACTION_LABELS[a]);

  $effect.pre(() => {
    if (app.helpOpen) playerKeys = false;
  });

  const key = (a: Action) => bindingLabel(app.settings.shortcuts[a] ?? DEFAULT_SHORTCUTS[a]);

  function onKey(e: KeyboardEvent) {
    // The same key that opened the sheet closes it.
    if (e.key === '?' || e.code === (app.settings.shortcuts.help ?? DEFAULT_SHORTCUTS.help)) {
      e.preventDefault();
      app.helpOpen = false;
    }
  }
</script>

{#snippet sheets()}
  <Button kind="plain" onclick={() => (playerKeys = !playerKeys)}>{editorSheet ? 'Player keys' : 'Editor keys'}</Button>
{/snippet}
<Window
  title={editorSheet ? 'Editor keys' : 'Keyboard shortcuts'}
  open={app.helpOpen}
  width={760}
  aside={inEditor ? sheets : undefined}
  onkeydown={onKey}
  onclose={() => (app.helpOpen = false)}
>
  {#if editorSheet}
    <div class="groups">
      {#each EDIT_HELP as g (g.name)}
        <section>
          <h3>{g.name}</h3>
          <dl>
            {#each g.rows.filter((r) => r.keys) as r (r.label)}
              <div><dt>{r.label}</dt><dd><kbd>{r.keys}</kbd></dd></div>
            {/each}
          </dl>
        </section>
      {/each}
      <section>
        <h3>Also in Edit mode</h3>
        <dl>
          {#each passthrough as a (a)}
            <div><dt>{ACTION_LABELS[a]}</dt><dd><kbd>{key(a)}</kbd></dd></div>
          {/each}
        </dl>
      </section>
    </div>
    <p class="hint">Every editor command, including the ones with no key, is also in the command palette (Ctrl+K) while you edit.</p>
  {:else}
    <div class="groups">
      {#each ACTION_GROUPS as g (g.name)}
        <section>
          <h3>{g.name}</h3>
          <dl>
            {#each g.actions as a (a)}
              <div><dt>{ACTION_LABELS[a]}</dt><dd><kbd>{key(a)}</kbd></dd></div>
            {/each}
          </dl>
        </section>
      {/each}
      <section>
        <h3>Tracks</h3>
        <dl>
          <div><dt>Solo track 1–8</dt><dd><kbd>1</kbd>–<kbd>8</kbd></dd></div>
          <div><dt>Mute track 1–8</dt><dd><kbd>Shift+1</kbd>–<kbd>8</kbd></dd></div>
        </dl>
      </section>
    </div>
    <p class="hint">Change any of these in Settings → Shortcuts. To loop a part, drag across bars in the score, then turn Loop on.</p>
  {/if}
</Window>

<style>
  .groups {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr));
    gap: 4px 24px;
  }
  h3 {
    margin: 8px 0 6px;
    font-size: 13px;
    color: var(--dim);
  }
  dl {
    margin: 0;
  }
  dl div {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 3px 0;
  }
  dd {
    margin: 0;
    flex: none;
  }
  .hint {
    margin: 12px 0 0;
    font-size: 12px;
    color: var(--dim);
  }
</style>
