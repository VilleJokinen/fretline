<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { PACK } from '../player/soundfonts.ts';
  import type { ExtensionResult } from '../runtime/connect.ts';
  import ExtensionHelp from './ExtensionHelp.svelte';
  import { PRODUCT_NAME } from '../product.ts';
  import Check from '../ui/icons/Check.svelte';
  import Button from '../ui/Button.svelte';
  import Window from '../ui/Window.svelte';

  let { app }: { app: App } = $props();
  let claudeState = $state<'idle' | 'busy' | 'opened'>('idle');
  let claudeError = $state<string | null>(null);
  let extension = $state<ExtensionResult | null>(null);
  const hasPack = $derived(app.soundFontFiles.some((f) => f.name === PACK.file));
  const canDownload = $derived(!!app.soundFonts.downloadPack);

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

<Window title="Welcome to {PRODUCT_NAME}" open={app.welcomeOpen} width={520} onclose={() => app.finishWelcome()}>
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
        <p class="ok"><Check size={14} /> Installed</p>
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

  {#snippet buttons()}<Button onclick={() => app.finishWelcome()}>Close</Button>{/snippet}
</Window>

<style>
  h3 {
    margin: 0 0 4px;
    font-size: 14px;
  }
  section {
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }
  p {
    margin: 0;
  }
  .sub {
    color: var(--dim);
    font-size: 13px;
  }
  .ok {
    color: var(--ink);
    font-size: 13px;
  }
  .warn {
    color: var(--danger);
    font-size: 13px;
  }
  a {
    color: var(--ink);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .opt {
    margin-left: 6px;
    font-size: 12.5px;
    font-weight: 400;
    letter-spacing: 0.04em;
    color: var(--dim);
  }
</style>
