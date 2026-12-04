<script lang="ts">
  import type { App } from '../app.svelte.ts';

  let { app }: { app: App } = $props();
</script>

<footer class="mixer">
  {#each app.mixer as t, i (t.index)}
    <div class="strip" class:muted={t.mute || (app.myPartMuted && t.mine)}>
      <span class="name" title={t.name}>{i < 8 ? `${i + 1} ` : ''}{t.name}</span>
      <button class="tiny" class:on={t.solo} onclick={() => app.toggleSolo(i)} title="Solo ({i + 1})">S</button>
      <button class="tiny" class:on={t.mute} onclick={() => app.toggleMute(i)} title="Mute (Shift+{i + 1})">M</button>
      <button class="tiny" class:on={t.mine} onclick={() => app.updateTrack(i, { mine: !t.mine })} title="My part: muted by P">★</button>
      <button class="tiny" class:on={t.shown} onclick={() => app.updateTrack(i, { shown: !t.shown })} title="Show in score">Tab</button>
      <input
        type="range"
        min="0"
        max="1.5"
        step="0.05"
        value={t.volume}
        oninput={(e) => app.updateTrack(i, { volume: Number(e.currentTarget.value) })}
        aria-label="{t.name} volume"
      />
    </div>
  {/each}
</footer>

<style>
  .mixer {
    display: flex;
    gap: 6px;
    padding: 6px 10px;
    background: var(--surface);
    border-top: 1px solid var(--border);
    overflow-x: auto;
  }
  .strip {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 8px;
    border-radius: 6px;
    background: var(--surface2);
    flex: none;
  }
  .strip.muted .name {
    color: var(--text-dim);
    text-decoration: line-through;
  }
  .name {
    max-width: 140px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    margin-right: 4px;
  }
  .tiny {
    padding: 2px 6px;
    font-size: 12px;
    min-width: 24px;
  }
  input[type='range'] {
    width: 80px;
  }
</style>
