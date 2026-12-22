<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { PACK } from '../player/soundfonts.ts';
  import type { ExtensionResult } from '../runtime/connect.ts';
  import ExtensionHelp from './ExtensionHelp.svelte';
  import { PRODUCT_NAME } from '../product.ts';

  let { app }: { app: App } = $props();
  let dialog: HTMLDialogElement;
  let claudeState = $state<'idle' | 'busy' | 'opened'>('idle');
  let claudeError = $state<string | null>(null);
  let extension = $state<ExtensionResult | null>(null);
  const hasPack = $derived(app.soundFontFiles.some((f) => f.name === PACK.file));
  const canDownload = $derived(!!app.soundFonts.downloadPack);

  $effect(() => {
    if (app.welcomeOpen && !dialog.open) dialog.showModal();
    if (!app.welcomeOpen && dialog.open) dialog.close();
  });

  async function connectClaude() {
    if (!app.claude || claudeState === 'busy') return;
    claudeState = 'busy';
    claudeError = null;
    try {
      extension = await app.claude.openClaudeExtension();
      claudeState = 'opened';
    } catch (e) {
      claudeError = String(e);
      claudeState = 'idle';
    }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="welcome-title" oncancel={() => app.finishWelcome()}>
  <h2 id="welcome-title">Welcome to {PRODUCT_NAME}</h2>
  <p class="sub">Open a song, loop the hard part and slow it down until it's tight.</p>

  <section>
    <h3>Start playing</h3>
    <p class="sub">Try a demo song, or import your own tabs: Guitar Pro, MusicXML or alphaTex. You can also drop files on the window.</p>
    <div class="row">
      <button class="primary" onclick={() => (app.finishWelcome(), void app.openStarterDemo())}>Open a demo song</button>
      <button onclick={() => (app.finishWelcome(), app.pickFile())}>Import a file</button>
    </div>
  </section>

  {#if canDownload || hasPack}
    <section>
      <h3>Better sounds <span class="opt">optional</span></h3>
      <p class="sub">Fuller guitars, basses and drums (GeneralUser GS, {PACK.sizeMb} MB download). The built-in sounds are small and thin.</p>
      {#if hasPack}
        <p class="ok">● Installed</p>
      {:else}
        <button onclick={() => void app.downloadSoundPack()} disabled={app.packProgress !== null}>
          {app.packProgress !== null ? `Downloading… ${Math.round(app.packProgress * 100)} %` : `Download better sounds (${PACK.sizeMb} MB)`}
        </button>
      {/if}
    </section>
  {/if}

  <section>
    <h3>Write songs with Claude <span class="opt">optional</span></h3>
    <p class="sub">
      {PRODUCT_NAME} works fully without it. If you use Claude, it can write and edit songs straight into your library. Needs <a href="https://claude.ai/download" target="_blank" rel="noreferrer">Claude Desktop</a>
      installed, started and signed in first. {PRODUCT_NAME} downloads a small extension and Claude Desktop asks you to confirm it.
    </p>
    <button onclick={connectClaude} disabled={claudeState === 'busy'}>
      {claudeState === 'busy' ? 'Downloading…' : claudeState === 'opened' ? 'Open again' : 'Install in Claude Desktop'}
    </button>
    {#if extension && app.claude}
      <ExtensionHelp result={extension} claude={app.claude} />
    {/if}
    {#if claudeError}<p class="warn">{claudeError}</p>{/if}
    <p class="sub">Using Claude Code instead? Settings → Claude.</p>
  </section>

  <div class="actions">
    <button onclick={() => app.finishWelcome()}>Close</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(520px, 94vw);
    padding: 20px 24px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--surface);
    color: var(--text);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
  h2 {
    margin: 0 0 4px;
    font-size: 17px;
  }
  h3 {
    margin: 0 0 4px;
    font-size: 14px;
  }
  section {
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }
  p {
    margin: 0;
  }
  .sub {
    color: var(--text-dim);
    font-size: 13px;
  }
  .ok {
    color: var(--good, #4caf50);
    font-size: 13px;
  }
  .warn {
    color: var(--danger, #e57373);
    font-size: 13px;
  }
  a {
    color: var(--accent);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .opt {
    margin-left: 6px;
    font-size: 11px;
    font-weight: 400;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-dim);
  }
  .actions {
    margin-top: 18px;
    display: flex;
    justify-content: flex-end;
  }
  .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
    font-weight: 600;
  }
</style>
