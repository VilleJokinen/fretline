<script lang="ts">
  import type { App } from '../app.svelte.ts';

  let { app }: { app: App } = $props();
  const keep = (e: MouseEvent) => e.preventDefault();
</script>

<!-- First steps on a song with no notes yet (docs/20 item 6). Goes away with the first note. -->
<div class="edit-hint" role="note" aria-label="How to start writing">
  <b>Start writing:</b>
  <span><kbd>0</kbd>–<kbd>24</kbd> type a fret</span>
  <span><kbd>↑</kbd><kbd>↓</kbd> string</span>
  <span><kbd>→</kbd> next beat</span>
  <span><kbd>Alt+1</kbd>–<kbd>7</kbd> or <kbd>+</kbd><kbd>−</kbd> note length</span>
  <span><kbd>H</kbd> <kbd>S</kbd> <kbd>B</kbd> <kbd>V</kbd>… techniques</span>
  <span><kbd>Space</kbd> play</span>
  <button class="link" onmousedown={keep} onclick={() => (app.helpOpen = true)}>All keys (F1)</button>
  <button class="ghost hide" onmousedown={keep} onclick={() => app.updateSettings((s) => (s.display.editorHint = false))} title="Don't show this again"
    >Hide</button
  >
</div>

<style>
  .edit-hint {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 16px;
    padding: 5px 12px;
    border-bottom: 1px solid var(--border);
    background: color-mix(in srgb, var(--accent) 12%, var(--surface));
    font-size: 13px;
  }
  kbd {
    display: inline-block;
    min-width: 18px;
    padding: 0 5px;
    border: 1px solid var(--control-border);
    border-bottom-width: 2px;
    border-radius: 4px;
    background: var(--bg);
    font-family: var(--mono);
    font-size: 12px;
    text-align: center;
  }
  .link {
    padding: 0;
    border: none;
    background: none;
    color: var(--accent);
    text-decoration: underline;
    cursor: pointer;
  }
  .hide {
    margin-left: auto;
  }
</style>
