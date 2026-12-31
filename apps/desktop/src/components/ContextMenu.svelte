<!-- The one context menu (docs/23). Opens from a trigger (right-click, Menu key, long press); this only renders it.
     Submenus replace the list with a "Back" row, which also works with touch and a screen reader. -->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { ContextMenuState } from '../menus/contextMenu.svelte.ts';
  import * as menus from '../menus/all.ts';
  import { clampPosition, hangFrom, isFocusable, step, tidy, typeahead, type MenuItem } from '../menus/menu.ts';
  import { MENU_ICONS } from '../menus/icons.ts';
  import { focusAfterDialog } from '../platform/focus.ts';
  import { atBottomEdge } from '../platform/screen.ts';
  import type { ViewMode } from '../settings/settings.ts';
  import Menu from '../ui/Menu.svelte';
  import MenuItemRow from '../ui/MenuItem.svelte';
  import Tag from '../ui/Tag.svelte';
  import CaretLeft from '../ui/icons/CaretLeft.svelte';
  import CaretRight from '../ui/icons/CaretRight.svelte';

  let { menu }: { menu: ContextMenuState } = $props();

  const cur = $derived(menu.current);
  /** Open submenus, outermost first. */
  let stack = $state.raw<{ label: string; items: MenuItem[] }[]>([]);
  const level = $derived(stack.at(-1));
  /** Made once for each time it opens: what happens in the song meanwhile doesn't change an open menu. */
  const top = $derived(cur ? untrack(() => tidy(cur.items(menus))) : []);
  const items = $derived(level?.items ?? top);
  /** Between the lines, each with its heading if it has one. `from`: the place of its first item in `items`. */
  const groups = $derived.by(() => {
    const out: { from: number; rows: MenuItem[]; heading?: Extract<MenuItem, { kind: 'heading' }> }[] = [{ from: 0, rows: [] }];
    items.forEach((item, i) => {
      if (item.kind === 'separator') out.push({ from: i + 1, rows: [] });
      else {
        out.at(-1)!.rows.push(item);
        if (item.kind === 'heading') out.at(-1)!.heading = item;
      }
    });
    return out;
  });
  const label = $derived(level?.label ?? cur?.label ?? 'Menu');
  let root = $state<HTMLDivElement>();
  let pos = $state({ left: 0, top: 0 });
  let typed = '';
  let typedAt = 0;
  /** On a phone or a touch screen. */
  const sheet = $derived(!!cur && atBottomEdge());
  /** The keys move in it now, not the pointer: only one row is filled. */
  let byKeys = $state(false);
  /** The menu that was placed last: one that a switch only made again stays where it is. */
  let placed: { opener: unknown; label: string } | null = null;

  // A new menu starts at its top level.
  $effect(() => {
    if (cur?.opener !== placed?.opener || cur?.label !== placed?.label) stack = [];
  });

  /** Index in `items` of a rendered row. */
  const focusAt = (i: number) => root?.querySelector<HTMLButtonElement>(`[data-i="${i}"]`)?.focus();

  // Place and focus after render, and again when the level changes (its size differs).
  $effect(() => {
    void items;
    if (!cur) placed = null;
    if (cur && !top.length) return menu.close();
    if (!cur || !root) return;
    const again = !stack.length && placed?.opener === cur.opener && placed?.label === cur.label && root.contains(document.activeElement);
    placed = cur as { opener: unknown; label: string };
    if (again) return;
    void tick().then(() => {
      if (!root || !cur) return;
      if (sheet) return focusAt(step(items, -1, 1));
      const r = root.getBoundingClientRect();
      pos = cur.box
        ? hangFrom(cur.box, r.width, r.height, window.innerWidth, window.innerHeight)
        : clampPosition(cur.x, cur.y, r.width, r.height, window.innerWidth, window.innerHeight);
      focusAt(step(items, -1, 1));
    });
  });

  /** Back to its button, or on to the score when that went with the player it was in. */
  function leave() {
    menu.close();
    focusAfterDialog();
  }

  function activate(item: MenuItem) {
    if (!isFocusable(item)) return;
    if (item.kind === 'submenu') {
      stack = [...stack, { label: item.label, items: item.items }];
      return;
    }
    if (item.disabled) return;
    if (item.kind === 'check' && item.as === 'switch') {
      item.run();
      return menu.refresh();
    }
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
    byKeys = true;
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
        else if (it?.kind === 'check' && it.tile) move(step(items, at, 1));
        return;
      }
      case 'ArrowLeft': {
        const it = items[at];
        if (it?.kind === 'check' && it.tile) return move(step(items, at, -1));
        if (stack.length) (e.preventDefault(), back());
        return;
      }
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        if (stack.length) back();
        else leave();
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
    // A press above a sheet is the sheet's own.
    if (cur && root && !sheet && !root.contains(e.target as Node)) menu.close(false);
  }
</script>

<svelte:window onpointerdown={onWindowDown} onblur={() => menu.close(false)} onresize={() => !sheet && menu.close(false)} />
<!-- A scroll anywhere closes it, as native menus do. -->
<svelte:document onscroll={(e) => !root?.contains(e.target as Node) && menu.close(false)} />

{#snippet sketch(v: ViewMode)}
  <svg viewBox="0 0 80 50" aria-hidden="true">
    {#if v === 'page'}
      {#each [8, 22, 36] as y (y)}
        <path d="M8 {y}h64M8 {y + 4}h64M8 {y + 8}h64" />
        <rect x="16" y={y + 2} width="5" height="4" /><rect x="34" y={y - 2} width="5" height="4" /><rect x="54" y={y + 4} width="5" height="4" />
      {/each}
    {:else if v === 'horizontal'}
      <path d="M4 16h72M4 22h72M4 28h72M4 34h72" />
      <rect x="12" y="19" width="6" height="6" /><rect x="30" y="13" width="6" height="6" /><rect x="48" y="25" width="6" height="6" /><rect x="64" y="31" width="6" height="6" />
    {:else}
      <path d="M34 6 10 46M38 6 28 46M42 6 52 46M46 6 70 46" />
      <rect x="14" y="33" width="14" height="6" rx="2" /><rect x="41" y="22" width="9" height="5" rx="2" /><rect x="34" y="12" width="6" height="4" rx="1.5" />
    {/if}
  </svg>
{/snippet}

{#if cur}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions: the menu role handles its own arrow keys. -->
  <Menu
    {label}
    sheet={sheet && leave}
    bind:ref={root}
    class={sheet ? undefined : 'cm'}
    data-layer
    data-own-keys
    data-by-keys={byKeys ? '' : undefined}
    style={sheet ? undefined : `left: ${pos.left}px; top: ${pos.top}px`}
    onkeydown={onKey}
    onpointermove={() => (byKeys = false)}
    oncontextmenu={(e) => e.preventDefault()}
  >
    {#if stack.length}
      <MenuItemRow icon={CaretLeft} onclick={back}>{label}</MenuItemRow>
      <hr />
    {/if}
    {#each groups as g, n (n)}
      {#if n}<hr />{/if}
      <!-- A menu may have only rows and groups of rows in it, so a heading is the name of its group. -->
      <div role={g.heading ? 'group' : 'presentation'} aria-label={g.heading && `${g.heading.label}${g.heading.part ? `, ${g.heading.part.name}` : ''}`}>
        {#each g.rows as item, k (k)}
          {@const i = g.from + k}
          {#if item.kind === 'heading'}
            <div class="heading" aria-hidden="true">{item.label}{#if item.part}, <Tag color={item.part.color}>{item.part.name}</Tag>{/if}</div>
          {:else if item.kind === 'check' && item.tile}
            {@const before = g.rows[k - 1]}
            {#if !(before?.kind === 'check' && before.tile)}
              <div class="tiles" role="presentation">
                {#each g.rows.slice(k) as t, j (j)}
                  {#if t.kind === 'check' && t.tile}
                    <button
                      type="button"
                      class="tile"
                      role="menuitemradio"
                      tabindex="-1"
                      data-i={i + j}
                      aria-checked={t.checked}
                      aria-disabled={t.disabled ? 'true' : undefined}
                      onclick={() => activate(t)}
                      >{@render sketch(t.tile)}{t.label}{#if t.disabled}<small>{t.disabled}</small>{/if}</button
                    >
                  {/if}
                {/each}
              </div>
            {/if}
          {:else if item.kind === 'submenu'}
            <MenuItemRow icon={item.icon && MENU_ICONS[item.icon]} danger={item.danger} data-i={i} aria-haspopup="menu" onclick={() => activate(item)}
              >{item.label}{#snippet end()}<CaretRight size={12} />{/snippet}</MenuItemRow
            >
          {:else if item.kind !== 'separator'}
            <!-- Where a finger points there are no keys to press. -->
            <MenuItemRow
              data-i={i}
              icon={item.icon && MENU_ICONS[item.icon]}
              checked={item.kind === 'check' ? item.checked : undefined}
              as={item.kind === 'check' ? item.as : undefined}
              danger={item.kind === 'action' && item.danger}
              keys={item.note ?? (sheet ? undefined : item.shortcut)}
              blocked={item.disabled}
              onclick={() => activate(item)}>{item.label}</MenuItemRow
            >
          {/if}
        {/each}
      </div>
    {/each}
  </Menu>
{/if}

<style>
  :global(.cm) {
    position: fixed;
    z-index: 60;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
    padding: 4px;
  }
  .tile {
    padding: 8px 8px 7px;
    background: none;
    color: var(--dim);
    font-size: 13.5px;
    font-weight: 500;
    text-align: center;
  }
  .tile:hover:not([aria-disabled]) {
    background: var(--key2);
  }
  .tile[aria-checked='true'],
  .tile[aria-checked='true']:hover {
    background: var(--ink);
    color: var(--on-ink);
    font-weight: 600;
  }
  .tile[aria-disabled] {
    cursor: default;
  }
  .tile[aria-disabled]:hover {
    --dim: inherit;
    background: none;
  }
  .tile:focus-visible {
    outline-offset: 1px;
  }
  .tile svg {
    display: block;
    width: 100%;
    margin-bottom: 6px;
    fill: currentColor;
  }
  .tile path {
    stroke: currentColor;
    stroke-width: 1.4;
    opacity: 0.5;
  }
  small {
    display: block;
    font-size: 12.5px;
  }
</style>
