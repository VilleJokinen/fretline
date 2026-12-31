<!-- The bands on a phone, each a row to its page, and the ways to start or join one. Without a band: what a band is for. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { partVar } from '../../theme/partColor.ts';
  import Button from '../../ui/Button.svelte';
  import CaretRight from '../../ui/icons/CaretRight.svelte';
  import { startOrJoin } from '../home/places.ts';
  import Lazy from '../Lazy.svelte';
  import { notices } from '../onDemand.ts';
  import PageTop from './PageTop.svelte';

  let { app }: { app: App } = $props();

  const bands = $derived(app.shared.rooms);
  const counted = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
  const songs = (room: string) => app.shared.list.filter((s) => s.room === room).length;
  // Joining first: that is what most people have a phone in their hand for.
  const ways = $derived(startOrJoin(app).reverse());
</script>

<PageTop title="Bands" />
<Lazy when later load={notices} props={{ app }} />
{#if bands.length}
  <ul>
    {#each bands as b (b.room)}
      <li>
        <button class="ghost" onclick={() => app.showBand(b.room)}>
          <span class="initial" style:background={b.color || `var(${partVar(null)})`} aria-hidden="true">{([...b.name][0] ?? '?').toUpperCase()}</span>
          <span class="what"
            ><strong>{b.name}</strong><small>{b.members > 1 ? `${b.members} people, ` : ''}{counted(songs(b.room), 'song', 'songs')}</small></span
          >
          <CaretRight size={16} />
        </button>
      </li>
    {/each}
  </ul>
{:else}
  <p>Play the same songs as your band: everyone hears the others’ takes and leaves notes on bars. Your bands go here. Joining one is free.</p>
{/if}
<div class="ways">
  {#each ways as item, i (i)}
    {#if item.kind === 'action'}
      <Button kind={!bands.length && !i ? 'main' : 'quiet'} size="large" disabled={!!item.disabled} onclick={() => item.run()}
        >{item.label}{item.disabled ? `: ${item.disabled}` : ''}</Button
      >
    {/if}
  {/each}
</div>

<style>
  ul {
    margin: 0 -10px;
    padding: 0;
    list-style: none;
  }
  li button {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 68px;
    padding: 8px 10px;
    text-align: left;
  }
  .initial {
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 12px;
    color: var(--on-paint);
    font-size: 17px;
    font-weight: 700;
  }
  .what {
    display: grid;
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  strong {
    color: var(--ink);
    font-size: 15px;
    font-weight: 600;
    line-height: 1.3;
  }
  small {
    font-size: 13.5px;
  }
  p {
    margin: 0;
    color: var(--dim);
  }
  .ways {
    display: grid;
    gap: 8px;
    margin-top: 16px;
  }
  .ways > :global(button) {
    height: auto;
    min-height: 50px;
    padding: 8px 14px;
    white-space: normal;
  }
</style>
