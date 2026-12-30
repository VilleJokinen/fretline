<!-- Settings → Claude (docs/08): connecting it, and how the songs it writes come in. -->
<script lang="ts">
  import { GUITAR_TUNINGS } from '@fretline/song-core';
  import type { App } from '../../app.svelte.ts';
  import { PRODUCT_NAME } from '../../product.ts';
  import {
    claudeCodeCommand,
    claudeDesktopSnippet,
    outdatedAdvice,
    outdatedClients,
    serverState,
    type ConnectInfo,
    type ExtensionResult,
  } from '../../runtime/connect.ts';
  import Button from '../../ui/Button.svelte';
  import PlugsConnected from '../../ui/icons/PlugsConnected.svelte';
  import Notice from '../../ui/Notice.svelte';
  import Select from '../../ui/Select.svelte';
  import ExtensionHelp from '../ExtensionHelp.svelte';
  import Group from './Group.svelte';
  import PartButton from './PartButton.svelte';
  import Row from './Row.svelte';
  import Snippet from './Snippet.svelte';
  import { view } from './view.svelte.ts';

  let { app }: { app: App } = $props();

  let connect = $state<ConnectInfo | null>(null);
  let busy = $state<'extension' | 'server' | null>(null);
  let error = $state<string | null>(null);
  let extension = $state<ExtensionResult | null>(null);
  // Fetched on every open: which server versions Claude apps use changes while the app runs.
  $effect(() => void app.claude?.connectInfo().then((i) => (connect = i)));

  const outdated = $derived(connect ? outdatedClients(connect) : []);
  const server = $derived(connect ? serverState(connect) : 'missing');
  const tuning = $derived(app.settings.claude.defaultTuning);
  const tunings = $derived([...new Set([...(tuning in GUITAR_TUNINGS ? [] : [tuning]), ...Object.keys(GUITAR_TUNINGS)])]);

  async function act(what: 'extension' | 'server') {
    const claude = app.claude;
    if (!claude || busy) return;
    busy = what;
    error = null;
    try {
      if (what === 'extension') extension = await claude.openClaudeExtension();
      else connect = await claude.installServer();
    } catch (e) {
      error = String(e);
    } finally {
      busy = null;
    }
  }
</script>

{#if !app.claude}
  <Notice title="Not in the browser version" icon={PlugsConnected}>
    Claude talks to {PRODUCT_NAME} through a small server (MCP) running on your computer, and a web page can't start one or be reached by it. Connecting
    Claude needs the {PRODUCT_NAME} desktop app for Windows.
  </Notice>
  <p>Claude can write songs straight into your {PRODUCT_NAME} library, read them back and drive playback.</p>
  <p>Songs Claude wrote elsewhere still open here: export them as .fretline or Song JSON files and import them into the library.</p>
{:else if view.part === 'claude/other'}
  {#if connect}
    {#if server !== 'current'}
      <Row
        title={server === 'outdated' ? 'The server is older than the app' : 'First, the server'}
        sub={server === 'outdated' ? `Installed ${connect.installedVersion}, app ${connect.appVersion}` : 'About 55 MB: it carries its own runtime'}
        wide
      >
        <Button kind="main" busy={busy === 'server'} busyWord="Downloading" disabled={busy !== null} onclick={() => void act('server')}
          >{server === 'outdated' ? 'Update server' : 'Download server'}</Button
        >
      </Row>
    {:else}
      <p class="ok">Server {connect.installedVersion} installed.</p>
    {/if}
    {#if server === 'missing'}
      <p>Download the server, then run the command it shows in a terminal.</p>
    {:else}
      <p>Run this once in a terminal:</p>
      <Snippet {app} text={claudeCodeCommand(connect)} wrap />
    {/if}
  {/if}
  {#if error}<p class="warn" role="alert">{error}</p>{/if}
{:else if view.part === 'claude/manual'}
  {#if connect}
    {#if server !== 'missing'}
      <p>
        <strong>Claude Desktop without the extension:</strong> add this to <code>claude_desktop_config.json</code> (Claude Desktop → Settings → Developer
        → Edit Config), merged into any existing <code>mcpServers</code>, then restart Claude Desktop.
      </p>
      <Snippet {app} text={claudeDesktopSnippet(connect)} />
    {:else}
      <p>
        Download the server under <button class="link" onclick={() => (view.part = 'claude/other')}>Claude Code and other apps</button> to get a manual
        config for Claude Desktop.
      </p>
    {/if}
    <p>
      Library folder: <code>{connect.dataDir}</code>. Downloads come from the {PRODUCT_NAME} v{connect.appVersion} release on GitHub and are checked against
      its checksums.
    </p>
  {/if}
{:else}
  <Group title="Connect it">
    {#if connect}
      {#each outdated as c (c.client)}
        <p class="warn">{outdatedAdvice(c, connect.appVersion)}</p>
      {/each}
      <Row title="Claude Desktop" sub="Writes songs straight into your library. Claude Desktop asks you to confirm the extension." wide>
        <Button kind="main" busy={busy === 'extension'} busyWord="Downloading" disabled={busy !== null} onclick={() => void act('extension')}
          >Install in Claude Desktop</Button
        >
      </Row>
      {#if extension}<ExtensionHelp result={extension} claude={app.claude} />{/if}
      {#if connect.fretlineHome}
        <p class="warn">
          The extension uses the default library folder, not FRETLINE_HOME. Download the server under Claude Code and other apps and set it up by hand
          instead.
        </p>
      {/if}
      <Row
        title="Claude Code and other apps"
        sub={server === 'current'
          ? `Server ${connect.installedVersion} installed`
          : server === 'outdated'
            ? `Installed ${connect.installedVersion}, app ${connect.appVersion}`
            : 'With a small server and one command'}
      >
        {#snippet children(ids)}<PartButton part="claude/other" describedby={ids.title}>{server === 'outdated' ? 'Update' : 'Show how'}</PartButton>{/snippet}
      </Row>
      <Row title="Set it up by hand" sub="The config, and where the library is">
        {#snippet children(ids)}<PartButton part="claude/manual" describedby={ids.title}>Show</PartButton>{/snippet}
      </Row>
      {#if error}<p class="warn" role="alert">{error}</p>{/if}
    {:else}
      <p>Connecting Claude needs the desktop app.</p>
    {/if}
  </Group>
{/if}
{#if !view.part}
  <Group title="Songs it writes">
    <Row title="Tuning for new songs" sub="Claude uses it unless you ask for another" wide>
      <Select
        aria-label="Default tuning for new songs"
        value={tuning}
        options={tunings.map((value) => ({ value, label: value }))}
        onchange={(t) => app.updateSettings((s) => (s.claude.defaultTuning = t))}
      />
    </Row>
    <Row
      title="Review Claude’s edits to shared songs"
      sub="They wait as a draft you accept or discard before your bandmates get them. Your own songs aren’t affected."
      checked={app.settings.claude.reviewSharedEdits}
      onchange={(on) => app.updateSettings((s) => (s.claude.reviewSharedEdits = on))}
    />
  </Group>
{/if}
