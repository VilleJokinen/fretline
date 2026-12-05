<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { ACTION_GROUPS, ACTION_LABELS, bindingLabel, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';

  let { app }: { app: App } = $props();
  let dialog: HTMLDialogElement;

  $effect(() => {
    if (app.helpOpen && !dialog.open) dialog.showModal();
    if (!app.helpOpen && dialog.open) dialog.close();
  });

  const key = (a: Action) => bindingLabel(app.settings.shortcuts[a] ?? DEFAULT_SHORTCUTS[a]);

  function onKey(e: KeyboardEvent) {
    e.stopPropagation();
    // The same key that opened the sheet closes it.
    if (e.key === '?' || e.code === (app.settings.shortcuts.help ?? DEFAULT_SHORTCUTS.help)) {
      e.preventDefault();
      app.helpOpen = false;
    }
  }
</script>

<dialog bind:this={dialog} onclose={() => {
    // The close event is queued; ignore it if the sheet was reopened before it fired.
    if (!dialog.open) app.helpOpen = false;
  }} onkeydown={onKey} aria-labelledby="shortcut-help-title">
  <header>
    <h2 id="shortcut-help-title">Keyboard shortcuts</h2>
    <button class="ghost" onclick={() => (app.helpOpen = false)} aria-label="Close">×</button>
  </header>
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
  <p class="hint">Change any of these in Settings → Shortcuts. Drag across bars in the score to loop them.</p>
</dialog>

<style>
  dialog {
    width: min(760px, 94vw);
    max-height: 88vh;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    color: var(--text);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
  }
  h2 {
    margin: 0;
    font-size: 16px;
  }
  .groups {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
    gap: 4px 24px;
    padding: 12px 16px;
  }
  h3 {
    margin: 8px 0 6px;
    font-size: 13px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-dim);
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
  kbd {
    display: inline-block;
    min-width: 22px;
    padding: 1px 6px;
    border: 1px solid var(--control-border);
    border-bottom-width: 2px;
    border-radius: 4px;
    background: var(--bg);
    font-family: var(--mono);
    font-size: 12px;
    text-align: center;
  }
  .hint {
    margin: 0;
    padding: 0 16px 14px;
    font-size: 12px;
    color: var(--text-dim);
  }
</style>
