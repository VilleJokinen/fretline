<!-- The one context menu (docs/23). Opens from a trigger (right-click, Menu key, long press); this only renders it.
     Submenus replace the list with a "Back" row, which also works with touch and a screen reader. -->
<script lang="ts">
  import { tick } from 'svelte';
  import type { ContextMenuState } from '../menus/contextMenu.svelte.ts';
  import { clampPosition, hangFrom, step, typeahead, type MenuItem } from '../menus/menu.ts';
  import MenuItemRow from '../ui/MenuItem.svelte';
  import CaretLeft from '../ui/icons/CaretLeft.svelte';
  import CaretRight from '../ui/icons/CaretRight.svelte';

  let { menu }: { menu: ContextMenuState } = $props();

  const cur = $derived(menu.current);
  /** Open submenus, outermost first. */
  let stack = $state.raw<{ label: string; items: MenuItem[] }[]>([]);
  const level = $derived(stack.at(-1));
  const items = $derived(level?.items ?? cur?.items ?? []);
  const label = $derived(level?.label ?? cur?.label ?? 'Menu');
  let root = $state<HTMLDivElement>();
  let pos = $state({ left: 0, top: 0 });
  let typed = '';
  let typedAt = 0;

  // A new menu starts at its top level.
  $effect(() => {
    void cur;
    stack = [];
  });

  const buttons = () => [...(root?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ?? [])];
  /** Index in `items` of a rendered row. */
  const focusAt = (i: number) => root?.querySelector<HTMLButtonElement>(`[data-i="${i}"]`)?.focus();

  // Place and focus after render, and again when the level changes (its size differs).
  $effect(() => {
    void items;
    if (!cur || !root) return;
    void tick().then(() => {
      if (!root || !cur) return;
      const r = root.getBoundingClientRect();
      pos = cur.box
        ? hangFrom(cur.box, r.width, r.height, window.innerWidth, window.innerHeight)
        : clampPosition(cur.x, cur.y, r.width, r.height, window.innerWidth, window.innerHeight);
      focusAt(step(items, -1, 1));
    });
  });

  function activate(item: MenuItem) {
    if (item.kind === 'separator') return;
    if (item.kind === 'submenu') {
      stack = [...stack, { label: item.label, items: item.items }];
      return;
    }
    if (item.disabled) return;
    const opener = cur?.opener;
    menu.close(false);
    // Back to where the user was before the action runs: a dialog it opens gives focus back there when it
    // closes. An action that moves focus itself still does.
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    item.run();
  }

  function back() {
    stack = stack.slice(0, -1);
  }

  function onKey(e: KeyboardEvent) {
    const at = Number((document.activeElement as HTMLElement | null)?.dataset.i ?? -1);
    const move = (to: number) => {
      e.preventDefault();
      if (to >= 0) focusAt(to);
    };
    switch (e.key) {
      case 'ArrowDown':
        return move(step(items, at, 1));
      case 'ArrowUp':
        return move(step(items, at, -1));
      case 'Home':
        return move(step(items, -1, 1));
      case 'End':
        return move(step(items, -1, -1));
      case 'ArrowRight': {
        const it = items[at];
        if (it?.kind === 'submenu') (e.preventDefault(), activate(it));
        return;
      }
      case 'ArrowLeft':
        if (stack.length) (e.preventDefault(), back());
        return;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        if (stack.length) back();
        else menu.close();
        return;
      case 'Tab':
        e.preventDefault();
        menu.close();
        return;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== ' ') {
      const now = Date.now();
      typed = now - typedAt > 700 ? e.key : typed + e.key;
      typedAt = now;
      move(typeahead(items, at, typed));
    }
  }

  function onWindowDown(e: PointerEvent) {
    if (cur && root && !root.contains(e.target as Node)) menu.close(false);
  }
</script>

<svelte:window onpointerdown={onWindowDown} onblur={() => menu.close(false)} onresize={() => menu.close(false)} />
<!-- A scroll anywhere closes it, as native menus do. -->
<svelte:document onscroll={(e) => !root?.contains(e.target as Node) && menu.close(false)} />

{#if cur}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions: the menu role handles its own arrow keys. -->
  <div
    class="cm float"
    data-layer
    role="menu"
    aria-label={label}
    tabindex="-1"
    data-own-keys
    bind:this={root}
    style:left="{pos.left}px"
    style:top="{pos.top}px"
    onkeydown={onKey}
    oncontextmenu={(e) => e.preventDefault()}
  >
    {#if stack.length}
      <MenuItemRow icon={CaretLeft} onclick={back}>{label}</MenuItemRow>
      <div class="sep" role="separator"></div>
    {/if}
    {#each items as item, i (i)}
      {#if item.kind === 'separator'}
        <div class="sep" role="separator"></div>
      {:else if item.kind === 'check'}
        <MenuItemRow checked={item.checked} data-i={i} blocked={item.disabled} onclick={() => activate(item)}>{item.label}</MenuItemRow>
      {:else if item.kind === 'submenu'}
        <MenuItemRow data-i={i} aria-haspopup="menu" onclick={() => activate(item)}
          >{item.label}{#snippet end()}<CaretRight size={12} />{/snippet}</MenuItemRow
        >
      {:else}
        <MenuItemRow data-i={i} keys={item.shortcut} blocked={item.disabled} onclick={() => activate(item)}>{item.label}</MenuItemRow>
      {/if}
    {/each}
  </div>
{/if}

<style>
  .cm {
    position: fixed;
    z-index: 60;
    min-width: 200px;
    max-width: min(360px, calc(100vw - 8px));
    max-height: calc(100vh - 8px);
    overflow-y: auto;
    padding: 6px;
    outline: none;
  }
  .sep {
    height: 1px;
    margin: 6px 10px;
    background: var(--line);
  }
</style>
