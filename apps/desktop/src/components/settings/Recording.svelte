<!-- Settings → Recording: the input and when it hears you, and where what you export goes. The input is only open in its parts. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { PRODUCT_NAME } from '../../product.ts';
  import Button from '../../ui/Button.svelte';
  import Notice from '../../ui/Notice.svelte';
  import Select from '../../ui/Select.svelte';
  import InputPart from '../tracks/InputPart.svelte';
  import { signed } from '../tracks/number.ts';
  import TimingPart from '../tracks/TimingPart.svelte';
  import Group from './Group.svelte';
  import OpenInput from './OpenInput.svelte';
  import PartButton from './PartButton.svelte';
  import Picture from './Picture.svelte';
  import Row from './Row.svelte';
  import { view } from './view.svelte.ts';

  let { app }: { app: App } = $props();
  const rec = $derived(app.rec);
  const saved = $derived(app.settings.recording);
  const folder = $derived(saved.exportFolder);
  const offset = $derived(app.settings.audio.latencyOffsetMs);
  const channel = $derived(saved.channel === 'mix' ? '' : `, input ${saved.channel}`);

  $effect(() => void rec?.loadDefaultExportFolder());
  const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

  // What the timing test says, but not what was said before.
  let before = $state<string | null>(null);
  $effect.pre(() => {
    if (view.part !== 'recording/timing') before = rec?.message ?? null;
  });
  const says = $derived(rec?.message && rec.message !== before ? rec.message : null);
</script>

{#if view.part === 'recording/input' && rec}
  <OpenInput {app} {rec}><InputPart {app} {rec} next={false} /></OpenInput>
{:else if view.part === 'recording/timing' && rec}
  <OpenInput {app} {rec}><TimingPart {app} {rec} {says} /></OpenInput>
{:else if view.part === 'recording/picture'}
  <Picture {app} />
{:else}
  <Group title="Your guitar">
    {#if rec}
      <Row title="Input" sub="{saved.device ? (saved.deviceName ?? 'Saved input') : 'System default'}{channel}">
        {#snippet children(ids)}<PartButton part="recording/input" describedby={ids.sub}>Change or test</PartButton>{/snippet}
      </Row>
      <Row title="Timing" sub="New takes start at {signed(rec.defaultOffset, true)} ms{rec.storedCalibration ? '' : ', not tested yet'}">
        {#snippet children(ids)}<PartButton part="recording/timing" describedby={ids.sub}>Test timing</PartButton>{/snippet}
      </Row>
    {:else}
      <Notice title="This browser can’t record here">
        Recording needs microphone access, which browsers give only to https pages, and a recent Chrome, Edge, Firefox or Safari.
      </Notice>
    {/if}
  </Group>
  <Group title="What you hear and see">
    <Row title="Sound and picture" sub={offset ? `The tab is ${signed(offset)} ms from what your audio device reports` : 'Only if the cursor and the sound aren’t together'}>
      {#snippet children(ids)}<PartButton part="recording/picture" describedby={ids.sub}>Line them up</PartButton>{/snippet}
    </Row>
  </Group>
  {#if rec && (rec.canPickFolder || rec.canFlac)}
    <Group title="Export">
      {#if rec.canPickFolder}
        <Row title="Export folder" sub={folder ?? `${capital(rec.defaultExportFolder ?? `Downloads\\${PRODUCT_NAME}`)} (default)`} wide>
          {#if folder}<Button kind="plain" onclick={() => rec.resetExportFolder()}>Reset</Button>{/if}
          <Button onclick={() => void rec.chooseExportFolder()}>Choose</Button>
        </Row>
      {/if}
      {#if rec.canFlac}
        <Row title="Export format" sub="FLAC loses nothing and is about half the size. WAV opens everywhere." wide>
          {#snippet children(ids)}
            <Select
              aria-labelledby={ids.title}
              value={saved.exportFormat}
              options={[
                { value: 'wav', label: 'WAV (24-bit)' },
                { value: 'flac', label: 'FLAC (24-bit)' },
              ]}
              onchange={(format) => app.updateSettings((s) => (s.recording.exportFormat = format))}
            />
          {/snippet}
        </Row>
      {/if}
    </Group>
  {/if}
{/if}
