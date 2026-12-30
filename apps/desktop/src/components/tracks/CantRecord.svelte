<!-- Where Record is in the dock, when it can't start: why, and the button that does something about it. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import type { RecordSession } from '../../recording/session.svelte.ts';
  import Button from '../../ui/Button.svelte';

  let { app, rec }: { app: App; rec: RecordSession } = $props();

  type Way = { why: string; word?: string; run?: () => void };
  const retry = () => void rec.retryInput();
  const change = () => app.openRecording('input');

  function aboutInput(): Way {
    switch (rec.inputFault) {
      case 'permission':
        return { why: app.inBrowser ? 'The browser blocks the microphone. Allow it for this page.' : 'Windows blocks the microphone. Allow it in its settings.', word: 'Try again', run: retry };
      case 'deviceLost':
      case 'stalled':
        return { why: 'The input isn’t there. Plug it in, or use another one.', word: 'Change input', run: change };
      case 'busy':
        return { why: 'Another app is using the input. Close it there.', word: 'Try again', run: retry };
      default:
        return { why: 'The input can’t be opened.', word: 'Try again', run: retry };
    }
  }
  const way = $derived.by((): Way => {
    switch (rec.hindrance?.what) {
      case 'demo':
        return { why: 'A demo song can’t hold takes. A copy can.', word: 'Make a copy', run: () => void app.copyDemoToRecord() };
      case 'unsaved':
        return { why: 'The last take isn’t saved yet.', word: 'See the take', run: () => document.querySelector<HTMLElement>('[data-notice="take"] button.primary')?.focus() };
      case 'sounds':
        return { why: 'The sounds couldn’t be loaded.', word: app.soundsProblem.label, run: () => app.retrySounds() };
      case 'input':
        return aboutInput();
      case 'track':
        return { why: 'This song has no track to record on.' };
      default:
        return { why: 'This song couldn’t be opened.' };
    }
  });
</script>

<p title={rec.blocker}>{way.why}</p>
{#if way.word}<Button onclick={way.run}>{way.word}</Button>{/if}

<style>
  p {
    max-width: 176px;
    margin: 0;
    color: var(--dim);
    font-size: 13px;
    line-height: 1.35;
    text-align: right;
    text-wrap: balance;
  }
  @media (max-width: 1179px) {
    p {
      max-width: 148px;
    }
  }
</style>
