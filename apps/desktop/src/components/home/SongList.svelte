<!--
  Songs in rows (SongRow), for Home and for All songs. A grid for the keyboard and the screen reader: it is one stop for Tab,
  the arrow keys go through the rows and through a row's buttons. Only the rows in view are drawn, however many there are;
  the row with the keyboard's place is always among them. The rows lie in what scrolls the page (`data-scrolls`).
-->
<script lang="ts" module>
  /** A row, unless the user's text is larger: then what its two lines take. */
  const ROW = 54;
  /** On a phone's Home: with the song's shape under its name. */
  const TALL = 68;
  /** Rows drawn above and below what is in view, so that scrolling meets none that isn't there. */
  const MORE = 6;
  /** The headings that sort, in the order of the columns. */
  const COLUMNS = [
    { class: 'song', label: 'Song', sort: 'title' },
    { class: 'form', label: 'Form', sort: null },
    { class: 'key', label: 'Key', sort: 'key' },
    { class: 'tempo', label: 'Tempo', sort: 'tempo' },
    { class: 'played', label: 'Last played', sort: 'practiced' },
    { class: 'level', label: 'Level', sort: 'difficulty' },
  ] as const;
</script>

<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import type { SongEntry } from '../../library/library.ts';
  import type { MenuBuild } from '../../menus/menu.ts';
  import type { LibrarySort } from '../../settings/settings.ts';
  import ArrowDown from '../../ui/icons/ArrowDown.svelte';
  import ArrowUp from '../../ui/icons/ArrowUp.svelte';
  import SongRow from './SongRow.svelte';

  let {
    app,
    entries,
    label,
    sorted,
    onsort,
    about,
    tall = false,
  }: {
    app: App;
    entries: SongEntry[];
    label: string;
    /** All songs: the order the headings show; null when it is another. Without it (Home) the headings are only read out. */
    sorted?: { by: LibrarySort; up: boolean } | null;
    onsort?: (sort: LibrarySort) => void;
    /** What a row's second line says, where the list is about something else than whose song it is. */
    about?: (e: SongEntry) => string;
    /** A phone's Home: play, the name over its shape, and when it was played. The rest is in the menu of a long press. */
    tall?: boolean;
  } = $props();

  const all = $derived(sorted !== undefined);

  // Which rows are in view.
  let box: HTMLElement;
  let first = $state(0);
  let last = $state(20);
  let lines = $state(0);
  const high = $derived(Math.max(tall ? TALL : ROW, lines));
  $effect(() => {
    const rowHeight = high;
    const scroller = box.closest<HTMLElement>('[data-scrolls]')!;
    const measure = () => {
      const top = box.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      first = Math.max(0, Math.floor(-top / rowHeight) - MORE);
      last = Math.ceil((scroller.clientHeight - top) / rowHeight) + MORE;
    };
    measure();
    scroller.addEventListener('scroll', measure, { passive: true });
    // What is above the rows can get higher or lower, too.
    const sizes = new ResizeObserver(measure);
    sizes.observe(scroller);
    if (scroller.firstElementChild) sizes.observe(scroller.firstElementChild);
    return () => {
      scroller.removeEventListener('scroll', measure);
      sizes.disconnect();
    };
  });

  /** The keyboard's place: a row and one of its buttons (0 play, 1 the song, 2 more). At first the open song. */
  let at = $state(untrack(() => ({ row: Math.max(0, entries.findIndex((e) => e.id === app.current?.id)), col: 1 })));
  const row = $derived(Math.min(at.row, entries.length - 1));
  const shown = $derived.by(() => {
    const from = Math.min(first, entries.length);
    const out = entries.slice(from, last).map((entry, i) => ({ entry, i: from + i }));
    if (row >= 0 && (row < from || row >= last)) out.push({ entry: entries[row]!, i: row });
    return out;
  });

  let hadFocus = false;
  async function focusAt(to: number, col: number) {
    at = { row: Math.max(0, Math.min(to, entries.length - 1)), col };
    await tick();
    const button = box.querySelector<HTMLElement>(`[aria-rowindex="${at.row + 2}"] [data-col="${col}"]`);
    button?.focus({ preventScroll: true });
    button?.closest('.row')?.scrollIntoView({ block: 'nearest' });
  }
  // The row that had the focus is gone (removed, or it doesn't match any more): the one in its place gets it.
  $effect(() => {
    void entries;
    if (hadFocus && untrack(() => entries.length) && (!document.activeElement || document.activeElement === document.body))
      void focusAt(untrack(() => at.row), untrack(() => at.col));
  });

  function onKey(e: KeyboardEvent) {
    const button = (e.target as Element).closest<HTMLElement>('[data-col]');
    if (!button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const page = Math.max(1, last - first - 2 * MORE - 1);
    const to = { ArrowUp: row - 1, ArrowDown: row + 1, PageUp: row - page, PageDown: row + page, Home: 0, End: entries.length - 1 }[e.key];
    const side = { ArrowLeft: at.col - 1, ArrowRight: at.col + 1 }[e.key];
    if (to === undefined && side === undefined) return;
    e.preventDefault();
    if (to !== undefined) void focusAt(to, at.col);
    else if (side! >= 0 && side! <= (tall ? 1 : 2)) void focusAt(row, side!);
  }
  function onFocus(e: FocusEvent) {
    hadFocus = true;
    const button = (e.target as Element).closest<HTMLElement>('[data-col]');
    const index = Number(button?.closest('[aria-rowindex]')?.getAttribute('aria-rowindex'));
    if (button && index) at = { row: index - 2, col: Number(button.dataset.col) };
  }

  let renaming = $state<string | null>(null);
  const menu =
    (e: SongEntry): MenuBuild =>
    (m) =>
      m.songMenu(m.libraryMenuHost(app, (x) => (renaming = x.id), !all), e);
  function renamed(e: SongEntry, i: number, title: string | null, key: boolean) {
    if (renaming !== e.id) return;
    renaming = null;
    if (key) void focusAt(i, 1);
    if (title !== null) void app.renameSong(e, title);
  }
</script>

<div
  class="songs"
  class:all
  class:tall
  class:told={!!about}
  role="grid"
  tabindex="-1"
  aria-label={label}
  aria-rowcount={entries.length + 1}
  onkeydown={onKey}
  onfocusin={onFocus}
  onfocusout={(e) => (hadFocus = !e.relatedTarget && hadFocus)}
>
  <div role="row" aria-rowindex="1" class="head" class:sr-only={!all}>
    <div role="columnheader"><span class="sr-only">Play</span></div>
    {#each COLUMNS.filter((c) => !tall || c.class === 'song' || c.class === 'played') as c (c.class)}
      {#if all && c.sort}
        {@const on = sorted?.by === c.sort}
        <div role="columnheader" class={c.class} aria-sort={on ? (sorted!.up ? 'ascending' : 'descending') : 'none'}>
          <button class="ghost" class:sorting={on} onclick={() => onsort?.(c.sort)}
            >{c.label}{#if on}{#if sorted!.up}<ArrowUp size={11} />{:else}<ArrowDown size={11} />{/if}{/if}</button
          >
        </div>
      {:else}
        <div role="columnheader" class={c.class}>{c.label}</div>
      {/if}
    {/each}
    {#if !tall}<div role="columnheader"><span class="sr-only">More</span></div>{/if}
  </div>
  <div class="rows" role="rowgroup" bind:this={box} style:height="{entries.length * high}px" style:--row="{high}px">
    <div class="lines" aria-hidden="true" bind:offsetHeight={lines}><span>A</span><small>A</small></div>
    {#each shown as { entry, i } (entry.id)}
      <SongRow
        {app}
        {entry}
        row={i + 2}
        top={i * high}
        tab={i === row ? at.col : null}
        {menu}
        {tall}
        renaming={renaming === entry.id}
        about={about?.(entry)}
        onrenamed={(title, key) => renamed(entry, i, title, key)}
      />
    {/each}
  </div>
</div>

<style>
  .songs {
    --play: 40px;
    --more: 30px;
    container-type: inline-size;
    outline: none;
  }
  .head,
  .rows {
    --columns: var(--play) 190px minmax(0, 1fr) 40px 70px 92px var(--more);
  }
  .all > * {
    --columns: var(--play) 260px minmax(0, 1fr) 60px 90px 130px 100px var(--more);
  }
  .songs:not(.all) :global(.level) {
    display: none;
  }
  .rows {
    position: relative;
  }
  /* The two lines of a row (SongRow), to measure. */
  .lines {
    position: absolute;
    display: grid;
    padding: 4px 0;
    visibility: hidden;
  }
  .lines span {
    font-size: 15px;
    line-height: 1.25;
  }
  .lines small {
    font-size: 13px;
    line-height: 1.35;
  }
  .head:not(.sr-only) {
    display: grid;
    grid-template-columns: var(--columns);
    align-items: center;
    gap: 12px;
    padding-bottom: 4px;
    color: var(--dim);
    font-size: 13px;
  }
  .head button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 24px;
    min-width: 0;
    margin: 0 -7px;
    padding: 0 6px;
    border-radius: 7px;
    font-size: 13px;
  }
  .head .sorting {
    color: var(--ink);
    font-weight: 600;
  }
  .tall > * {
    --columns: 44px minmax(0, 1fr) 5.5em;
    font-size: 13.5px;
  }
  .tall .lines {
    padding: 4px 0 21px;
  }
  .tall .lines small {
    display: none;
  }
  /* Narrower: the level goes first, then the key, the tempo and when it was played, and the map gets short. */
  @container (max-width: 879px) {
    .all > * {
      --columns: var(--play) minmax(130px, 1.1fr) minmax(80px, 1fr) 48px 70px 92px var(--more);
    }
    .songs :global(.level) {
      display: none;
    }
  }
  @container (max-width: 599px) {
    .songs:not(.tall, .told) > *,
    .all > * {
      --columns: var(--play) minmax(0, 1.4fr) minmax(0, 1fr) var(--more);
    }
    /* What the second line says needs the room more. */
    .told > * {
      --columns: var(--play) minmax(0, 1fr) 64px var(--more);
    }
    .songs:not(.tall) :global(:is(.key, .tempo, .played)) {
      display: none;
    }
    /* Two headings that say nothing new. The ⋯ menu sorts. */
    .head:not(.sr-only) {
      display: none;
    }
  }
  /* Text much larger than usual in a narrow list: the name needs the map's room. */
  @container (max-width: 16em) {
    .songs:not(.tall) > *,
    .all > *,
    .told > * {
      --columns: var(--play) minmax(0, 1fr) var(--more);
    }
    .songs:not(.tall) :global(.form) {
      display: none;
    }
    /* Played under the shape: a third line. */
    .tall > * {
      --columns: 44px minmax(0, 1fr);
    }
    .tall .lines small {
      display: block;
    }
    .tall :global(:is(.song, .played)) {
      grid-area: 1 / 2;
    }
    .tall :global(.open) {
      justify-content: flex-start;
      padding-top: 6px;
    }
    .tall :global(.row .played) {
      align-self: end;
      padding-bottom: 5px;
      text-align: left;
      pointer-events: none;
    }
  }
  @media (pointer: coarse) {
    .head button {
      min-width: 44px;
    }
    .songs {
      --play: 44px;
      --more: 44px;
    }
  }
</style>
