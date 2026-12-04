<script lang="ts">
  import type { App } from '../app.svelte.ts';

  let { app }: { app: App } = $props();
</script>

<footer class="mixer" aria-label="Mixer">
  {#each app.mixer as t, i (t.index)}
    <div class="strip" class:muted={t.mute || (app.myPartMuted && t.mine)}>
      <span class="name" title={t.name}>{i < 8 ? `${i + 1} ` : ''}{t.name}</span>
      <button class="tiny" class:on={t.solo} aria-pressed={t.solo} onclick={() => app.toggleSolo(i)} title="Solo ({i + 1})" aria-label="Solo {t.name}">S</button>
      <button class="tiny" class:on={t.mute} aria-pressed={t.mute} onclick={() => app.toggleMute(i)} title="Mute (Shift+{i + 1})" aria-label="Mute {t.name}">M</button>
      <button
        class="tiny"
        class:on={t.mine}
        aria-pressed={t.mine}
        onclick={() => app.updateTrack(i, { mine: !t.mine })}
        title="My part: muted by P"
        aria-label="{t.name} is my part">★</button
      >
      <button
        class="tiny"
        class:on={t.shown}
        aria-pressed={t.shown}
        onclick={() => app.updateTrack(i, { shown: !t.shown })}
        title="Show in score"
        aria-label="Show {t.name} in score">Tab</button
      >
      <input
        type="range"
        min="0"
        max="1.5"
        step="0.05"
        value={t.volume}
        oninput={(e) => app.updateTrack(i, { volume: Number(e.currentTarget.value) })}
        aria-label="{t.name} volume"
        aria-valuetext="{Math.round(t.volume * 100)} %"
        title="Volume {Math.round(t.volume * 100)} %"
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
