<script lang="ts">
  import { untrack } from 'svelte';
  import type { App } from '../app.svelte.ts';

  // Says what changed, for screen readers: the things a key press or the recorder does without moving
  // the focus. One short line per change, and nothing when a song opens.
  let { app }: { app: App } = $props();

  let message = $state('');
  const say = (text: string) => (message = text);

  /** Run `changed` when `read` gives something new within the same song. */
  function watch<T>(read: () => T, changed: (now: T, before: T) => void) {
    let song: string | undefined;
    let before: T;
    let first = true;
    $effect(() => {
      const now = read();
      const id = app.current?.id;
      untrack(() => {
        if (!first && id === song && now !== before) changed(now, before);
        first = false;
        song = id;
        before = now;
      });
    });
  }

  watch(
    () => app.playing,
    (playing) => say(playing ? 'Playing' : 'Playback stopped'),
  );
  watch(
    () => !!app.loop?.enabled,
    (on) => say(on ? 'Loop on' : 'Loop off'),
  );
  watch(
    () => Math.round(app.speed * 100),
    // The speed trainer raises it by itself every pass; that would talk over the music.
    (speed) => !app.trainer && say(`Speed ${speed} %`),
  );
  watch(
    () => app.rec?.status ?? 'idle',
    (now, before) => {
      if (now === 'recording') say('Recording');
      else if (now === 'saving') say('Saving take');
      else if (now === 'idle' && (before === 'recording' || before === 'saving')) say('Recording stopped');
    },
  );
  // After a failure the next edit reads "pending" and "saving": only "saved" means it got through.
  let unsaved: string | undefined;
  watch(
    () => app.saveStatus,
    (status) => {
      const id = app.current?.id;
      if (status === 'failed') {
        unsaved = id;
        say('Changes not saved');
      } else if (status === 'saved' && unsaved === id) {
        unsaved = undefined;
        say('Changes saved');
      }
    },
  );
</script>

<div class="sr-only" aria-live="polite" aria-atomic="true" data-testid="announcer">{message}</div>
