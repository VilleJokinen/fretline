<!-- Which bars are looped. Without a loop it starts with the part the song is in; the first change loops it. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { sectionLabel } from '../../player/timeline.ts';
  import Button from '../../ui/Button.svelte';
  import NumberField from '../../ui/NumberField.svelte';
  import Popup from '../../ui/Popup.svelte';
  import Switch from '../../ui/Switch.svelte';

  let { app, opener, onclose }: { app: App; opener?: HTMLElement; onclose: () => void } = $props();

  const tl = $derived(app.timeline);
  const last = $derived((tl?.bars.length ?? 1) - 1);
  /** The part the loop starts in, or else the one the song is in. */
  const part = $derived(tl?.bars[app.loop?.firstBar ?? app.bar]?.sectionIndex ?? -1);
  const range = $derived.by(() => {
    if (app.loop) return app.loop;
    const s = tl?.sections[part];
    return s ? { firstBar: s.firstBar, lastBar: s.firstBar + s.repeatBars - 1 } : { firstBar: app.bar, lastBar: app.bar };
  });
  // The other end moves along when they would pass each other.
  const from = (bar: number) => app.setLoop(bar, Math.max(bar, range.lastBar), true);
  const to = (bar: number) => app.setLoop(Math.min(bar, range.firstBar), bar, true);
</script>

<Popup title="Loop" {opener} {onclose} width={320}>
  {#snippet head()}
    <Switch aria-label="Loop" checked={!!app.loop?.enabled} onchange={(on) => app.setLoop(range.firstBar, range.lastBar, on)} />
  {/snippet}
  <div class="bars">
    <NumberField label="From bar" steps width={112} min={1} max={last + 1} value={range.firstBar + 1} onchange={(n) => from(n - 1)} />
    <span class="bars">
      <span class="dim">to bar</span>
      <NumberField label="To bar" steps width={112} min={1} max={last + 1} value={range.lastBar + 1} onchange={(n) => to(n - 1)} />
    </span>
  </div>
  <div class="ways">
    {#if tl && part >= 0}<Button size="small" onclick={() => app.loopSection(part, true)}>Whole {sectionLabel(tl, part)}</Button>{/if}
    <Button size="small" disabled={!app.loop} onclick={() => app.clearLoop()}>Clear loop</Button>
  </div>
  <Switch checked={app.countsEachPass} onchange={(on) => app.setCountsEachPass(on)}>Count in before each pass</Switch>
</Popup>

<style>
  .bars {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .dim {
    color: var(--dim);
    white-space: nowrap;
  }
  .ways {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 12px 0 14px;
  }
</style>
