<!--
  The way between the places (docs/07#places): Home, All songs, the bands, Settings and Help. Beside the page; on a phone
  in a sheet of its own (NavSheet).
-->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { partVar } from '../../theme/partColor.ts';
  import { menuButton } from '../../menus/contextMenu.svelte.ts';
  import { bandMenu } from '../../menus/band.ts';
  import type { MenuItem } from '../../menus/menu.ts';
  import GearSix from '../../ui/icons/GearSix.svelte';
  import House from '../../ui/icons/House.svelte';
  import MusicNotes from '../../ui/icons/MusicNotes.svelte';
  import Plus from '../../ui/icons/Plus.svelte';
  import Question from '../../ui/icons/Question.svelte';

  /** `onpick`: something here was chosen (the sheet closes). `help`: what Help has, as lines of the sheet. */
  let { app, onpick, help }: { app: App; onpick?: () => void; help?: MenuItem[] } = $props();

  const band = $derived(app.band?.room);
  const pick = (run: () => void) => () => {
    onpick?.();
    run();
  };
  /** The song a band can start with: the one shown large, if it can be shared, else the latest that can. */
  const bandItems = () => {
    const can = (e = app.startEntry) => (e?.source === 'imported' && e.format === 'json' ? e : undefined);
    const song = can() ?? app.homeSongs('recent').find((e) => can(e));
    return bandMenu({ makeShared: (e) => pick(() => app.shared.start(e))(), join: pick(() => (app.shared.joinOpen = true)) }, song);
  };
</script>

<nav class="side" aria-label="Main">
  {#if !onpick}<img src="{import.meta.env.BASE_URL}favicon.svg" alt="" width="40" height="40" />{/if}
  <button class="ghost" class:here={app.page === 'home'} aria-current={app.page === 'home' ? 'page' : undefined} onclick={pick(() => app.go('home'))}
    ><House size={19} on={app.page === 'home'} /><span>Home</span></button
  >
  <button
    class="ghost"
    class:here={app.page === 'songs'}
    aria-current={app.page === 'songs' ? 'page' : undefined}
    onclick={pick(() => app.showSongs())}><MusicNotes size={19} on={app.page === 'songs'} /><span>All songs</span></button
  >
  <h2 id="{onpick ? 'sheet' : 'side'}-bands">Bands</h2>
  <div class="bands" role="group" aria-labelledby="{onpick ? 'sheet' : 'side'}-bands">
    {#each app.shared.rooms as b (b.room)}
      <button
        class="ghost"
        class:here={band === b.room}
        aria-current={band === b.room ? 'page' : undefined}
        title={b.members > 1 ? `${b.members} people` : undefined}
        onclick={pick(() => app.showBand(b.room))}
        ><span class="initial" style:background={b.color || `var(${partVar(null)})`} aria-hidden="true">{([...b.name][0] ?? '?').toUpperCase()}</span><span class="name">{b.name}</span
        ></button
      >
    {/each}
  </div>
  {#if onpick}
    <!-- A menu would lie under the sheet. -->
    {#each bandItems() as item, i (i)}
      {#if item.kind === 'action'}
        <button class="ghost" disabled={!!item.disabled} onclick={() => item.run()}><Plus size={17} /><span>{item.label}{item.disabled ? `: ${item.disabled}` : ''}</span></button>
      {/if}
    {/each}
  {:else}
    <button class="ghost" {@attach menuButton(app.contextMenu, 'Start or join a band', bandItems)}><Plus size={17} /><span>Start or join a band</span></button>
  {/if}
  <span class="gap"></span>
  <button
    class="ghost"
    class:here={app.page === 'settings'}
    aria-current={app.page === 'settings' ? 'page' : undefined}
    onclick={pick(() => (app.settingsOpen = true))}><GearSix size={19} on={app.page === 'settings'} /><span>Settings</span></button
  >
  {#if help}
    <h2 id="sheet-help">Help</h2>
    <div class="bands" role="group" aria-labelledby="sheet-help">
      {#each help as item, i (i)}
        {#if item.kind === 'action'}
          <button class="ghost" onclick={pick(() => item.run())}><Question size={19} /><span>{item.label}</span></button>
        {/if}
      {/each}
    </div>
  {:else}
    <button class="ghost" {@attach menuButton(app.contextMenu, 'Help', (m) => m.helpMenu(app))}><Question size={19} /><span>Help</span></button>
  {/if}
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
