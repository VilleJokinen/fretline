<!-- The recording window's timing test: how late the input hears what is played, so that new takes start in time (docs/17). -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { PRODUCT_NAME } from '../../product.ts';
  import { isProblem } from '../../recording/messages.ts';
  import type { RecordSession } from '../../recording/session.svelte.ts';
  import Button from '../../ui/Button.svelte';
  import { signed } from './number.ts';

  let { app, rec, says }: { app: App; rec: RecordSession; says: string | null } = $props();

  const ms = (n: number) => `${signed(n, true)} ms`;
  const pending = $derived(rec.pendingCalibration);
</script>

<p>Ten clicks play, and {PRODUCT_NAME} measures how late this input hears them. New takes then start in time.</p>
<p class="dim">
  {#if rec.calibration && rec.calibration.device === rec.deviceKey}
    Measured {ms(rec.calibration.offsetMs)}, spread {rec.calibration.spreadMs.toFixed(1)} ms ({rec.calibration.used} of {rec.calibration.total} clicks).
  {:else if rec.storedCalibration && rec.storedCalibration.offsetMs === rec.defaultOffset}
    New takes start at {ms(rec.defaultOffset)}, tested {new Date(rec.storedCalibration.at).toLocaleDateString()}.
  {:else}
    New takes start at {ms(rec.defaultOffset)}{rec.storedCalibration ? '' : ', not tested yet'}.
  {/if}
</p>
<div class="row">
  <Button
    kind={pending ? 'quiet' : 'main'}
    busy={rec.calibrating}
    busyWord="Testing"
    disabled={!rec.calibrating && !!rec.calibrateBlocker}
    onclick={() => void rec.calibrate()}>Test timing</Button
  >
  {#if pending}
    <Button kind="main" onclick={() => rec.applyCalibration()}>Use {ms(pending.offsetMs)}</Button>
    <Button kind="plain" onclick={() => rec.dismissCalibration()}>Keep {ms(rec.defaultOffset)}</Button>
  {/if}
</div>
{#if rec.calibrateBlocker && !rec.calibrating}<p class="warn">{rec.calibrateBlocker}</p>{/if}
<p role="status" class:warn={!!says && isProblem(says)}>{says ?? ''}</p>
<details>
  <summary>How to do it</summary>
  <ol>
    <li>Play {PRODUCT_NAME} through the same interface you record with (it’s the Windows output device), at a normal volume.</li>
    <li>Connect the interface’s output to its input with a cable. No cable: hold the headphones against the guitar’s pickup, guitar volume up.</li>
    <li>Press Test timing and keep quiet for 6 seconds while 10 clicks play.</li>
    <li>Run it twice: the two results should agree within 1 ms. A spread over 2 ms means the path is noisy; a cable fixes that.</li>
  </ol>
  <p>Each take’s own timing can still be changed. Test again after changing the interface’s buffer size or sample rate.</p>
</details>
{#if app.inBrowser}
  <p class="dim-small" data-testid="browser-recording-note">
    In the browser, recording goes through the browser’s own audio path: expect more delay than the desktop app (the timing test takes care of it),
    and no choice of audio driver or buffer size. On a Mac, the input and its sample rate are set in Audio MIDI Setup.
  </p>
{/if}

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  [role='status']:empty {
    display: none;
  }
  details {
    color: var(--dim);
  }
  summary {
    width: fit-content;
    color: var(--ink);
    cursor: pointer;
  }
  ol {
    display: grid;
    gap: 6px;
    padding: 8px 0 8px 20px;
  }
</style>
