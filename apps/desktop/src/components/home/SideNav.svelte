<!-- The way between the places (docs/07#places), beside the page: Home, All songs, the bands, Settings and Help. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { partVar } from '../../theme/partColor.ts';
  import { menuButton } from '../../menus/contextMenu.svelte.ts';
  import Plus from '../../ui/icons/Plus.svelte';
  import Question from '../../ui/icons/Question.svelte';
  import { PLACES, startOrJoin } from './places.ts';

  let { app }: { app: App } = $props();
</script>

{#snippet place(page: 'home' | 'songs' | 'settings')}
  {@const { name, icon: Icon, go } = PLACES[page]}
  {@const here = app.page === page}
  <button class="ghost" class:here aria-current={here ? 'page' : undefined} onclick={() => go(app)}><Icon size={19} on={here} /><span>{name}</span></button>
{/snippet}

<nav class="side" aria-label="Main">
  <img src="{import.meta.env.BASE_URL}favicon.svg" alt="" width="40" height="40" />
  {@render place('home')}
  {@render place('songs')}
  <h2 id="side-bands">Bands</h2>
  <div class="bands" role="group" aria-labelledby="side-bands">
    {#each app.shared.rooms as b (b.room)}
      {@const here = app.band?.room === b.room}
      <button class="ghost" class:here aria-current={here ? 'page' : undefined} title={b.members > 1 ? `${b.members} people` : undefined} onclick={() => app.showBand(b.room)}
        ><span class="initial" style:background={b.color || `var(${partVar(null)})`} aria-hidden="true">{([...b.name][0] ?? '?').toUpperCase()}</span><span class="name">{b.name}</span
        ></button
      >
    {/each}
  </div>
  <button class="ghost" {@attach menuButton(app.contextMenu, 'Start or join a band', () => startOrJoin(app))}><Plus size={17} /><span>Start or join a band</span></button>
  <span class="gap"></span>
  {@render place('settings')}
  <button class="ghost" {@attach menuButton(app.contextMenu, 'Help', (m) => m.helpMenu(app))}><Question size={19} /><span>Help</span></button>
</nav>

<style>
  .side {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-height: 0;
    padding: 14px 10px;
    overflow-y: auto;
  }
  img {
    margin: 4px 10px 18px;
  }
  button {
    display: flex;
    flex: none;
    align-items: center;
    gap: 11px;
    width: 100%;
    min-height: 38px;
    height: auto;
    padding: 0 10px;
    line-height: 1.2;
    text-align: left;
  }
  button :global(.icon) {
    flex: none;
    width: 19px;
  }
  button.here {
    background: var(--key);
    color: var(--ink);
    font-weight: 600;
  }
  .bands {
    display: grid;
    gap: 2px;
  }
  h2 {
    margin: 22px 11px 6px;
    color: var(--faint);
    font-size: 12.5px;
    font-weight: 600;
    line-height: 16px;
  }
  .initial {
    display: grid;
    flex: none;
    place-items: center;
    width: 19px;
    height: 19px;
    border-radius: 6px;
    color: var(--on-paint);
    font-size: 12px;
    font-weight: 700;
    line-height: 1;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .gap {
    flex: 1;
    min-height: 16px;
  }
  @media (pointer: coarse) {
    button {
      min-height: 44px;
    }
  }
</style>
