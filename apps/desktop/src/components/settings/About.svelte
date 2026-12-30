<script lang="ts" module>
  /** Shown here and in README.md; licenses/notices.test.ts keeps them the same as licenses/notices.ts. */
  export const COPYRIGHT = 'Copyright © 2026 Ville Jokinen';
</script>

<!-- Settings → About and updates: the version and newer ones, where to write to, and whose work this is. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { EXPORT_PROMISE } from '../../library/exportSong.ts';
  import { PRODUCT_NAME } from '../../product.ts';
  import { APP_VERSION } from '../../support/diagnostics.ts';
  import { REPO } from '../../support/pages.ts';
  import Button from '../../ui/Button.svelte';
  import Feedback from './Feedback.svelte';
  import Group from './Group.svelte';
  import Licences from './Licences.svelte';
  import PartButton from './PartButton.svelte';
  import Report from './Report.svelte';
  import Row from './Row.svelte';
  import { view } from './view.svelte.ts';

  let { app }: { app: App } = $props();
</script>

{#if view.part === 'about/licences'}
  <Licences />
{:else if view.part === 'about/report'}
  <Report {app} />
{:else if view.part === 'about/feedback'}
  <Feedback />
{:else}
  <Group>
    <Row title="{PRODUCT_NAME} {APP_VERSION}" sub={COPYRIGHT}>
      {#if app.updater}
        <Button busy={app.updateStatus === 'checking'} busyWord="Checking" disabled={app.updateStatus !== 'idle'} onclick={() => void app.checkForUpdates(true)}
          >Check now</Button
        >
      {/if}
    </Row>
    {#if app.updater}
      {#if app.updateError && !app.update}<p class="warn" role="alert">{app.updateError}</p>{/if}
      <Row
        title="Look for updates when the app starts"
        checked={app.settings.updates.checkAtStartup}
        onchange={(on) => app.updateSettings((s) => (s.updates.checkAtStartup = on))}
      />
      <p>
        Updates are installed only if they carry {PRODUCT_NAME}'s release signature. A downloaded Claude server (MCP) is updated with the app; the Claude
        Desktop extension is not, so install it again from the new version.
      </p>
    {/if}
  </Group>
  <Group title="Tell us">
    <Row title="Something went wrong" sub="You read the report before you send it">
      <PartButton part="about/report">Report a problem</PartButton>
    </Row>
    <Row title="Something is missing, or good" sub="Nothing is sent until you send it">
      <PartButton part="about/feedback">Send feedback</PartButton>
    </Row>
  </Group>
  <Group title="Your songs are yours">
    <p>{EXPORT_PROMISE} Open a song’s ⋮ menu in All songs and choose Export.</p>
  </Group>
  <Group title="Free software">
    <p>
      Under the GNU General Public License, version 3 or later. Source code: <a href={REPO} target="_blank" rel="noreferrer">{REPO}</a>. Scores are drawn by
      <a href="https://alphatab.net" target="_blank" rel="noreferrer">alphaTab</a> and played with
      <a href="https://github.com/spessasus/spessasynth_lib" target="_blank" rel="noreferrer">SpessaSynth</a>.
    </p>
    <Row title="Licences" sub="Of everything {PRODUCT_NAME} is built with">
      {#snippet children(ids)}<PartButton part="about/licences" describedby={ids.title}>Show</PartButton>{/snippet}
    </Row>
  </Group>
{/if}

<style>
  a {
    color: var(--ink);
    overflow-wrap: anywhere;
  }
</style>
