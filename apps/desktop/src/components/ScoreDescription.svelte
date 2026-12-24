<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { barNotes, tuningWords } from '../player/describe.ts';
  import { sectionLabel } from '../player/timeline.ts';

  // Read on demand (the score points at it), never announced: it changes with every bar.
  let { app, id }: { app: App; id: string } = $props();

  const shown = $derived(app.mixer.find((m) => m.shown && !m.isPercussion) ?? app.mixer.find((m) => m.shown));
  const tuning = $derived.by(() => {
    void app.score;
    return shown && !shown.isPercussion ? (app.player?.trackTuning(shown.index) ?? []) : [];
  });
  // Not while editing: the editor says what is under the caret, and rereading a long song on every
  // keystroke would slow typing.
  const notes = $derived.by(() => {
    void app.score;
    return shown && !app.editing ? (app.player?.noteTrack(shown.index) ?? null) : null;
  });
  const text = $derived.by(() => {
    const bars = app.timeline?.bars;
    const bar = bars?.[app.bar];
    if (!app.score || !bars || !bar) return 'No song is open.';
    const section = sectionLabel(app.timeline!, bar.sectionIndex);
    const parts = [app.score.title || app.current?.title || 'Untitled'];
    if (shown) parts.push(`Track: ${shown.name}${tuning.length ? `, tuned ${tuningWords(tuning)}` : ''}`);
    parts.push(`Bar ${app.bar + 1} of ${bars.length}${section ? `, section ${section}` : ''}`);
    if (notes) parts.push(`Notes in this bar: ${barNotes(notes.beats, bar.startMs, bar.endMs) || 'none'}`);
    return `${parts.join('. ')}.`;
  });
</script>

<p {id} class="sr-only">{text}</p>
