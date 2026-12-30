<!-- A text to paste somewhere else, with its button. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import Button from '../../ui/Button.svelte';

  let { app, text, wrap = false }: { app: App; text: string; wrap?: boolean } = $props();
  let copied = $state(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      app.notify('Copy failed; select the text and copy it by hand.');
    }
  }
</script>

<div>
  <pre class:wrap>{text}</pre>
  <Button onclick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
</div>

<style>
  div {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin: 8px 0 14px;
  }
  pre {
    flex: 1;
    min-width: 0;
    max-height: 260px;
    margin: 0;
    padding: 9px 12px;
    overflow: auto;
    border-radius: 9px;
    background: var(--key);
    font-family: var(--mono);
    font-size: 12.5px;
    line-height: 1.45;
  }
  .wrap {
    white-space: pre-wrap;
    word-break: break-all;
  }
</style>
