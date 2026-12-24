<!--
  The way between the places (docs/07#places): Home, All songs, the bands, Settings and Help. Beside the page; on a phone
  in a sheet of its own (NavSheet).
-->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { partVar } from '../../theme/partColor.ts';
  import { menuButton } from '../../menus/contextMenu.svelte.ts';
  import { bandMenu } from '../../menus/library.ts';
  import GearSix from '../../ui/icons/GearSix.svelte';
  import House from '../../ui/icons/House.svelte';
  import MusicNotes from '../../ui/icons/MusicNotes.svelte';
  import Plus from '../../ui/icons/Plus.svelte';
  import Question from '../../ui/icons/Question.svelte';

  /** `onpick`: something here was chosen (the sheet closes). */
  let { app, onpick }: { app: App; onpick?: () => void } = $props();

  const band = $derived(app.page === 'songs' && typeof app.songFilter === 'object' ? app.songFilter.room : null);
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
    class:here={app.page === 'songs' && !band}
    aria-current={app.page === 'songs' && !band ? 'page' : undefined}
    onclick={pick(() => app.showSongs())}><MusicNotes size={19} on={app.page === 'songs' && !band} /><span>All songs</span></button
  >
  <h2 id="{onpick ? 'sheet' : 'side'}-bands">Bands</h2>
  <div class="bands" role="group" aria-labelledby="{onpick ? 'sheet' : 'side'}-bands">
    {#each app.shared.rooms as b (b.room)}
      <button
        class="ghost"
        class:here={band === b.room}
        aria-current={band === b.room ? 'page' : undefined}
        title={b.members > 1 ? `${b.members} people` : undefined}
        onclick={pick(() => app.showSongs({ room: b.room }))}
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
  <button class="ghost" onclick={pick(() => (app.settingsOpen = true))}><GearSix size={19} /><span>Settings</span></button>
  <button class="ghost" onclick={pick(() => app.openHelp())}><Question size={19} /><span>Help</span></button>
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
    height: 38px;
    padding: 0 10px;
    text-align: left;
    white-space: nowrap;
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
</style>
