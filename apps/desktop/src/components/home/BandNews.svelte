<!-- The latest changes in the band whose songs were used last. Not there without a band, or before anything is known. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { agoInWords } from '../../shared/activity.ts';
  import { partVar } from '../../theme/partColor.ts';
  import Avatar from '../../ui/Avatar.svelte';
  import { everyMinute } from './minute.svelte.ts';

  let { app }: { app: App } = $props();

  const SHOWN = 3;
  const band = $derived(app.lastBand);
  const people = $derived(band ? app.shared.peopleIn(band) : []);
  const news = $derived(band ? app.shared.changes(band.room).slice(0, SHOWN) : []);
  const time = everyMinute();
  function open(id: string) {
    const song = app.entries.find((e) => e.id === id);
    if (song) void app.openSong(song);
  }
</script>

{#if band && news.length}
  <section aria-labelledby="band-news">
    <h2 id="band-news"><button class="ghost" onclick={() => app.showBand(band.room)}>{band.name}</button></h2>
    <ul>
      {#each news as n (n.id)}
        <li>
          <button class="ghost" onclick={() => open(n.id)}>
            <Avatar name={n.who === 'You' ? app.settings.profile.name || 'You' : n.who} color={people.find((p) => p.id === n.by)?.color ?? `var(${partVar(null)})`} said />
            <span class="what"><span><strong>{n.who}</strong> changed <strong>{n.title}</strong></span>{' '}<span class="when">{agoInWords(n.at, time.now)}</span></span>
          </button>
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  h2 {
    display: flex;
    margin: 0 0 8px;
    font-size: 17px;
    line-height: 1.88;
  }
  h2 button {
    max-width: calc(100% + 16px);
    height: auto;
    margin: 0 -8px;
    padding: 0 7px;
    overflow: hidden;
    color: var(--ink);
    font: inherit;
    font-weight: 700;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li button {
    /* Its colours under the pointer are its own: the time stays dim. */
    --second: var(--dim);
    display: flex;
    align-items: flex-start;
    gap: 11px;
    width: calc(100% + 16px);
    margin: 0 -8px;
    padding: 8.5px 8px;
    color: var(--ink);
    font-size: 13.5px;
    line-height: 1.35;
    text-align: left;
  }
  .what {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  strong {
    font-weight: 600;
  }
  .when {
    display: block;
    color: var(--second);
    font-size: 13px;
  }
</style>
