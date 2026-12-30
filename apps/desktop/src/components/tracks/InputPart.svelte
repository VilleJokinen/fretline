<!-- The recording window's first part: what is recorded from, how loud it is, and what the next take does. Settings has it without the take (`next`). -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { CLIP } from '../../recording/inputTest.ts';
  import type { RecordSession } from '../../recording/session.svelte.ts';
  import Button from '../../ui/Button.svelte';
  import Select from '../../ui/Select.svelte';
  import Switch from '../../ui/Switch.svelte';
  import { dbOf, dbText, inputName, share } from './level.ts';
  import LevelMeter from './LevelMeter.svelte';

  let { app, rec, next = true }: { app: App; rec: RecordSession; next?: boolean } = $props();

  const busy = $derived(rec.status !== 'idle');
  const saved = $derived(app.settings.recording);
  const count = $derived(rec.input?.channels ?? 0);
  const channel = $derived(saved.channel);
  const perInput = $derived(rec.level.channels ?? []);
  const systemInput = $derived(rec.devices.find((d) => d.isDefault)?.name);

  // Seconds left in the current test step, refreshed with the meter.
  const left = $derived.by(() => {
    void rec.level;
    const t = rec.inputTest;
    return t && t.step !== 'done' ? Math.max(0, Math.ceil((t.endsAt - performance.now()) / 1000)) : 0;
  });

  const range = $derived(rec.punchRange);
  const active = $derived(rec.armed >= 0 ? rec.activeOf(rec.armed) : null);
</script>

<section>
  <Select
    label="Input"
    value={saved.device ?? ''}
    disabled={busy}
    onfocus={() => void rec.refreshDevices()}
    onchange={(id) => void rec.setDevice(id || null)}
  >
    <option value="">System default{systemInput ? ` (${systemInput})` : ''}</option>
    {#each rec.devices as d (d.id)}<option value={d.id}>{d.name}</option>{/each}
    {#if saved.device && !rec.devices.some((d) => d.id === saved.device)}
      <option value={saved.device}>{saved.deviceName ?? 'Saved input'} (not connected)</option>
    {/if}
  </Select>
  <Select label="Channel" value={String(channel)} disabled={busy} onchange={(to) => void rec.setChannel(to === 'mix' ? 'mix' : Number(to))}>
    <option value="mix">{count === 1 ? 'Input 1' : 'All inputs mixed'}</option>
    {#if count > 1}
      {#each Array.from({ length: Math.min(count, 64) }, (_, i) => i + 1) as n (n)}<option value={String(n)}>{inputName(n, count)}</option>{/each}
    {/if}
    {#if channel !== 'mix' && channel > Math.max(count, 1)}<option value={String(channel)}>Input {channel} (not on this device)</option>{/if}
  </Select>
  {#if rec.input}<p class="dim-small">{(rec.input.sampleRate / 1000).toFixed(1)} kHz, {rec.input.channels} channel{rec.input.channels === 1 ? '' : 's'}</p>{/if}
  <LevelMeter {rec} full />
  {#if count > 1 && perInput.length > 1}
    <div class="inputs" role="group" aria-label="Level of each input">
      {#each perInput as p, i (i)}
        <button
          class="in"
          class:picked={channel === i + 1}
          class:hot={p >= CLIP}
          disabled={busy}
          onclick={() => void rec.setChannel(i + 1)}
          title="Record from {inputName(i + 1, count)}"
          aria-label="Record from {inputName(i + 1, count)}, level {dbText(dbOf(p))} dB"
        >
          <span class="vbar"><span style:height="{share(dbOf(p)) * 100}%"></span></span>
          {i + 1}
        </button>
      {/each}
    </div>
  {/if}
  {#if rec.inputError}<p class="warn" role="alert">{rec.inputError}{#if rec.reconnecting}{' '}Trying again…{/if}</p>{/if}
  {#each rec.inputNotes as note (note)}<p class="warn">{note}</p>{/each}
  <div class="test" aria-live="polite">
    {#if rec.inputTest === null}
      <Button disabled={busy || !rec.input || rec.calibrating} onclick={() => rec.testInput()}>Test your input</Button>
      <span class="dim-small">7 seconds: is the guitar heard, and loud enough?</span>
    {:else if rec.inputTest.step === 'quiet'}
      <p><strong>1/2 Don’t play</strong>: listening to the noise… {left} s</p>
      <Button kind="plain" onclick={() => rec.cancelTest()}>Cancel</Button>
    {:else if rec.inputTest.step === 'play'}
      <p><strong>2/2 Play hard now</strong>: strum and pick as loud as you ever will… {left} s</p>
      <Button kind="plain" onclick={() => rec.cancelTest()}>Cancel</Button>
    {:else if rec.inputTest.step === 'done'}
      {@const r = rec.inputTest.result}
      <p class="result" data-testid="input-test-result"><strong>{r.title}</strong> {r.detail}</p>
      {#if r.suggest}<Button onclick={() => void rec.setChannel(r.suggest!)}>Use input {r.suggest}</Button>{/if}
      <Button kind="plain" onclick={() => rec.testInput()}>Test again</Button>
      <Button kind="plain" onclick={() => rec.cancelTest()}>Done</Button>
    {/if}
  </div>
</section>

{#if next}
<section class="next">
  <h3>The next take</h3>
  <Select label="Track" value={String(rec.armed)} disabled={busy} onchange={(to) => (rec.armed = Number(to))}>
    {#each app.mixer as t (t.index)}<option value={String(t.index)}>{t.name}{rec.activeOf(t.index) ? ', has a take' : ''}</option>{/each}
  </Select>
  <Switch bind:checked={() => rec.punch, (on) => (rec.punch = on)} disabled={busy || !range}>Record only the loop{range ? `, bars ${range.first + 1}–${range.last + 1}` : ''}</Switch>
  <p class="dim-small">
    {#if !range}
      To record a few bars again, set a loop first.
    {:else if active}
      A new take is made from {active.name}, with those bars replaced.
    {:else}
      Just those bars are recorded.
    {/if}
    {#if rec.punch && range}
      Recording starts a bar before and ends a bar after.
    {:else}
      Otherwise it goes from the cursor{app.settings.practice.countIn ? ', after the count-in' : ''}, at 100 % speed.
    {/if}
  </p>
  {#if !busy && rec.blocker && rec.blocker !== rec.inputError}<p class="warn">{rec.blocker}</p>{/if}
</section>
{/if}

<style>
  section {
    display: grid;
    gap: 12px;
  }
  .next {
    padding-top: 16px;
    border-top: 1px solid var(--line);
  }
  .inputs {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .in {
    display: grid;
    justify-items: center;
    gap: 2px;
    min-width: 28px;
    padding: 4px;
    border-radius: 8px;
    background: none;
    color: var(--dim);
    font-size: 12.5px;
  }
  .in.picked {
    background: var(--key2);
    color: var(--ink);
  }
  .vbar {
    display: flex;
    align-items: flex-end;
    width: 8px;
    height: 28px;
    border-radius: 3px;
    background: var(--trough);
    overflow: hidden;
  }
  .vbar span {
    width: 100%;
    background: var(--ink);
  }
  .hot .vbar span {
    background: var(--danger);
  }
  .test {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    min-height: 36px;
  }
  .test p {
    flex: 1;
  }
  .test .result {
    flex: 1 0 100%;
  }
</style>
