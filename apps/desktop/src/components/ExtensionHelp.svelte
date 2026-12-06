<script lang="ts">
  import { extensionAdvice, MANUAL_INSTALL, type ClaudeBridge, type ExtensionResult } from '../runtime/connect.ts';

  /** Shown after "Install in Claude Desktop": what happened, plus the saved file for a manual install. */
  let { result, claude }: { result: ExtensionResult; claude: ClaudeBridge } = $props();
  const advice = $derived(extensionAdvice(result));
  let note = $state<string | null>(null);

  async function reveal() {
    note = null;
    try {
      await claude.revealClaudeExtension();
    } catch (e) {
      note = `Could not open the folder: ${String(e)}`;
    }
  }
  async function copyPath() {
    try {
      await navigator.clipboard.writeText(result.path);
      note = 'Path copied.';
    } catch {
      note = 'Copy failed; select the path and copy it by hand.';
    }
  }
</script>

<div class="help">
  <p class={advice.tone}>{advice.text}</p>
  <p class="sub">Saved to <code>{result.path}</code></p>
  <div class="buttons">
    <button onclick={reveal}>Show in folder</button>
    <button onclick={copyPath}>Copy path</button>
  </div>
  {#if result.opened && result.claude !== 'notFound' && result.claude !== 'neverStarted'}
    <p class="sub">Still nothing? {MANUAL_INSTALL}</p>
  {/if}
  {#if note}<p class="sub">{note}</p>{/if}
</div>

<style>
  .help {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 13px;
  }
  p {
    margin: 0;
  }
  .sub {
    color: var(--text-dim);
  }
  .ok {
    color: var(--good, #4caf50);
  }
  .warn {
    color: var(--danger, #e57373);
  }
  code {
    word-break: break-all;
  }
  .buttons {
    display: flex;
    gap: 8px;
  }
</style>
