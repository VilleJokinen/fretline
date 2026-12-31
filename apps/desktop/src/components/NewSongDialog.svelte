<script lang="ts">
  import { BASS_FOR_GUITAR, BASS_TUNINGS, bassPresetFor, bassPresetNames, GUITAR_TUNINGS, NEW_SONG_LIMITS } from '@fretline/song-core';
  import { untrack } from 'svelte';
  import { focusScore } from '../platform/focus.ts';
  import type { App } from '../app.svelte.ts';
  import Button from '../ui/Button.svelte';
  import ChoiceBar from '../ui/ChoiceBar.svelte';
  import Field from '../ui/Field.svelte';
  import Named from '../ui/Named.svelte';
  import NumberField from '../ui/NumberField.svelte';
  import Select from '../ui/Select.svelte';
  import Window from '../ui/Window.svelte';
  import EmptyTab from './EmptyTab.svelte';
  import { stringCounts } from './tuningNames.ts';

  let { app }: { app: App } = $props();
  let win: Window;

  const TIME_SIGNATURES: [number, number][] = [
    [4, 4],
    [3, 4],
    [2, 4],
    [5, 4],
    [6, 8],
    [7, 8],
    [12, 8],
  ];

  let title = $state('');
  let kind = $state<'guitar' | 'bass'>('guitar');
  let tuning = $state('Standard E');
  let tempo = $state(120);
  let ts = $state('4/4');
  let bars = $state(16);

  const tunings = $derived(kind === 'bass' ? BASS_TUNINGS : GUITAR_TUNINGS);
  const strings = $derived(tunings[tuning]?.length ?? (kind === 'bass' ? 4 : 6));
  const tuningNames = $derived(
    kind === 'bass' ? bassPresetNames(strings === 5 ? 5 : 4) : Object.keys(GUITAR_TUNINGS).filter((n) => GUITAR_TUNINGS[n]!.length === strings),
  );
  const meter = $derived(ts.split('/').map(Number) as [number, number]);

  function setStrings(n: number) {
    if (n === strings) return;
    tuning = kind === 'bass' ? bassPresetFor(tuning, n as 4 | 5) : Object.keys(GUITAR_TUNINGS).find((name) => GUITAR_TUNINGS[name]!.length === n)!;
  }

  $effect.pre(() => {
    if (!app.newSongOpen) return;
    untrack(() => {
      // Start from the tuning Claude is told to use, so new songs match the player's guitar.
      const g = app.settings.claude.defaultTuning;
      tuning = kind === 'bass' ? (BASS_FOR_GUITAR[g] ?? 'Standard') : g in GUITAR_TUNINGS ? g : 'Standard E';
    });
  });

  function setKind(k: 'guitar' | 'bass') {
    if (k === kind) return;
    tuning = k === 'bass' ? (BASS_FOR_GUITAR[tuning] ?? 'Standard') : (Object.entries(BASS_FOR_GUITAR).find(([, b]) => b === tuning)?.[0] ?? 'Standard E');
    kind = k;
  }

  function create(e: SubmitEvent) {
    e.preventDefault();
    void app.createSong({ title, kind, tuning: tunings[tuning] ?? Object.values(tunings)[0]!, tempo, timeSignature: meter, bars });
    title = '';
    // Not back on the + button, which Enter would press again: on to the score.
    win.close();
    focusScore();
  }
</script>

<Window bind:this={win} title="New song" open={app.newSongOpen} width={520} onclose={() => (app.newSongOpen = false)}>
  <form id="new-song" onsubmit={create}>
    <!-- svelte-ignore a11y_autofocus -->
    <Field label="Name" bind:value={title} placeholder="Untitled" maxlength={120} autocomplete="off" autofocus />
    <div class="row">
      <Named label="Instrument">
        {#snippet children(id)}
          <ChoiceBar
            labelledby={id}
            options={[
              { value: 'guitar', label: 'Guitar' },
              { value: 'bass', label: 'Bass' },
            ]}
            bind:value={() => kind, setKind}
          />
        {/snippet}
      </Named>
      <Named label="Strings">
        {#snippet children(id)}
          <ChoiceBar labelledby={id} options={stringCounts(tunings).map((n) => ({ value: n, label: String(n) }))} bind:value={() => strings, setStrings} />
        {/snippet}
      </Named>
      <div class="tuning"><Select label="Tuning" bind:value={tuning} options={tuningNames.map((n) => ({ value: n, label: n }))} /></div>
    </div>
    <div class="row">
      <Named label="Speed">
        <NumberField label="Speed" value={tempo} unit="BPM" steps width={150} {...NEW_SONG_LIMITS.tempo} onchange={(n) => (tempo = n)} />
      </Named>
      <div class="meters"><Select label="Meter" bind:value={ts} options={TIME_SIGNATURES.map((m) => ({ value: m.join('/'), label: m.join('/') }))} /></div>
      <Named label="Bars">
        <NumberField label="Bars" value={bars} steps width={116} {...NEW_SONG_LIMITS.bars} onchange={(n) => (bars = n)} />
      </Named>
    </div>
    <!-- The window itself is there from soon after the start. -->
    {#if app.newSongOpen}<EmptyTab tuning={tunings[tuning] ?? []} {meter} {tempo} {bars} />{/if}
    <p>It opens in Edit. Drums and more parts come from Tracks and tuning{app.claude ? ', or ask Claude to write them' : ''}.</p>
  </form>
  {#snippet buttons()}
    <Button data-moves kind="plain" onclick={() => (app.newSongOpen = false)}>Cancel</Button>
    <Button kind="main" type="submit" form="new-song">Create song</Button>
  {/snippet}
</Window>

<style>
  form {
    display: grid;
    gap: 14px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 14px 16px;
  }
  .tuning {
    flex: 1 1 170px;
  }
  .meters {
    flex: 1 1 90px;
  }
  p {
    margin: 0;
    color: var(--dim);
    font-size: 13.5px;
  }
</style>
