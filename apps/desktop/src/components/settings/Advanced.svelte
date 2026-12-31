<!-- Settings → Advanced: the editor's extras, what is still being tried out, and what only few people need. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { PRODUCT_NAME } from '../../product.ts';
  import type { Settings } from '../../settings/settings.ts';
  import { DEFAULT_SYNC_SERVER } from '../../shared/client.ts';
  import Field from '../../ui/Field.svelte';
  import Group from './Group.svelte';
  import PartButton from './PartButton.svelte';
  import Row from './Row.svelte';
  import { view } from './view.svelte.ts';

  let { app }: { app: App } = $props();
  const display = $derived(app.settings.display);
  const audio = $derived(app.settings.audio);
  const sharing = $derived(app.settings.sharing);
  const set = (to: Partial<Settings['display']>) => app.updateSettings((s) => void Object.assign(s.display, to));
</script>

{#if view.part === 'advanced/server'}
  <div class="server">
    <Field
      label="Address"
      placeholder={DEFAULT_SYNC_SERVER || 'https://sync.example.com'}
      hint={DEFAULT_SYNC_SERVER ? 'Leave it empty to use the hosted server, or enter your own.' : 'The address of your sync server.'}
      value={sharing.server}
      spellcheck={false}
      onchange={(e) => app.updateSettings((s) => (s.sharing.server = e.currentTarget.value.trim()))}
    />
    <!-- A server with accounts ignores the create token (docs/29 §2): hide it once signed in there. -->
    {#if app.account.status !== 'signedIn' || sharing.createToken}
      <Field
        label="Create token"
        type="password"
        autocomplete="off"
        placeholder="Optional"
        hint="Only for a self-hosted server with no accounts that asks for a token when you make a song shared."
        value={sharing.createToken}
        onchange={(e) => app.updateSettings((s) => (s.sharing.createToken = e.currentTarget.value))}
      />
    {/if}
  </div>
{:else}
  <Group title="Tab editor">
    <Row
      title="Tab editor"
      sub="Edit (E) and New song for {PRODUCT_NAME} songs. Edits save automatically."
      checked={display.tabEditor}
      onchange={(tabEditor) => set({ tabEditor })}
    />
    <Row
      title="Hear notes as you type them"
      sub="Also when you step onto them with Alt+← →"
      checked={display.editorHearNotes}
      onchange={(editorHearNotes) => set({ editorHearNotes })}
    />
    <Row
      title="Key hints on a new song"
      sub="How to begin, on a tab that has no notes yet"
      checked={display.editorHint}
      onchange={(editorHint) => set({ editorHint })}
    />
  </Group>
  <Group title="Trying out">
    <Row
      title="Harmonize"
      sub="Writes a harmony line (thirds, fifths) for the bars you select in Edit"
      checked={display.harmonize}
      onchange={(harmonize) => set({ harmonize })}
    />
    <Row
      title="Write takes as tab"
      sub="Adds “Write it as tab” to recorded takes. Rough drafts only; the results are often wrong."
      checked={display.transcription}
      onchange={(transcription) => set({ transcription })}
    />
    <Row
      title="New audio engine"
      sub="SpessaSynth: effects for each track, such as the amp sim. Restart {PRODUCT_NAME} to switch."
      checked={audio.experimentalEngine}
      onchange={(on) => app.updateSettings((s) => (s.audio.experimentalEngine = on))}
    />
    {#if audio.experimentalEngine}
      <Row
        title="Amp sim on distorted guitars"
        sub="Plays distortion and overdrive as a clean guitar through an amp and cabinet"
        checked={audio.ampSim}
        onchange={(on) => app.updateSettings((s) => (s.audio.ampSim = on))}
      />
    {/if}
  </Group>
  <Group title="For developers">
    <Row title="Sync server" sub={sharing.server || (DEFAULT_SYNC_SERVER ? 'The hosted one' : 'None set')}>
      {#snippet children(ids)}<PartButton part="advanced/server" describedby={ids.title}>Change</PartButton>{/snippet}
    </Row>
    <Row
      title="Show test songs"
      sub="The technique sheets the app is tested with, among the demo songs"
      checked={app.settings.library.showTestSongs}
      onchange={(on) => app.updateSettings((s) => (s.library.showTestSongs = on))}
    />
  </Group>
{/if}

<style>
  .server {
    display: grid;
    gap: 16px;
    max-width: 460px;
    margin-top: 6px;
  }
</style>
